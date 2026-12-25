import type { Browser, BrowserContextOptions, Page } from "playwright-core"
import { AUTO_CHANNELS } from "@shared/browser/auto_channels"
import { PLAYWRIGHT_VERSION } from "@shared/browser/playwright_version"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { WorkflowBrowserSettings } from "@shared/types"
import { browserLocaleHonoured } from "@shared/browser/browser_locale"
import { invalidateInstalledBrowsers } from "./detect"
import { installErrorPage, registerErrorPageCheck } from "./error_page"
import { launchChannel } from "./launch_channel"
import { PageTracker } from "./page_tracker"
import { startProxyRelay, type ProxyRelay } from "./proxy_relay"

/** How a run's browser is started. */
export interface BrowserLaunchSettings {
  /** Absent: the first of Chrome, Edge and Playwright's Chromium that starts. */
  readonly channel?: BrowserChannel
  /** False shows the browser window while the run drives it. */
  // fallow-ignore-next-line code-duplication -- Playwright option mirror; shares field shapes with the TLS settings by coincidence, not a common type.
  readonly headless: boolean
  /** The proxy the run's requests use, so its pages go the same way (`browserProxy`). */
  readonly proxy?: BrowserProxy
  /** Trusted CAs for verifying an `https://` proxy itself; never given to the browser. */
  readonly proxyCa?: readonly string[]
  /** Accept any TLS certificate, as `apiweave run --insecure` does for requests. */
  // fallow-ignore-next-line code-duplication -- Playwright option mirror; shares field shapes with the TLS settings by coincidence, not a common type.
  readonly ignoreHttpsErrors?: boolean
  /** The client certificates a page presents, per exact origin (`browserClientCertificates`). */
  // fallow-ignore-next-line code-duplication -- plain optional fields; the match with other settings types is a coincidence.
  readonly clientCertificates?: readonly BrowserClientCertificate[]
  /** The language and time zone the workflow's pages see, when it sets them. */
  readonly page?: WorkflowBrowserSettings
  /** The Playwright Firefox executable in APIWeave's own browsers folder, when installed there. */
  readonly firefoxPath?: string
  /** Optional launch timeout in ms; only the Settings install check sets it. */
  // fallow-ignore-next-line code-duplication -- Playwright option mirror; the timeout field is unique to the install check.
  readonly timeout?: number
  /** The process handles Ctrl+C and SIGTERM itself. Otherwise Playwright does, and ends the process on Ctrl+C. */
  readonly ownSignals?: boolean
  /** Told which browser started, each time a run starts one. */
  readonly onLaunch?: (browser: { readonly name: string; readonly version: string }) => void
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

const CHANNEL_NAMES: Readonly<Record<BrowserChannel, string>> = {
  chrome: "Google Chrome",
  msedge: "Microsoft Edge",
  chromium: "Playwright Chromium",
  firefox: "Playwright Firefox",
}

/** Every browser failure message starts with this, so run history can keep it (see `safeErrorClass`). */
export const BROWSER_STEP_PREFIX = "Browser step:"

/** What a step that failed with a network error is told when the proxy refused its configured login. */
export const PROXY_LOGIN_REFUSED_MESSAGE = "the proxy refused its login. Check Settings → Network, or --proxy."
/** The same when the proxy connection itself could not be made. */
export const PROXY_UNREACHABLE_MESSAGE = "the proxy could not be reached. Check Settings → Network, or --proxy."

const PROXY_REFUSAL_CODES = new Set([
  "ERR_EMPTY_RESPONSE",
  "ERR_TUNNEL_CONNECTION_FAILED",
  "NS_ERROR_PROXY_CONNECTION_REFUSED",
  "NS_ERROR_NET_RESET",
  "NS_ERROR_PROXY_BAD_GATEWAY",
])
const PROXY_REFUSAL_CODES_WITH_CERTIFICATE = new Set([
  ...PROXY_REFUSAL_CODES,
  "ERR_SOCKET_NOT_CONNECTED",
  "ERR_CONNECTION_CLOSED",
])
const PROXY_NETWORK_CODE_RE = /\b(?:net::(ERR_[A-Z0-9_]+)|(NS_ERROR_[A-Z0-9_]+))\b/

/**
 * The proxy's explanation for an already-failed navigation with one of its
 * network codes, or undefined. The message follows the counter that rose
 * during this navigation, so an old refusal cannot blame a later proxy outage.
 */
export function proxyFailureExplanation(
  error: unknown,
  hasClientCertificate: boolean,
  before: { readonly refused: number; readonly unreachable: number },
  after: { readonly refused: number; readonly unreachable: number },
): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  const match = PROXY_NETWORK_CODE_RE.exec(message)
  const code = match?.[1] ?? match?.[2]
  if (code === undefined || !(hasClientCertificate ? PROXY_REFUSAL_CODES_WITH_CERTIFICATE : PROXY_REFUSAL_CODES).has(code)) return undefined
  if (after.refused > before.refused) return PROXY_LOGIN_REFUSED_MESSAGE
  if (after.unreachable > before.unreachable) return PROXY_UNREACHABLE_MESSAGE
  return undefined
}

/** The browser could not be started, or was closed under a step. Its message is value-free. */
export class BrowserSessionError extends Error {
  public constructor(
    public readonly detail: string,
    public readonly missingLibraries = false,
  ) {
    super(`${BROWSER_STEP_PREFIX} ${detail}`)
    this.name = "BrowserSessionError"
  }
}

/** The browser cannot format dates and numbers in the requested language. */
export class BrowserLocaleUnsupportedError extends BrowserSessionError {
  public constructor(public readonly locale: string) {
    super(`the language "${locale}" is not supported by this browser. Choose another under "Browser for this workflow", or use another browser.`)
    this.name = "BrowserLocaleUnsupportedError"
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

/** Playwright's launch failure for a machine missing system libraries. */
function missingLibrariesMessage(channel: BrowserChannel): string {
  const name = channel === "firefox" ? "Playwright Firefox" : channel === "chromium" ? "Playwright Chromium" : CHANNEL_NAMES[channel]
  const packageName = channel === "firefox" ? "firefox" : "chromium"
  return `${name} could not be started: this machine is missing system libraries it needs. Install them with "npx playwright@${PLAYWRIGHT_VERSION} install-deps ${packageName}".`
}

/** The loader names a system library alone but the browser's own files with their full path: a lost own file is a damaged copy. */
const MISSING_LIBRARIES_RE = /missing dependencies|(?:^|\s)[^\s/]+: cannot open shared object file/im

/** Why an explicitly chosen browser could not be found, with its install command. */
function missingBrowserMessage(channel: BrowserChannel): string {
  if (channel === "firefox") {
    return `Playwright Firefox was not found on this machine. Install it with "npx playwright@${PLAYWRIGHT_VERSION} install firefox", or choose another browser in Settings → Browser, or pass --browser to apiweave run.`
  }
  return `${CHANNEL_NAMES[channel]} was not found on this machine. Choose another browser in Settings → Browser, or pass --browser to apiweave run.`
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
  private proxyStateCheck: () => { readonly refused: number; readonly unreachable: number } = () => ({ refused: 0, unreachable: 0 })
  private proxyStateBefore = { refused: 0, unreachable: 0 }

  public constructor(private settings: BrowserLaunchSettings) {}

  /** Lay the workflow's settings over the ones the session was created with. Only before the first step launches the browser. */
  public usePageSettings(page: WorkflowBrowserSettings): void {
    this.settings = { ...this.settings, page: { ...(this.settings.page ?? {}), ...page } }
  }

  /** The language and zone this session's page has. */
  public pageSettings(): WorkflowBrowserSettings {
    return { ...(this.settings.page ?? {}) }
  }

  /** The proxy's explanation for this already-failed navigation, matching only its network codes and what it raised. */
  public proxyFailure(error: unknown): string | undefined {
    return proxyFailureExplanation(
      error,
      (this.settings.clientCertificates?.length ?? 0) > 0,
      this.proxyStateBefore,
      this.proxyStateCheck(),
    )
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
      const pages = await this.pages()
      this.proxyStateBefore = this.proxyStateCheck()
      return await step(pages)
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
    this.proxyStateCheck = launched.proxyState
    const browser = launched.browser
    if (this.closed) {
      await browser.close().catch(() => undefined)
      throw new BrowserSessionError("the run ended while the browser was starting")
    }
    this.browser = browser
    this.settings.onLaunch?.({ name: launched.name, version: browser.version() })
    try {
      const context = await browser.newContext(contextOptions(this.settings))
      await installErrorPage(context)
      const page = await context.newPage()
      await assertPageLocale(page, this.settings.page?.locale)
      return new PageTracker(page)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
}

/**
 * Refuse a page whose browser cannot really format in the language asked for,
 * before its first navigation. Playwright Firefox silently formats a language
 * it lacks as en-GB while `navigator.language` still reports the requested tag;
 * Chrome-family browsers return the requested locale name while formatting in
 * a neutral English-like form. All three checks are needed: Firefox claims
 * support for `eu`, Chromium's resolved name hides its missing data, and it
 * lists a few languages, such as `kk`, whose months it can only write as "M12".
 */
export async function assertPageLocale(page: Page, requested: string | undefined): Promise<void> {
  if (requested === undefined) return
  const { resolved, supported, month } = await page.evaluate((locale) => ({
    resolved: Intl.DateTimeFormat().resolvedOptions().locale,
    supported: Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0,
    month: new Intl.DateTimeFormat(locale, { month: "long", calendar: "gregory" }).format(0),
  }), requested)
  if (supported && !/^M\d/.test(month) && browserLocaleHonoured(requested, resolved)) return
  throw new BrowserLocaleUnsupportedError(requested)
}

/** Every page a run or a recording opens has this size, so a recording sees the layout its run will. */
export const PAGE_VIEWPORT = { width: 1280, height: 720 } as const

/** A run's or a recording's one context: the shared viewport, certificate errors accepted when asked, and the client certificates. */
export function contextOptions(settings: BrowserLaunchSettings): BrowserContextOptions {
  const locale = settings.page?.locale
  const zone = settings.page?.timezoneId
  return {
    viewport: PAGE_VIEWPORT,
    ...(locale !== undefined ? { locale } : {}),
    ...(zone !== undefined ? { timezoneId: zone } : {}),
    ...(settings.ignoreHttpsErrors === true ? { ignoreHTTPSErrors: true } : {}),
    ...(settings.clientCertificates === undefined
      ? {}
      : { clientCertificates: settings.clientCertificates.map((certificate) => ({ ...certificate })) }),
  }
}

/** The proxy option Playwright receives; with a login, only the loopback relay's address. */
async function launchProxyFor(
  settings: BrowserLaunchSettings,
  channel: BrowserChannel,
): Promise<{ readonly proxy: BrowserProxy | undefined; readonly relay: ProxyRelay | undefined }> {
  const configured = settings.proxy
  if (configured === undefined) return { proxy: undefined, relay: undefined }
  if (channel === "firefox" && configured.bypass?.split(",").includes("*") === true) {
    // Firefox's no-proxy preference replaces the proxy option; it needs no relay.
    return { proxy: { server: configured.server, bypass: configured.bypass }, relay: undefined }
  }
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

type LaunchedBrowser = {
  readonly browser: Browser
  readonly name: string
  readonly proxyState: () => { readonly refused: number; readonly unreachable: number }
}

/** Start one channel, or undefined when its browser executable is missing. */
async function launchOne(channel: BrowserChannel, settings: BrowserLaunchSettings): Promise<LaunchedBrowser | undefined> {
  let relay: ProxyRelay | undefined
  try {
    const launchProxy = await launchProxyFor(settings, channel)
    relay = launchProxy.relay
    const browser = await launchChannel(channel, {
      headless: settings.headless,
      ...(launchProxy.proxy === undefined ? {} : { proxy: launchProxy.proxy }),
      ...(channel === "firefox" && settings.firefoxPath !== undefined ? { executablePath: settings.firefoxPath } : {}),
      ...(settings.timeout === undefined ? {} : { timeout: settings.timeout }),
      handleSIGINT: settings.ownSignals !== true,
      handleSIGTERM: settings.ownSignals !== true,
    })
    closeRelayWithBrowser(browser, relay)
    return {
      browser,
      name: CHANNEL_NAMES[channel],
      proxyState: () => relay?.state() ?? { refused: 0, unreachable: 0 },
    }
  } catch (error) {
    relay?.close()
    const message = error instanceof Error ? error.message : String(error)
    if (MISSING_LIBRARIES_RE.test(message)) {
      invalidateInstalledBrowsers()
      throw new BrowserSessionError(missingLibrariesMessage(channel), true)
    }
    if (isMissingBrowser(error)) return undefined
    invalidateInstalledBrowsers()
    throw new BrowserSessionError(`${CHANNEL_NAMES[channel]} could not be started: ${firstLine(error)}`)
  }
}

/**
 * Start the configured browser, or the first installed one when none is
 * configured. Fresh profile; nothing is downloaded. With a proxy username the
 * browser talks to a loopback relay holding the login; without one the
 * configured proxy is passed through unchanged.
 */
export async function launchBrowser(settings: BrowserLaunchSettings): Promise<LaunchedBrowser> {
  await registerErrorPageCheck()
  const channels = settings.channel !== undefined ? [settings.channel] : AUTO_CHANNELS
  for (const channel of channels) {
    const launched = await launchOne(channel, settings)
    if (launched !== undefined) return launched
  }
  invalidateInstalledBrowsers()
  throw new BrowserSessionError(
    settings.channel !== undefined
      ? missingBrowserMessage(settings.channel)
      : "no supported browser was found on this machine. Install Google Chrome or Microsoft Edge.",
  )
}
