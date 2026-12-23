import fs from "node:fs"
import path from "node:path"
import { utilityProcess, type UtilityProcess } from "electron"
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus"
import {
  describeInstallError,
  firefoxInstallFailureMessage,
  type FirefoxInstallFailure,
} from "../core/browser/install_failure"
import type { BrowserInstallReply, BrowserInstallRequest } from "../core/browser/install_protocol"
import { getLogger } from "../core/logging/logger"
import { invalidateInstalledBrowsers } from "../core/runner/browser/detect"
import { firefoxInstallFolder } from "../core/runner/browser/installed_firefox"
import { browserNetwork } from "../core/runner/browser/network"
import { startProxyRelay, type ProxyRelay } from "../core/runner/browser/proxy_relay"
import type { NetworkConfig } from "../core/runner/network"

export interface BrowserInstallerOptions {
  /** Absolute path to the built `browser-install-host.cjs`, beside main.cjs. */
  readonly hostEntryPath: string
  /** APIWeave's own browsers folder, never Playwright's shared cache. */
  readonly browsersDir: string
  /** Settings > Network as the installer should use them. */
  readonly network: () => NetworkConfig
  readonly onStatus: (status: FirefoxInstallStatus) => void
  /** Starts the installed copy once, headless, closing it; throws launchBrowser's own failure. */
  readonly verify: () => Promise<void>
}

const log = getLogger("browser-install")

/** How long a killed install host gets to exit on quit before main stops waiting for it. */
const HOST_EXIT_GRACE_MS = 2_000

interface PreparedNetwork {
  readonly env: Readonly<Record<string, string>>
  readonly ca?: readonly string[]
  readonly relay?: ProxyRelay
}

/**
 * Owns the Playwright Firefox install host and the one install status. Nothing
 * is downloaded until `install()` is called, only one install runs at a time,
 * and cancelling or quitting kills the host. A proxy with a login is reached
 * through main's loopback relay, so the login stays in main and never enters
 * the host's environment, its process list, or any log. After the host
 * installs, `verify` starts the new copy once before the install reports
 * success; a cancelled or quit install waits for that check to finish and
 * close its browser.
 */
export class BrowserInstaller {
  private current: FirefoxInstallStatus = { state: "idle" }
  private host: UtilityProcess | null = null
  private hostOutcome: "installed" | "failed" | null = null
  private hostFailure: string | null = null
  private relay: ProxyRelay | null = null
  private verification: Promise<void> | null = null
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
    this.hostOutcome = null
    this.hostFailure = null
    this.verification = null
    const run = ++this.run
    this.completion = new Promise((resolve) => {
      this.resolveCompletion = resolve
    })
    this.setStatus({ state: "installing", percent: 0 })
    void this.launch(run)
    return this.current
  }

  /** The promise that settles with the outcome of the current install, or the current status when idle. */
  public settled(): Promise<FirefoxInstallStatus> {
    return this.completion ?? Promise.resolve(this.current)
  }

  /** Cancel the download or launch check in progress; partial files are removed after the host exits. */
  public cancel(): void {
    if (this.current.state !== "installing") return
    this.cancelled = true
    if (this.verification !== null) return
    const host = this.host
    if (host === null) {
      this.finish(this.run, { state: "idle" })
      return
    }
    // Before spawn kill() returns false: stay installing; the spawn listener kills it.
    if (!host.kill()) return
  }

  /** Kill the host, wait for it and any launch check to finish, and close the relay when APIWeave quits. */
  public async shutdown(): Promise<void> {
    this.cancelled = true
    const host = this.host
    this.host = null
    this.run += 1
    this.closeRelay()
    if (host !== null) await this.stopHost(host)
    const verification = this.verification
    this.verification = null
    if (verification !== null) await verification.catch(() => undefined)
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
      const timer = setTimeout(() => {
        host.kill()
        resolve()
      }, HOST_EXIT_GRACE_MS)
      timer.unref()
      host.once("exit", () => {
        clearTimeout(timer)
        resolve()
      })
      host.kill()
    })
  }

  private async launch(run: number): Promise<void> {
    try {
      this.removeLeftovers()
      const prepared = await this.prepareNetwork()
      if (run !== this.run) {
        prepared.relay?.close()
        return
      }
      this.relay = prepared.relay ?? null
      log.info("Playwright Firefox install started")
      const host = utilityProcess.fork(this.options.hostEntryPath, [], {
        serviceName: "APIWeave browser install",
        stdio: "pipe",
      })
      host.stdout?.resume()
      host.stderr?.resume()
      this.host = host
      host.on("message", (message: unknown) => this.onHostMessage(run, message as BrowserInstallReply))
      host.once("spawn", () => {
        if (this.cancelled) host.kill()
      })
      host.once("exit", () => this.onHostExit(run))
      const request: BrowserInstallRequest = {
        type: "install",
        browsersDir: this.options.browsersDir,
        env: prepared.env,
        ...(prepared.ca === undefined ? {} : { ca: prepared.ca }),
      }
      host.postMessage(request)
    } catch (error) {
      if (run !== this.run) return
      const message = firefoxInstallFailureMessage(describeInstallError(error))
      log.warn(`Playwright Firefox install failed: ${message}`)
      this.finish(run, { state: "failed", message })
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
    return {
      env,
      ...(settings.proxyCa === undefined ? {} : { ca: settings.proxyCa }),
      ...(relay === undefined ? {} : { relay }),
    }
  }

  private onHostMessage(run: number, message: BrowserInstallReply): void {
    if (run !== this.run) return
    if (message.type === "progress") {
      if (this.current.state !== "installing") return
      const percent = Math.min(100, Math.max(0, Math.round(message.percent)))
      if (percent !== this.current.percent) this.setStatus({ state: "installing", percent })
      return
    }
    if (message.type === "installed") {
      this.hostOutcome = "installed"
      return
    }
    if (message.type === "failed") {
      const details: FirefoxInstallFailure = {
        ...(typeof message.code === "string" ? { code: message.code } : {}),
        ...(typeof message.status === "number" ? { status: message.status } : {}),
      }
      const messageText = firefoxInstallFailureMessage(this.failureWithRelay(details))
      this.hostOutcome = "failed"
      this.hostFailure = messageText
      log.warn(`Playwright Firefox install failed: ${messageText}`)
    }
  }

  private onHostExit(run: number): void {
    if (run !== this.run) return
    this.host = null
    this.cleanupDownload()
    const outcome = this.hostOutcome
    this.hostOutcome = null
    if (this.cancelled) {
      this.hostFailure = null
      this.finish(run, { state: "idle" })
      return
    }
    if (outcome === "installed") {
      this.closeRelay()
      this.verification = Promise.resolve().then(() => this.runVerification(run))
      return
    }
    const message = outcome === "failed" ? (this.hostFailure ?? firefoxInstallFailureMessage({})) : firefoxInstallFailureMessage({})
    this.hostFailure = null
    if (outcome !== "failed") log.warn("Playwright Firefox install host exited before reporting an outcome")
    this.finish(run, { state: "failed", message })
  }

  private async runVerification(run: number): Promise<void> {
    let failed = false
    let error: unknown
    try {
      await this.options.verify()
    } catch (caught) {
      failed = true
      error = caught
    }
    this.verification = null
    if (run !== this.run) return
    if (this.cancelled) {
      this.finish(run, { state: "idle" })
      return
    }
    if (failed) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn("Playwright Firefox did not start after install")
      this.finish(run, { state: "failed", message })
      return
    }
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
    this.hostOutcome = null
    this.hostFailure = null
    this.verification = null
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
