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
 * the host's environment, its process list, or any log.
 */
export class BrowserInstaller {
  private current: FirefoxInstallStatus = { state: "idle" }
  private host: UtilityProcess | null = null
  private relay: ProxyRelay | null = null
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

  /** Cancel the download in progress. Its host is killed and its partial files removed. */
  public cancel(): void {
    if (this.current.state !== "installing") return
    this.cancelled = true
    const host = this.host
    if (host !== null) {
      if (!host.kill()) this.finish(this.run, { state: "idle" })
      return
    }
    this.finish(this.run, { state: "idle" })
  }

  /** Kill the host, wait for it to exit, and close the relay when APIWeave quits. */
  public async shutdown(): Promise<void> {
    this.cancelled = true
    const host = this.host
    this.host = null
    this.run += 1
    this.closeRelay()
    if (host !== null) {
      await new Promise<void>((resolve) => {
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
    this.cleanupDownload()
    const resolve = this.resolveCompletion
    this.resolveCompletion = null
    if (this.current.state === "installing") {
      this.current = { state: "idle" }
      resolve?.(this.current)
    }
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
      if (proxy.username !== undefined && !bypassAll) {
        relay = await startProxyRelay(proxy, settings.proxyCa)
        env["HTTPS_PROXY"] = relay.server
      } else {
        env["HTTPS_PROXY"] = proxy.server
      }
      env["NO_PROXY"] = proxy.bypass ?? ""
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
      log.info("Playwright Firefox installed")
      this.finish(run, { state: "idle" })
      return
    }
    if (message.type === "failed") {
      const details: FirefoxInstallFailure = {
        ...(typeof message.code === "string" ? { code: message.code } : {}),
        ...(typeof message.status === "number" ? { status: message.status } : {}),
      }
      const messageText = firefoxInstallFailureMessage(this.failureWithRelay(details))
      log.warn(`Playwright Firefox install failed: ${messageText}`)
      this.finish(run, { state: "failed", message: messageText })
    }
  }

  private onHostExit(run: number): void {
    if (run !== this.run || this.current.state !== "installing") return
    if (this.cancelled) {
      this.finish(run, { state: "idle" })
      return
    }
    log.warn("Playwright Firefox install host exited before reporting an outcome")
    this.finish(run, { state: "failed", message: firefoxInstallFailureMessage({}) })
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
    if (host !== null) host.kill()
    this.closeRelay()
    this.cleanupDownload()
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
    fs.rmSync(path.join(this.options.browsersDir, ".download"), { recursive: true, force: true })
    fs.rmSync(path.join(this.options.browsersDir, "__dirlock"), { recursive: true, force: true })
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
