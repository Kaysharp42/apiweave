import fs from "node:fs"
import path from "node:path"
import { utilityProcess, type UtilityProcess } from "electron"
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus"
import { describeInstallError, firefoxInstallFailureMessage, type FirefoxInstallFailure } from "../core/browser/install_failure"
import type { BrowserInstallReply, BrowserInstallRequest } from "../core/browser/install_protocol"
import { getLogger } from "../core/logging/logger"
import { invalidateInstalledBrowsers } from "../core/runner/browser/detect"
import { firefoxInstallFolder, installedFirefox } from "../core/runner/browser/installed_firefox"
import { browserNetwork } from "../core/runner/browser/network"
import { startProxyRelay, type ProxyRelay } from "../core/runner/browser/proxy_relay"
import { BrowserSessionError } from "../core/runner/browser/session"
import type { NetworkConfig } from "../core/runner/network"

export interface BrowserInstallerOptions {
  /** Absolute path to the built `browser-install-host.cjs`, beside main.cjs. */
  readonly hostEntryPath: string
  /** APIWeave's own browsers folder, never Playwright's shared cache. */
  readonly browsersDir: string
  /** Settings > Network as the installer should use them. */
  readonly network: () => NetworkConfig
  readonly onStatus: (status: FirefoxInstallStatus) => void
  /** Starts our Firefox copy once, headless, closing it; throws launchBrowser's error. */
  readonly verify: () => Promise<void>
}

const log = getLogger("browser-install")
/** How long a killed or cancelled install host gets to exit before we stop waiting for it. */
const HOST_EXIT_GRACE_MS = 2_000

interface PreparedNetwork {
  readonly env: Readonly<Record<string, string>>
  readonly ca?: readonly string[]
  readonly relay?: ProxyRelay
}

function verifyFailure(error: unknown): FirefoxInstallStatus {
  const missingLibraries = error instanceof BrowserSessionError && error.missingLibraries
  const message = error instanceof BrowserSessionError ? error.detail : error instanceof Error ? error.message : String(error)
  return { state: "failed", message, ...(missingLibraries ? { missingLibraries: true } : {}) }
}

function hostFailure(reply: BrowserInstallReply | null): FirefoxInstallFailure {
  return reply?.type === "failed"
    ? { ...(typeof reply.code === "string" ? { code: reply.code } : {}), ...(typeof reply.status === "number" ? { status: reply.status } : {}) }
    : {}
}

/** Owns the Playwright Firefox install host, its relay and its one status. Proxy logins stay in main. */
export class BrowserInstaller {
  private current: FirefoxInstallStatus = { state: "idle" }
  private host: UtilityProcess | null = null
  private reply: BrowserInstallReply | null = null
  private relay: ProxyRelay | null = null
  private verifying = false
  private run = 0
  private cancelled = false
  private completion: Promise<FirefoxInstallStatus> | null = null
  private resolveCompletion: ((status: FirefoxInstallStatus) => void) | null = null

  public constructor(private readonly options: BrowserInstallerOptions) {}

  public status(): FirefoxInstallStatus {
    return this.current
  }

  /** Start installing. A second call while one runs returns the current status unchanged. */
  public install(): FirefoxInstallStatus {
    if (this.current.state === "installing") return this.current
    this.cancelled = false
    const run = ++this.run
    this.completion = new Promise((resolve) => { this.resolveCompletion = resolve })
    this.setStatus({ state: "installing", percent: 0 })
    void this.launch(run)
    return this.current
  }

  /** The promise that settles with the outcome of the current install, or the current status when idle. */
  public settled(): Promise<FirefoxInstallStatus> {
    return this.completion ?? Promise.resolve(this.current)
  }

  /** Cancel a download or unpack. A launch check runs to its end and its result decides, but no download follows it. */
  public cancel(): void {
    if (this.current.state !== "installing") return
    this.cancelled = true
    if (this.verifying) return
    const host = this.host
    if (host === null) return this.finish(this.run, { state: "idle" })
    if (host.kill()) return
    const run = this.run
    const timer = setTimeout(() => {
      if (run === this.run && this.host === host) this.finish(run, { state: "idle" })
    }, HOST_EXIT_GRACE_MS)
    timer.unref()
  }

  /** Kill the host and close the relay when APIWeave quits; the launch check is not waited on. */
  public async shutdown(): Promise<void> {
    this.cancelled = true
    const host = this.host
    this.host = null
    this.run += 1
    this.reply = null
    this.verifying = false
    this.closeRelay()
    if (host !== null) await this.stopHost(host)
    this.cleanupDownload()
    this.removePartialFirefox()
    const resolve = this.resolveCompletion
    this.resolveCompletion = null
    if (this.current.state === "installing") {
      this.current = { state: "idle" }
      resolve?.(this.current)
    }
  }

  private stopHost(host: UtilityProcess): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { host.kill(); resolve() }, HOST_EXIT_GRACE_MS)
      timer.unref()
      host.once("exit", () => { clearTimeout(timer); resolve() })
      host.kill()
    })
  }

  private async launch(run: number): Promise<void> {
    try {
      if (installedFirefox(this.options.browsersDir) !== undefined && (await this.checkExisting(run))) return
      this.removeLeftovers()
      const prepared = await this.prepareNetwork()
      if (run !== this.run) return void prepared.relay?.close()
      this.relay = prepared.relay ?? null
      log.info("Playwright Firefox install started")
      const host = utilityProcess.fork(this.options.hostEntryPath, [], { serviceName: "APIWeave browser install", stdio: "pipe" })
      host.stdout?.resume()
      host.stderr?.resume()
      this.host = host
      host.on("message", (message: unknown) => this.onHostMessage(run, message as BrowserInstallReply))
      host.once("spawn", () => { if (this.cancelled || this.host !== host) host.kill() })
      host.once("exit", () => this.onHostExit(run))
      host.postMessage({
        type: "install",
        browsersDir: this.options.browsersDir,
        env: prepared.env,
        ...(prepared.ca === undefined ? {} : { ca: prepared.ca }),
      } satisfies BrowserInstallRequest)
    } catch (error) {
      if (run !== this.run) return
      const message = firefoxInstallFailureMessage(describeInstallError(error))
      log.warn(`Playwright Firefox install failed: ${message}`)
      this.finish(run, { state: "failed", message })
    }
  }

  /** Check a complete copy we already have; true means finished (success or missing libraries), false means download. */
  private async checkExisting(run: number): Promise<boolean> {
    this.verifying = true
    try {
      await this.options.verify()
      if (run !== this.run) return true
      this.verifying = false
      this.succeed(run)
      return true
    } catch (error) {
      if (run !== this.run) return true
      this.verifying = false
      if (error instanceof BrowserSessionError && error.missingLibraries) {
        this.finish(run, verifyFailure(error))
        return true
      }
      if (this.cancelled) {
        this.finish(run, { state: "idle" })
        return true
      }
      log.info("Existing Playwright Firefox did not start; downloading a fresh copy")
      return false
    }
  }

  private async prepareNetwork(): Promise<PreparedNetwork> {
    const settings = browserNetwork(this.options.network())
    const env: Record<string, string> = {}
    let relay: ProxyRelay | undefined
    const proxy = settings.proxy
    if (proxy !== undefined) {
      const bypassAll = proxy.bypass?.split(",").includes("*") === true
      let server = proxy.server
      if (proxy.username !== undefined && !bypassAll) {
        relay = await startProxyRelay(proxy, settings.proxyCa)
        server = relay.server
      }
      const bypass = proxy.bypass ?? ""
      for (const name of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) env[name] = server
      for (const name of ["NO_PROXY", "no_proxy"]) env[name] = bypass
    }
    return { env, ...(settings.proxyCa === undefined ? {} : { ca: settings.proxyCa }), ...(relay === undefined ? {} : { relay }) }
  }

  private onHostMessage(run: number, message: BrowserInstallReply): void {
    if (run !== this.run) return
    if (message.type === "progress") {
      if (this.current.state !== "installing") return
      const percent = Math.min(100, Math.max(0, Math.round(message.percent)))
      if (percent !== this.current.percent) this.setStatus({ state: "installing", percent })
      return
    }
    this.reply = message
    this.host?.kill()
  }

  private onHostExit(run: number): void {
    if (run !== this.run || this.host === null) return
    this.host = null
    this.cleanupDownload()
    const reply = this.reply
    this.reply = null
    if (this.cancelled) return this.finish(run, { state: "idle" })
    if (reply?.type === "installed") {
      this.closeRelay()
      return void this.runVerification(run)
    }
    const message = firefoxInstallFailureMessage(this.failureWithRelay(hostFailure(reply)))
    if (reply?.type === "failed") log.warn(`Playwright Firefox install failed: ${message}`)
    else log.warn("Playwright Firefox install host exited before reporting an outcome")
    this.finish(run, { state: "failed", message })
  }

  private async runVerification(run: number): Promise<void> {
    this.verifying = true
    try {
      await this.options.verify()
    } catch (error) {
      if (run !== this.run) return
      this.verifying = false
      log.warn("Playwright Firefox did not start after install")
      return this.finish(run, verifyFailure(error))
    }
    if (run !== this.run) return
    this.verifying = false
    this.succeed(run)
  }

  private succeed(run: number): void {
    invalidateInstalledBrowsers()
    log.info("Playwright Firefox installed")
    this.finish(run, { state: "idle" })
  }

  private failureWithRelay(details: FirefoxInstallFailure): FirefoxInstallFailure {
    return {
      ...details,
      ...(this.relay?.loginRefused() === true ? { loginRefused: true } : {}),
      ...(this.relay?.proxyUnreachable() === true ? { proxyUnreachable: true } : {}),
    }
  }

  private finish(run: number, status: FirefoxInstallStatus): void {
    if (run !== this.run) return
    const host = this.host
    this.host = null
    this.run += 1
    this.reply = null
    this.verifying = false
    if (host !== null) host.kill()
    this.closeRelay()
    this.cleanupDownload()
    this.removePartialFirefox()
    this.setStatus(status)
    const resolve = this.resolveCompletion
    this.resolveCompletion = null
    resolve?.(status)
  }

  private setStatus(status: FirefoxInstallStatus): void {
    this.current = status
    this.options.onStatus(status)
  }

  private removeLeftovers(): void {
    const folder = firefoxInstallFolder(this.options.browsersDir)
    if (folder !== undefined) fs.rmSync(folder, { recursive: true, force: true })
    fs.rmSync(path.join(this.options.browsersDir, ".download"), { recursive: true, force: true })
    fs.rmSync(path.join(this.options.browsersDir, "__dirlock"), { recursive: true, force: true })
  }

  private removePartialFirefox(): void {
    const folder = firefoxInstallFolder(this.options.browsersDir)
    if (folder === undefined) return
    try {
      if (!fs.existsSync(folder) || fs.existsSync(path.join(folder, "INSTALLATION_COMPLETE"))) return
      fs.rmSync(folder, { recursive: true, force: true })
    } catch {
      // A locked partial folder is removed before the next install.
    }
  }

  private cleanupDownload(): void {
    try {
      fs.rmSync(path.join(this.options.browsersDir, ".download"), { recursive: true, force: true })
    } catch {
      // The next install removes it before starting.
    }
  }

  private closeRelay(): void {
    const relay = this.relay
    this.relay = null
    relay?.close()
  }
}
