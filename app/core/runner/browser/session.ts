import type { Browser, BrowserContextOptions, Page } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { invalidateInstalledBrowsers } from "./detect"
import { installErrorPage, registerErrorPageCheck } from "./error_page"
import { PageTracker } from "./page_tracker"
import { startProxyRelay, type ProxyRelay } from "./proxy_relay"

/** How a run's browser is started. */
export interface BrowserLaunchSettings {
  /** Absent: the first of Chrome, Edge and Playwright's Chromium that starts. */
  readonly channel?: BrowserChannel
  /** False shows the browser window while the run drives it. */
  readonly headless: boolean
  /** The proxy the run's requests use, so its pages go the same way (`browserProxy`). */
  readonly proxy?: BrowserProxy
  /** Trusted CAs for verifying an `https://` proxy itself; never given to the browser. */
  readonly proxyCa?: readonly string[]
  /** Accept any TLS certificate, as `apiweave run --insecure` does for requests. */
  readonly ignoreHttpsErrors?: boolean
  /** The client certificates a page presents, per exact origin (`browserClientCertificates`). */
  readonly clientCertificates?: readonly BrowserClientCertificate[]
}

/**
 * One client certificate as Playwright takes it: the origin it is presented
 * to and the certificate on its own (PEM) or in a PFX/PKCS#12 file. Values
 * rather than paths, so nothing has to sit on disk for a run.
 */
export interface BrowserClientCertificate {
  readonly origin: string
  readonly cert?: Buffer
  readonly key?: Buffer
  readonly pfx?: Buffer
  readonly passphrase?: string
}

/** Playwright's proxy option: the server without credentials, and the hosts that bypass it. */
export interface BrowserProxy {
  readonly server: string
  readonly bypass?: string
  readonly username?: string
  readonly password?: string
}

/** The order an unset channel is tried in: the browsers people already have first. */
const AUTO_CHANNELS: readonly BrowserChannel[] = ["chrome", "msedge", "chromium"]

const CHANNEL_NAMES: Readonly<Record<BrowserChannel, string>> = {
  chrome: "Google Chrome",
  msedge: "Microsoft Edge",
  chromium: "Playwright Chromium",
}

/** Every browser failure message starts with this, so run history can keep it (see `safeErrorClass`). */
export const BROWSER_STEP_PREFIX = "Browser step:"

/** What a step that failed with a network error is told when the proxy refused its configured login. */
export const PROXY_LOGIN_REFUSED_MESSAGE = "the proxy refused its login. Check Settings → Network, or --proxy."
/** The same when the proxy connection itself could not be made. */
export const PROXY_UNREACHABLE_MESSAGE = "the proxy could not be reached. Check Settings → Network, or --proxy."

const PROXY_REFUSAL_CODES = new Set(["ERR_EMPTY_RESPONSE", "ERR_TUNNEL_CONNECTION_FAILED"])
const PROXY_REFUSAL_CODES_WITH_CERTIFICATE = new Set([...PROXY_REFUSAL_CODES, "ERR_SOCKET_NOT_CONNECTED", "ERR_CONNECTION_CLOSED"])

/** The proxy's explanation for an already-failed navigation with one of its network codes, or undefined. */
export function proxyFailureExplanation(error: unknown, hasClientCertificate: boolean, refused: boolean, unreachable: boolean): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  const code = /\bnet::(ERR_[A-Z0-9_]+)\b/.exec(message)?.[1]
  if (code === undefined || !(hasClientCertificate ? PROXY_REFUSAL_CODES_WITH_CERTIFICATE : PROXY_REFUSAL_CODES).has(code)) return undefined
  return refused ? PROXY_LOGIN_REFUSED_MESSAGE : unreachable ? PROXY_UNREACHABLE_MESSAGE : undefined
}

/** The browser could not be started, or was closed under a step. Its message is value-free. */
export class BrowserSessionError extends Error {
  public constructor(message: string) {
    super(`${BROWSER_STEP_PREFIX} ${message}`)
    this.name = "BrowserSessionError"
  }
}

/** Playwright's message when a channel's executable is missing, as opposed to failing to start. */
function isMissingBrowser(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /is not found at|Executable doesn't exist|distribution '[^']+' is not found/i.test(message)
}

/** The first line of a launch error, which names the cause (a policy, a crash) and never a workflow value. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return (message.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, 200)
}

/**
 * Load playwright-core exactly as a run does and name the browser type it
 * provides. The packaged app's smoke test calls it: a dependency left out of
 * app.asar only shows once packaged.
 */
export async function loadBrowserDriver(): Promise<string> {
  const { chromium } = await import("playwright-core")
  return chromium.name()
}

/**
 * One run's browser: launched by the first step that needs it, shared by every
 * `browser` node of the run (Call Workflow children included), and closed by
 * the executor that created it. Steps run one at a time on its single page,
 * whatever the graph does, because two steps interleaved on one page would
 * act on each other's state.
 */
export class BrowserSession {
  private pagesPromise: Promise<PageTracker> | null = null
  private browser: Browser | null = null
  private closed = false
  private queue: Promise<void> = Promise.resolve()
  private proxyRefusedCheck: () => boolean = () => false
  private proxyUnreachableCheck: () => boolean = () => false

  public constructor(private readonly settings: BrowserLaunchSettings) {}

  /** The proxy's explanation for this already-failed navigation, matching only its network codes. */
  public proxyFailure(error: unknown): string | undefined {
    return proxyFailureExplanation(error, (this.settings.clientCertificates?.length ?? 0) > 0, this.proxyRefusedCheck(), this.proxyUnreachableCheck())
  }

  /** Run `step` on the page once every step queued before it has finished, launching the browser first if needed. */
  public async run<T>(step: (pages: PageTracker) => Promise<T>): Promise<T> {
    const previous = this.queue
    let release!: () => void
    this.queue = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await step(await this.pages())
    } finally {
      release()
    }
  }

  /** The page, if a step has already launched the browser; never launches one. */
  public async currentPage(): Promise<Page | null> {
    if (this.pagesPromise === null || this.closed) return null
    try {
      return (await this.pagesPromise).page
    } catch {
      return null
    }
  }

  /** Close the browser. Safe to call more than once, and while a launch is in flight. */
  public async close(): Promise<void> {
    this.closed = true
    const browser = this.browser
    this.browser = null
    if (browser !== null) await browser.close().catch(() => undefined)
  }

  private pages(): Promise<PageTracker> {
    if (this.closed) return Promise.reject(new BrowserSessionError("the browser was closed before this step"))
    this.pagesPromise ??= this.launch()
    return this.pagesPromise
  }

  private async launch(): Promise<PageTracker> {
    const launched = await launchBrowser(this.settings)
    this.proxyRefusedCheck = launched.proxyRefused
    this.proxyUnreachableCheck = launched.proxyUnreachable
    const browser = launched.browser
    if (this.closed) {
      await browser.close().catch(() => undefined)
      throw new BrowserSessionError("the run ended while the browser was starting")
    }
    this.browser = browser
    try {
      const context = await browser.newContext(contextOptions(this.settings))
      await installErrorPage(context)
      return new PageTracker(await context.newPage())
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
}

/** Every page a run or a recording opens has this size, so a recording sees the layout its run will. */
export const PAGE_VIEWPORT = { width: 1280, height: 720 } as const

/** A run's or a recording's one context: the shared viewport, certificate errors accepted when asked, and the client certificates. */
export function contextOptions(settings: BrowserLaunchSettings): BrowserContextOptions {
  return {
    viewport: PAGE_VIEWPORT,
    ...(settings.ignoreHttpsErrors === true ? { ignoreHTTPSErrors: true } : {}),
    ...(settings.clientCertificates === undefined
      ? {}
      : { clientCertificates: settings.clientCertificates.map((certificate) => ({ ...certificate })) }),
  }
}

/** The proxy option Playwright receives; with a login, only the loopback relay's address. */
async function launchProxyFor(
  settings: BrowserLaunchSettings,
): Promise<{ readonly proxy: BrowserProxy | undefined; readonly relay: ProxyRelay | undefined }> {
  const configured = settings.proxy
  if (configured === undefined) return { proxy: undefined, relay: undefined }
  if (configured.username !== undefined && configured.username !== "") {
    const relay = await startProxyRelay(configured, settings.proxyCa)
    return {
      proxy: { server: relay.server, ...(configured.bypass === undefined ? {} : { bypass: configured.bypass }) },
      relay,
    }
  }
  return { proxy: { ...configured }, relay: undefined }
}

function closeRelayWithBrowser(browser: Browser, relay: ProxyRelay | undefined): void {
  if (relay === undefined) return
  if (browser.isConnected()) browser.once("disconnected", () => relay.close())
  else relay.close()
}

/**
 * Start the configured browser, or the first installed one when none is
 * configured. Fresh profile; nothing is downloaded. With a proxy username the
 * browser talks to a loopback relay holding the login; without one the
 * configured proxy is passed through unchanged.
 */
export async function launchBrowser(
  settings: BrowserLaunchSettings,
): Promise<{ readonly browser: Browser; readonly proxyRefused: () => boolean; readonly proxyUnreachable: () => boolean }> {
  // Loaded on the first browser step, so a run (or a CLI start) without one never pays for it.
  const { chromium } = await import("playwright-core")
  await registerErrorPageCheck()
  const channels = settings.channel !== undefined ? [settings.channel] : AUTO_CHANNELS
  for (const channel of channels) {
    let relay: ProxyRelay | undefined
    try {
      const launchProxy = await launchProxyFor(settings)
      relay = launchProxy.relay
      const browser = await chromium.launch({
        headless: settings.headless,
        ...(channel === "chromium" ? {} : { channel }),
        ...(launchProxy.proxy === undefined ? {} : { proxy: launchProxy.proxy }),
      })
      closeRelayWithBrowser(browser, relay)
      return { browser, proxyRefused: () => relay?.loginRefused() ?? false, proxyUnreachable: () => relay?.proxyUnreachable() ?? false }
    } catch (error) {
      relay?.close()
      if (isMissingBrowser(error)) continue
      invalidateInstalledBrowsers()
      throw new BrowserSessionError(`${CHANNEL_NAMES[channel]} could not be started: ${firstLine(error)}`)
    }
  }
  invalidateInstalledBrowsers()
  throw new BrowserSessionError(
    settings.channel !== undefined
      ? `${CHANNEL_NAMES[settings.channel]} was not found on this machine. Choose another browser in Settings → Browser, or pass --browser to apiweave run.`
      : "no supported browser was found on this machine. Install Google Chrome or Microsoft Edge.",
  )
}
