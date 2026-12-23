import { randomUUID } from "node:crypto"
import type { Browser, BrowserContext, Page, Request } from "playwright-core"
import { pageAddress, within } from "./capture"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import {
  RecordingConverter,
  readsField,
  type ConverterOutput,
} from "./recorded"
import { classifyRecorderAction, classifyRecorderSignal, type RawActionClass, type RecorderAction } from "./recorder_adapter"
import { ariaRoleAndName, betterSelector } from "./better_selector"
import { buildLocator } from "./locator"
import { outcomeCheck, pathOf, readActionLandmarks, readLandmarks, type PageState } from "./outcome_check"
import { installCanvasObserver, recordedCanvasPosition } from "./canvas_position"
import { installPageKeyObserver, isPageKey } from "./page_key"
import { installInputObserver, waitForRecorder, type InputSignal } from "./input_observer"
import { installPasswordObserver, isSensitiveField, type SensitiveFieldFlags } from "./password_observer"
import { installScrollObserver } from "./scroll_observer"
import { roleSelectorWithName } from "./selector_parse"
import type { RecordingValues } from "./recording_values"
import {
  BrowserSessionError,
  assertPageLocale,
  contextOptions,
  proxyFailureExplanation,
  launchBrowser,
  type BrowserLaunchSettings,
} from "./session"
import { settle } from "./settle"
import { installErrorPage, isErrorPageUrl } from "./error_page"
import { disarmDialog, navigationFailure } from "./step"
import { getLogger } from "../../logging/logger"

/**
 * Playwright's recording API on a browser context. It is private (Playwright's
 * own code generator and MCP server call it), so `playwright-core` is pinned
 * to an exact version and the converter is tested on captured payloads.
 */
interface RecordingContext {
  _startRecording(
    params: { readonly language: string },
    sink: {
      readonly actionAdded: (page: Page, action: unknown) => void
      readonly actionUpdated: (page: Page, action: unknown) => void
      readonly signalAdded: (page: Page, signal: unknown) => void
    },
  ): Promise<void>
  _stopRecording(): Promise<void>
}

/** What a recording tells its owner. Every value in it is already a template: it may go to the renderer as it is. */
export interface RecordingListener {
  /** A new step, or a new config for a step already sent under the same `stepId`. */
  step(step: RecordedBrowserStep): void
  warning(message: string): void
  /** The recording is over, stopped or because the user closed the browser. Called once. */
  ended(): void
}

export interface RecordingOptions {
  readonly values: RecordingValues
  /** Secret names the workflow already uses, which a placeholder secret never takes. */
  readonly takenSecretNames: ReadonlySet<string>
  readonly newStepId: () => string
  readonly listener: RecordingListener
  /** Cancels startup before it transfers; an abort closes the browser and rejects with a fixed message. */
  readonly signal?: AbortSignal
  /** The fewest milliseconds between two sends of the same step while the user types. */
  readonly throttleMs?: number
  /** How long stopping may wait for Playwright to flush its buffer. Tests only. */
  readonly flushBudgetMs?: number
  /** How long ending may wait for received actions to drain. Tests only. */
  readonly drainBudgetMs?: number
}

/** A recording in a browser of its own, from a start page. */
export interface NewRecordingOptions extends RecordingOptions {
  /** Which browser, and whether it shows: a recording is headed except in tests. */
  readonly launch: BrowserLaunchSettings
  readonly startUrl: string
}

/** What receipt-time work produced for one action: page queries still resolving, derived state and its page id. */
interface ActionReceipt {
  readonly field: Promise<SensitiveFieldFlags> | undefined
  readonly imageMap: Promise<boolean> | undefined
  readonly pageLevel: Promise<boolean> | undefined
  readonly position: ReturnType<typeof recordedCanvasPosition> | undefined
  readonly improved: Promise<string> | undefined
  readonly before: PageState | null
  readonly unhandled: Promise<boolean> | null
  readonly popupId: string | undefined
  /** Firefox: whether a recorded navigate action's own document is known to have opened. */
  readonly navigateProof: Promise<boolean> | undefined
}

/** How long opening the start page may take. */
const START_TIMEOUT_MS = 30_000
/** How long starting or attaching waits for the recorder's in-document toolbar. */
const RECORDER_READY_TIMEOUT_MS = 5_000
/** Shown once when the recorder's toolbar did not appear within the readiness budget. */
export const RECORDER_SLOW_WARNING =
  "The recorder took a long time to start; actions made before the Recording bar appeared may not be recorded."
// fallow-ignore-next-line code-duplication -- timing constants align token-wise with another module's UI column constants; no shared behaviour.
const DEFAULT_THROTTLE_MS = 150
/** Just past Playwright's `kActionBufferTimeout` (500 ms in its `RecorderSignalProcessor`). */
const RECORDER_BUFFER_MS = 600
/** One `_stopRecording` round trip, normally a few milliseconds. */
const FLUSH_BUDGET_MS = 2_000
/** How long received actions may take to drain when a recording ends. */
const DRAIN_BUDGET_MS = 5_000
/** How long a recorded Firefox navigation may wait for its page to answer, below the stop drain limit. */
const NAVIGATE_PROOF_TIMEOUT_MS = 4_000
/** Playwright's 500 ms action buffer plus a 500 ms margin: a risky input older than this has been flushed. */
const RISK_WINDOW_MS = 1_000
/**
 * A browser crash can fire the page's `close` event a moment before the
 * browser's `disconnected`. Wait briefly so a crash is classified as
 * `browser-disconnected` (always unproven) and not as a clean page close.
 */
const PAGE_CLOSE_GRACE_MS = 100
/** How long after any action a navigation can still be the page's own. */
const ACTION_WINDOW_MS = 1_000
const DROPPED_NAVIGATION_WARNING =
  "An address opened right after another action was not recorded. If you opened it yourself, add an Open a page step."
/** A page event dispatched just before Stop (an iframe click, say) can reach the recorder a moment after the click resolves. */
const STOP_FLUSH_GRACE_MS = 50
const log = getLogger("browser-recording")


/** The address without its fragment, which a navigation request does not carry. */
function withoutFragment(url: string): string {
  const hash = url.indexOf("#")
  return hash === -1 ? url : url.slice(0, hash)
}

/** Whether `request` is a redirect that follows `root`. */
function followsRedirect(request: Request, root: Request): boolean {
  for (let from = request.redirectedFrom(); from !== null; from = from.redirectedFrom()) if (from === root) return true
  return false
}

/** The first reason a recording ended. */
type EndCause = "stopped" | "page-closed" | "browser-disconnected" | "page-crashed"

/**
 * Whether a main-page close caught an unflushed risky input: a click or
 * navigation received after the last recorder action, within the risk window.
 */
export function pageCloseUnflushed(state: {
  readonly lastRiskSeq: number
  readonly lastActionSeq: number
  readonly lastRiskAt: number | null
  readonly closeAt: number
}): boolean {
  return (
    state.lastRiskSeq > state.lastActionSeq &&
    state.lastRiskAt !== null &&
    state.closeAt - state.lastRiskAt <= RISK_WINDOW_MS
  )
}
/**
 * How long after a step its dialog may still count as that step's. Playwright
 * holds a click for up to 500 ms and then emits the click and its signals back
 * to back, so a dialog a click opens arrives well inside a second. A dialog
 * that arrives seconds later was opened by a timer — a session expiry, say —
 * and must not be pinned on whichever step happened to go last. Five seconds
 * is the same threshold Playwright uses to decide a navigation belongs to the
 * previous action, and leaves room for a slow page.
 */
const DIALOG_WINDOW_MS = 5_000
/** The longest a step waits for its selector to be made sturdier before keeping the recorder's. */
const IMPROVE_TIMEOUT_MS = 1_500
/**
 * How long a click or key press waits for the page to stop changing before
 * its outcome is read. Playwright already held a left click for 500 ms, so a
 * transition of a second or so has mostly happened; the interval is tight
 * because a page that did not change costs one interval.
 */
const OUTCOME_SETTLE_MS = 1_500
const OUTCOME_SETTLE_INTERVAL_MS = 150
/** The most one read of the page's landmarks, or one count of a check's elements, may take. */
const OBSERVE_TIMEOUT_MS = 1_000
const OBSERVE_MAX_MS = 1_500
/** How many of the page's last paths are kept, which is far more than a user visits in the half second one is looked up for. */
const PATHS_KEPT = 50
/** How many recent main-frame navigation requests are remembered in memory to check a recorded navigate. */
const NAVIGATIONS_KEPT = 32
/** The chain part Playwright writes between an iframe and what is inside it, the way `selector_parse` reads it. */
const ENTER_FRAME = "internal:control=enter-frame"
/** A new click or key press: what earns a check of its outcome. A click Playwright reports after a key press with no count is noise. */
function changesPage(kind: "added" | "updated", action: RecorderAction): boolean {
  return kind === "added" && (action.name === "press" || (action.name === "click" && action.clickCount !== 0))
}

/**
 * Whether an action can change what a check already under way would read.
 * Everything can — a fill brings text the page may show, and a page closing
 * takes the page away — except the click Playwright reports after a key press
 * with no count, which is noise.
 */
function affectsOutcome(action: RecorderAction): boolean {
  return action.name !== "closePage" && !(action.name === "click" && action.clickCount === 0)
}

/**
 * What one improved selector is remembered by: the path the page was on when
 * the user acted, whether the action was a click, and the selector Playwright
 * wrote. A fragile selector such as `button >> nth=1` repeats across pages and
 * for both clicks and fills, so anything less would hand a step an element the
 * user never touched.
 */
export function selectorImprovementKey(actedPath: string | null, selector: string, isClick: boolean): string {
  return `${actedPath ?? ""}\u0000${isClick ? "click" : "other"}\u0000${selector}`
}

/** What an abandoned recording tells its owner: nothing at all. */
const SILENT_LISTENER: RecordingListener = { step: () => undefined, warning: () => undefined, ended: () => undefined }

/** The fixed rejection for an acquisition cancelled through {@link RecordingOptions.signal}; it never carries a reason or value. */
function recordingCancelled(): BrowserSessionError {
  return new BrowserSessionError("the recording was cancelled")
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw recordingCancelled()
}

/** One browser's startup cleanup: an abort closes it once, and startup steps race the same signal. */
interface Acquisition {
  readonly cancelled: () => boolean
  readonly run: <T>(work: () => Promise<T>) => Promise<T>
  readonly close: () => Promise<void>
  readonly release: () => void
}

/**
 * Own a browser's acquisition cleanup from the moment it exists: an abort
 * silences the recording and closes the browser once, while every startup
 * step races the same signal so cancellation never waits for a navigation or
 * readiness budget. The single abort listener is removed when ownership
 * transfers to the returned recording or startup fails.
 */
function watchAcquisition(browser: Browser, signal: AbortSignal | undefined, onCancel: () => void): Acquisition {
  let closing: Promise<void> | null = null
  let cancelled = false
  let resolveAborted: () => void = () => undefined
  const aborted = new Promise<void>((resolve) => {
    resolveAborted = resolve
  })
  const close = (): Promise<void> => {
    closing ??= Promise.resolve()
      .then(() => browser.close())
      .catch(() => undefined)
    return closing
  }
  const cancel = (): void => {
    if (cancelled) return
    cancelled = true
    try {
      onCancel()
    } catch {
      // Silencing the listener is best effort; closing the browser still runs.
    }
    void close()
    resolveAborted()
  }
  const release = (): void => {
    signal?.removeEventListener("abort", cancel)
  }
  if (signal !== undefined) {
    if (signal.aborted) cancel()
    else signal.addEventListener("abort", cancel, { once: true })
  }
  const run = async <T>(work: () => Promise<T>): Promise<T> => {
    if (cancelled) throw recordingCancelled()
    const operation = work()
    const outcome = await Promise.race([
      operation.then(
        (value) => ({ kind: "value" as const, value }),
        (error: unknown) => ({ kind: "error" as const, error }),
      ),
      aborted.then(() => ({ kind: "cancelled" as const })),
    ])
    if (cancelled || outcome.kind === "cancelled") throw recordingCancelled()
    if (outcome.kind === "error") throw outcome.error
    return outcome.value
  }
  return { cancelled: () => cancelled, run, close, release }
}


/** In the page: whether the element is an image map area, with the recorder event's ref when supplied. */
function isImageMapAreaInPage(element: Element, ref: string | null): boolean {
  try {
    if (!(element instanceof HTMLAreaElement)) return false
    if (ref !== null) {
      const actual = (element as unknown as { readonly _ariaRef?: { readonly ref?: unknown } })._ariaRef?.ref
      if (typeof actual !== "string" || actual !== ref) return false
    }
    return true
  } catch {
    return false
  }
}

/** Whether the element behind `selector` is an image map area; errors and slow answers count as no. */
function checkImageMapTarget(page: Page, selector: string, ref: string | undefined): Promise<boolean> {
  // A failed query answers false: an <area> click that navigates before it becomes a plain click that fails loudly on replay, never a false pass.
  try {
    const answer = page
      .locator(selector)
      .evaluate(isImageMapAreaInPage, ref ?? null, { timeout: OBSERVE_TIMEOUT_MS })
    return within(answer, OBSERVE_MAX_MS, false)
  } catch {
    return Promise.resolve(false)
  }
}

/** In the page: the label and identifying attributes of a field, to tell a swapped password field from a new one. */
function fieldIdentityInPage(element: Element): string {
  try {
    const input = element as HTMLInputElement
    const labels = input.labels == null ? "" : Array.from(input.labels).map((label) => (label.textContent ?? "").trim()).join(" ")
    return `${labels}|${input.getAttribute("aria-label") ?? ""}|${input.getAttribute("placeholder") ?? ""}|${input.getAttribute("name") ?? ""}`
  } catch {
    return ""
  }
}

/** The identity of the element behind `selector`, or null when it cannot be read. */
function fieldIdentity(page: Page, selector: string): Promise<string | null> {
  try {
    const answer = page.locator(selector).evaluate(fieldIdentityInPage, undefined, { timeout: OBSERVE_TIMEOUT_MS })
    return within(answer, OBSERVE_MAX_MS, null)
  } catch {
    return Promise.resolve(null)
  }
}

/**
 * One recording: a browser the user clicks through, with Playwright's in-page
 * recorder toolbar, turned into browser steps as they happen.
 *
 * Recorder events arrive synchronously and are handled one at a time, in
 * order, because a fill needs one question to the page (is this a password
 * field?) before it can be converted. The question is asked as the event
 * arrives and its answer awaited in the queue. Typing sends one update per keystroke;
 * those are sent at most once per {@link DEFAULT_THROTTLE_MS}, and a new step
 * first flushes the updates before it, so the order never changes.
 *
 * A click or key press is followed, in the same turn of the queue, by the
 * check that proves what it did (see {@link outcomeCheck}): the page is let
 * settle, read, and compared with the page as the user acted — the snapshot
 * Playwright's recorder took in the page at that moment, and the path the
 * page was on then. The next event waits in the queue meanwhile, so the check
 * always lands right after its action, and every wait is bounded, so a slow
 * page delays steps but never drops one. Two clicks earn no check: one that
 * only puts the cursor in a text field, where the user is about to type, and
 * one inside an iframe, whose snapshot is another document. A check is
 * dropped when another action is still waiting behind it: the page may
 * already show what that action did, or hold the text it is typing.
 */
export class BrowserRecording {
  private queue: Promise<void> = Promise.resolve()
  /**
   * Every action received and not yet handled, each answering whether it may
   * change what a check under way would read. A text or a choice in this set is
   * test data a check must not pin on the page; a click in it may turn the
   * page over first.
   */
  private readonly waitingOutcomes = new Set<Promise<boolean>>()
  /** The main page's paths, newest last, and when it reached each: what the page was on when the user acted. */
  private readonly paths: Array<{ readonly at: number; readonly path: string | null }> = []
  /** Firefox: main-frame navigation requests by address without fragment, and whether each answered without failing. */
  private readonly navigationRequests = new Map<string, { answered: boolean; failed: boolean }>()
  private readonly firefox: boolean
  private mainPage: Page | null = null
  private accepting = true
  private stopping: Promise<void> | null = null
  private abandoned = false
  private ending = false
  private sealed = false
  private closingByUs = false
  private endedSent = false
  private deliveryFailed = false
  /** When the last recorder action arrived, to tell a dialog it opened from one the page raised later. */
  private lastActionAt: number | null = null
  /** The newest main-document request since the last recorded action, to tell a navigation the page started. */
  private mainNavigation: {
    readonly method: string
    readonly referer: boolean
    readonly chained: boolean
    readonly at: number
    readonly request: Request
    url: string
    responded: boolean
    committed: boolean
    committedAt: number
  } | null = null
  /** When the last action other than a navigation, popup or noise arrived. */
  private lastUserActionAt: number | null = null
  private droppedNavigationWarned = false
  /** Password fields seen in this recording: selector → the page address and field identity where it was a password. */
  private readonly passwordSelectors = new Map<string, string>()
  /** The field being typed into, and whether it is a password field. */
  private typing: { readonly selector: string; readonly field: Promise<SensitiveFieldFlags> } | null = null
  /** Receipt order of recorder actions and risky main-page inputs. */
  private eventSeq = 0
  private lastActionSeq = 0
  private lastRiskSeq = 0
  private lastRiskAt: number | null = null
  private pageCloseUnflushed = false
  private pageCloseTimer: ReturnType<typeof setTimeout> | null = null
  private crashed = false
  private slowRecorderWarned = false
  private droppedLate = false
  private lateJobs = 0
  private deliveredSteps = 0
  private deliveredWarnings = 0
  /** One navigation outcome check may still run while ending, so a Stop after a link or form click keeps its URL check. */
  private endedCheckUsed = false
  /** The last selector made sturdier, by {@link selectorImprovementKey}, and its answer: only the run of events that repeat it reuses it. */
  private lastImproved: { readonly key: string; readonly answer: Promise<string> } | null = null
  private readonly sentStepIds = new Set<string>()
  private readonly pending = new Map<string, RecordedBrowserStep>()
  private readonly canvasObserverKey = randomUUID()
  private readonly inputBindingName = randomUUID()
  private readonly popupIds = new WeakMap<Page, string>()
  private nextPopupId = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly converter: RecordingConverter
  private listener: RecordingListener

  private constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    private readonly options: RecordingOptions,
    pageAlreadyOpen: boolean,
  ) {
    this.converter = new RecordingConverter(options.values, options.newStepId, options.takenSecretNames, pageAlreadyOpen)
    this.listener = options.listener
    this.firefox = browser.browserType().name() === "firefox"
  }

  /**
   * Run one browser's startup under a single acquisition owner: every step
   * races the signal, an abort or failure silences the recording and closes
   * the browser once, and success removes the abort listener before handing
   * the recording to its caller.
   */
  private static async acquire(
    browser: Browser,
    signal: AbortSignal | undefined,
    begin: (
      acquisition: Acquisition,
      adopt: (recording: BrowserRecording) => BrowserRecording,
    ) => Promise<BrowserRecording>,
  ): Promise<BrowserRecording> {
    const owned: { recording: BrowserRecording | null } = { recording: null }
    const acquisition = watchAcquisition(browser, signal, () => owned.recording?.abandon())
    const adopt = (recording: BrowserRecording): BrowserRecording => {
      owned.recording = recording
      return recording
    }
    try {
      if (acquisition.cancelled()) throw recordingCancelled()
      const started = await begin(acquisition, adopt)
      if (acquisition.cancelled()) throw recordingCancelled()
      acquisition.release()
      return started
    } catch (error) {
      // The recorder may already have sent a step, and closing the browser fires
      // `disconnected`, which would end the recording: silence it first, or a
      // start that failed would still put steps on the canvas and report an end.
      acquisition.release()
      owned.recording?.abandon()
      await acquisition.close()
      if (acquisition.cancelled()) throw recordingCancelled()
      throw error
    }
  }

  /** Launch the browser, start recording and open the start page. Throws, with nothing left open, when any of it fails or the signal aborts. */
  public static async start(options: NewRecordingOptions): Promise<BrowserRecording> {
    const signal = options.signal
    throwIfCancelled(signal)
    let launched: Awaited<ReturnType<typeof launchBrowser>>
    try {
      launched = await launchBrowser(options.launch)
    } catch (error) {
      throwIfCancelled(signal)
      throw error
    }
    const browser = launched.browser
    return BrowserRecording.acquire(browser, signal, async (acquisition, adopt) => {
      const context = await acquisition.run(() => browser.newContext(contextOptions(options.launch)))
      await acquisition.run(() => installErrorPage(context))
      const started = adopt(new BrowserRecording(browser, context, options, false))
      await acquisition.run(() => installPageKeyObserver(context))
      await acquisition.run(() => installPasswordObserver(context))
      await acquisition.run(() => installScrollObserver(context))
      await acquisition.run(() => installCanvasObserver(context, started.canvasObserverKey))
      await acquisition.run(() => started.listen())
      // Playwright 1.64.1 installs its recorder click listener before ours
      // only if the observer's init script is added after _startRecording.
      // That late init script can miss the recorder's first
      // __pw_recorderState poll; the next poll self-corrects, and readiness
      // waits for the mode observed there.
      await acquisition.run(() => installInputObserver(context, started.inputBindingName, started.onInputSignal))
      const page = await acquisition.run(() => context.newPage())
      await acquisition.run(() => assertPageLocale(page, options.launch.page?.locale))
      started.watch(page)
      const proxyStateBefore = launched.proxyState()
      try {
        await acquisition.run(() => page.goto(options.startUrl, { waitUntil: "load", timeout: START_TIMEOUT_MS }))
      } catch (error) {
        if (acquisition.cancelled()) throw recordingCancelled()
        const proxyState = launched.proxyState()
        const explanation = proxyFailureExplanation(
          error,
          (options.launch.clientCertificates?.length ?? 0) > 0,
          proxyStateBefore,
          proxyState,
        )
        if (explanation !== undefined) throw new BrowserSessionError(explanation)
        throw new BrowserSessionError(`the start page could not be opened: ${navigationFailure(error, START_TIMEOUT_MS)}`)
      }
      await acquisition.run(() => started.awaitRecorderReady(page))
      return started
    })
  }

  /**
   * Record on a page a run left open (re-recording from a step), and own its
   * browser from now on: stopping closes it. The page is not reloaded, so the
   * first step recorded is the user's first action. A signal already aborted
   * rejects before touching the page; later cancellation or failure closes
   * the browser recording cannot start in.
   */
  public static async attach(page: Page, options: RecordingOptions): Promise<BrowserRecording> {
    const signal = options.signal
    throwIfCancelled(signal)
    const context = page.context()
    const browser = context.browser()
    if (browser === null) throw new BrowserSessionError("the replayed page has no browser to record in")
    return BrowserRecording.acquire(browser, signal, async (acquisition, adopt) => {
      // The last replayed step may have armed an answer for a dialog it never
      // opened; left armed, it would answer the first dialog of the recording.
      disarmDialog(page)
      const started = adopt(new BrowserRecording(browser, context, options, true))
      await acquisition.run(() => installPageKeyObserver(context, page))
      await acquisition.run(() => installPasswordObserver(context, page))
      await acquisition.run(() => installScrollObserver(context, page))
      await acquisition.run(() => installCanvasObserver(context, started.canvasObserverKey, page))
      started.watch(page)
      // Before the recorder is enabled, so the observer traps the private
      // Playwright 1.64.1 binding assigned on this already-open page and any
      // input before its toolbar appears is reported as early. When the hook
      // later appears, its recordedClick listener is registered after
      // Playwright's click listener. A late seed is self-corrected by the
      // next recorder-state poll.
      await acquisition.run(() => installInputObserver(context, started.inputBindingName, started.onInputSignal, page))
      await acquisition.run(() => started.listen())
      await acquisition.run(() => page.bringToFront())
      await acquisition.run(() => started.awaitRecorderReady(page))
      return started
    })
  }

  /** Answer dialogs, and turn what Playwright's recorder reports into steps. */
  private async listen(): Promise<void> {
    // With nobody listening, Playwright cancels every dialog, and a confirm()
    // flow would be recorded on a page where the user's confirmation never
    // happened. OK is what a test of that flow usually means; the step
    // records it (`dialog: "accept"`), and the panel can switch it to Cancel.
    this.context.on("dialog", (dialog) => void dialog.accept().catch(() => undefined))
    await (this.context as unknown as RecordingContext)._startRecording(
      { language: "javascript" },
      {
        actionAdded: (page, action) => this.receive("added", page, action),
        actionUpdated: (page, action) => this.receive("updated", page, action),
        signalAdded: (page, signal) => this.receiveSignal(page, signal),
      },
    )
  }

  /** The page the run will drive: closing it, crashing it, or the browser going away ends the recording. */
  private watch(page: Page): void {
    this.mainPage ??= page
    this.recordPath(Date.now(), pathOf(page.url()))
    // Same-document navigations (a single-page app's pushState) count too.
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return
      const navigation = this.mainNavigation
      if (navigation?.committed === true && Date.now() - navigation.committedAt > ACTION_WINDOW_MS) {
        this.mainNavigation = null
      } else if (navigation?.responded === true && !navigation.committed) {
        navigation.committed = true
        navigation.committedAt = Date.now()
      }
      this.markRisk()
      this.recordPath(Date.now(), pathOf(frame.url()))
    })
    if (this.firefox) this.watchMainFrameRequests(page)
    page.on("request", (request) => this.rememberMainNavigation(page, request))
    page.on("response", (response) => {
      const navigation = this.mainNavigation
      if (navigation !== null && navigation.request === response.request()) navigation.responded = true
    })
    page.on("requestfailed", (request) => {
      const navigation = this.mainNavigation
      if (navigation !== null && navigation.request === request && !navigation.committed) this.mainNavigation = null
    })
    page.on("download", (download) => {
      const navigation = this.mainNavigation
      if (navigation !== null && !navigation.committed && download.url() === navigation.url) this.mainNavigation = null
    })
    page.on("close", () => {
      this.pageCloseUnflushed = pageCloseUnflushed({
        lastRiskSeq: this.lastRiskSeq,
        lastActionSeq: this.lastActionSeq,
        lastRiskAt: this.lastRiskAt,
        closeAt: Date.now(),
      })
      if (this.abandoned || this.stopping !== null) return
      this.pageCloseTimer ??= setTimeout(() => {
        this.pageCloseTimer = null
        void this.end("page-closed")
      }, PAGE_CLOSE_GRACE_MS)
    })
    page.on("crash", () => {
      this.crashed = true
      void this.end("page-crashed")
    })
    this.browser.on("disconnected", () => {
      if (this.closingByUs) return
      void this.end("browser-disconnected")
    })
  }

  /** Remember main-frame navigation requests and their answers, for checking a recorded navigate after the page moved on. */
  private watchMainFrameRequests(page: Page): void {
    const main = page.mainFrame()
    const isMainNavigation = (request: Request): boolean => {
      try {
        return request.isNavigationRequest() && request.frame() === main
      } catch {
        return false
      }
    }
    page.on("request", (request) => {
      if (!isMainNavigation(request)) return
      this.noteNavigation(request.url(), false, false)
    })
    page.on("response", (response) => {
      const request = response.request()
      if (!isMainNavigation(request)) return
      this.noteNavigation(request.url(), true, false)
    })
    page.on("requestfailed", (request) => {
      if (!isMainNavigation(request)) return
      this.noteNavigation(request.url(), false, true)
    })
  }

  private noteNavigation(url: string, answered: boolean, failed: boolean): void {
    const key = withoutFragment(url)
    this.navigationRequests.delete(key)
    this.navigationRequests.set(key, { answered, failed })
    if (this.navigationRequests.size > NAVIGATIONS_KEPT) {
      const oldest = this.navigationRequests.keys().next().value
      if (oldest !== undefined) this.navigationRequests.delete(oldest)
    }
  }

  /** Remember the newest main-document request; its headers are read only to tell whether a Referer is present. */
  private rememberMainNavigation(page: Page, request: Request): void {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return
    if (request.redirectedFrom() !== null) {
      this.noteNavigationRedirect(request)
      return
    }
    const open = this.mainNavigation
    if (open !== null && !this.isPageMade(open) && !this.withinActionWindow(open.at)) return
    const at = Date.now()
    this.mainNavigation = {
      method: request.method(),
      referer: request.headers()["referer"] !== undefined,
      chained: this.chainsFrom(open, at),
      at,
      request,
      url: request.url(),
      responded: false,
      committed: false,
      committedAt: 0,
    }
  }

  /** Record the newest URL of a redirect chain that follows the tracked request. */
  private noteNavigationRedirect(request: Request): void {
    const open = this.mainNavigation
    if (open !== null && !open.committed && followsRedirect(request, open.request)) open.url = request.url()
  }

  /** Whether a request at `at` directly follows a recent page-made navigation. */
  private chainsFrom(open: BrowserRecording["mainNavigation"], at: number): boolean {
    return open !== null && this.isPageMade(open) && (!open.committed || at - open.committedAt <= ACTION_WINDOW_MS)
  }

  /** Whether the request is the page's own, judged with the last action as known when the navigation is recorded. */
  private isPageMade(navigation: {
    readonly method: string
    readonly referer: boolean
    readonly chained: boolean
    readonly at: number
  }): boolean {
    return (
      navigation.method !== "GET" ||
      (navigation.referer && (navigation.chained || this.withinActionWindow(navigation.at)))
    )
  }

  /** Whether a request that began at `at` is within one second of the last action, either side. */
  private withinActionWindow(at: number): boolean {
    return this.lastUserActionAt !== null && Math.abs(at - this.lastUserActionAt) <= ACTION_WINDOW_MS
  }

  /** A recorded action other than a navigation or popup starts a new page-started window. */
  private noteUserAction(): void {
    if (this.mainNavigation?.committed === true) this.mainNavigation = null
    this.lastUserActionAt = Date.now()
  }

  /** The last action's time when this navigation was started by the page, and whether timing alone decided it. */
  private pageStartedNavigationAt(): { readonly actedAt: number; readonly timingOnly: boolean } | null {
    const navigation = this.mainNavigation
    const actedAt = this.lastUserActionAt
    this.mainNavigation = null
    if (actedAt === null) return null
    const byPage = navigation !== null && this.isPageMade(navigation)
    if (!byPage && !this.withinActionWindow(navigation?.at ?? Date.now())) return null
    return { actedAt, timingOnly: navigation !== null && !byPage }
  }

  /** Warn once per recording when a dropped navigate had no Referer and no POST and was dropped by timing alone. */
  private warnDroppedNavigation(): void {
    if (this.droppedNavigationWarned) return
    this.droppedNavigationWarned = true
    this.emitWarning(DROPPED_NAVIGATION_WARNING)
  }

  private recordPath(at: number, path: string | null): void {
    this.paths.push({ at, path })
    if (this.paths.length > PATHS_KEPT) this.paths.shift()
  }

  /** Wait for the in-document recorder toolbar; on timeout warn once and continue. */
  private async awaitRecorderReady(page: Page): Promise<void> {
    const ready = await waitForRecorder(page, this.inputBindingName, RECORDER_READY_TIMEOUT_MS)
    if (ready || this.abandoned || this.sealed) return
    if (page.isClosed() || this.crashed || !this.browser.isConnected()) return
    this.warnSlowRecorder()
  }

  private warnSlowRecorder(): void {
    if (this.slowRecorderWarned || this.abandoned || this.sealed) return
    this.slowRecorderWarned = true
    this.emitWarning(RECORDER_SLOW_WARNING)
  }

  /** An input signal is synchronous: stamp clicks in receipt order with no await. */
  private readonly onInputSignal = (page: Page, signal: InputSignal): void => {
    if (!this.accepting) return
    if (page !== this.mainPage) return
    if (signal === "click") {
      this.markRisk()
      return
    }
    // Early input has no recorder action to report (and never carries its
    // keys, target or text): always queue one fixed gap in receipt order. The
    // observer decided synchronously that the recorder was not listening; it
    // may attach before this job runs. Its pending promise also holds back an
    // in-flight automatic outcome check that could echo what the user did.
    this.enqueueSignal(() => this.report(this.converter.inputBeforeRecorder()), Promise.resolve(true))
  }

  private markRisk(): void {
    this.eventSeq += 1
    this.lastRiskSeq = this.eventSeq
    this.lastRiskAt = Date.now()
  }

  private markAction(): void {
    this.eventSeq += 1
    this.lastActionSeq = this.eventSeq
  }

  /** The page being recorded. */
  public get page(): Page | null {
    return this.mainPage
  }

  /**
   * End the recording: handle every event already received, send what is
   * left, close the browser and tell the listener. Safe to call more than
   * once, and when the user has already closed the browser.
   */
  public stop(): Promise<void> {
    return this.end("stopped")
  }

  /** End the recording for the first cause that fires. Safe to call more than once. */
  private end(cause: EndCause): Promise<void> {
    if (this.abandoned) return Promise.resolve()
    if (this.stopping === null && cause !== "page-closed" && this.pageCloseTimer !== null) {
      clearTimeout(this.pageCloseTimer)
      this.pageCloseTimer = null
    }
    this.stopping ??= this.finish(cause)
    return this.stopping
  }

  /**
   * Discard a recording whose start is failing. Its owner was told the start
   * failed, so nothing it has sent or still sends — a step, a warning, or the
   * end that closing the browser would report — may reach the listener.
   */
  private abandon(): void {
    this.abandoned = true
    this.accepting = false
    this.listener = SILENT_LISTENER
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pageCloseTimer !== null) {
      clearTimeout(this.pageCloseTimer)
      this.pageCloseTimer = null
    }
  }

  private async finish(cause: EndCause): Promise<void> {
    this.ending = true
    const flushBudgetMs = this.options.flushBudgetMs ?? FLUSH_BUDGET_MS
    const drainBudgetMs = this.options.drainBudgetMs ?? DRAIN_BUDGET_MS
    let flushed = false
    let drained = false
    let finishFailed = false
    let proven = false
    try {
      if (cause === "stopped") await new Promise<void>((resolve) => setTimeout(resolve, STOP_FLUSH_GRACE_MS))
      // Flush Playwright's 500 ms action buffer while still accepting, then stop accepting.
      flushed = await this.flushRecorder(flushBudgetMs)
      this.accepting = false
      drained = await within(this.queue.then(() => true), drainBudgetMs, false)
      if (!drained) this.markLate()
      // Flush coalesced updates before finishing the converter, send its final
      // updates through the same dedupe, and flush all of them before deciding
      // whether delivery was proved. Late queue work is sealed off in finally.
      this.flushPending()
      try {
        this.emitOutput(this.converter.finish())
      } catch {
        finishFailed = true
      }
      this.flushPending()
      proven = !finishFailed && this.isProven(cause, flushed, drained)
      if (!proven) {
        this.emitOutput(this.converter.deliveryUnproven())
        this.flushPending()
      }
    } finally {
      this.sealed = true
      if (this.timer !== null) {
        clearTimeout(this.timer)
        this.timer = null
      }
      if (this.pageCloseTimer !== null) {
        clearTimeout(this.pageCloseTimer)
        this.pageCloseTimer = null
      }
      this.pending.clear()
      this.closingByUs = true
      await this.browser.close().catch(() => undefined)
      this.emitEnded()
      log.info("recording ended", {
        cause,
        proven,
        counts: {
          steps: this.deliveredSteps,
          warnings: this.deliveredWarnings,
          droppedLate: this.droppedLate ? 1 : 0,
          late: this.lateJobs,
        },
      })
    }
  }

  /** Ask Playwright to flush and stop its recorder; true only when it resolved within the budget. */
  private flushRecorder(budgetMs: number): Promise<boolean> {
    let call: Promise<void>
    try {
      call = (this.context as unknown as RecordingContext)._stopRecording()
    } catch {
      return Promise.resolve(false)
    }
    return within(
      call.then(
        () => true,
        () => false,
      ),
      budgetMs,
      false,
    )
  }

  /** Whether the end cause and all its checks prove every reported action reached the workflow. */
  private isProven(cause: EndCause, flushed: boolean, drained: boolean): boolean {
    if (cause === "browser-disconnected" || cause === "page-crashed") return false
    if (!drained || this.deliveryFailed || this.droppedLate || this.lateJobs > 0) return false
    if (this.pageCloseUnflushed) return false
    return cause !== "stopped" || flushed
  }

  private markLate(): void {
    this.lateJobs += 1
  }

  private markDroppedLate(): void {
    if (!this.abandoned) this.droppedLate = true
  }

  private emitOutput(output: ConverterOutput): void {
    for (const warning of output.warnings) this.emitWarning(warning)
    for (const step of output.steps) this.send(step)
  }

  private emitWarning(warning: string): void {
    this.deliveredWarnings += 1
    this.deliver("warning", () => this.listener.warning(warning))
  }

  private emitStep(step: RecordedBrowserStep): void {
    this.deliveredSteps += 1
    this.deliver("step", () => this.listener.step(step))
  }

  private deliver(_kind: "warning" | "step" | "ended", call: () => void): void {
    try {
      call()
    } catch {
      this.deliveryFailed = true
    }
  }

  private emitEnded(): void {
    if (this.endedSent) return
    this.endedSent = true
    this.deliver("ended", () => this.listener.ended())
  }

  // fallow-ignore-next-line complexity -- one guard around the existing receipt branches; CRAP is a coverage estimate.
  private receive(kind: "added" | "updated", page: Page, raw: unknown): void {
    if (!this.accepting) {
      this.markDroppedLate()
      return
    }
    this.markAction()
    // The first page the recorder reports is the one the run will drive.
    this.mainPage ??= page
    const onMainPage = page === this.mainPage
    const classified = this.classifyAction(raw)
    if (classified.kind === "malformed") {
      this.enqueueFailure(kind)
      return
    }
    if (classified.kind === "noise") {
      this.lastActionAt = Date.now()
      this.enqueue(() => this.report(this.converter.noise()), kind)
      return
    }
    if (classified.kind === "unsupported") {
      this.lastActionAt = Date.now()
      if (onMainPage) this.noteUserAction()
      const popupId = onMainPage ? undefined : this.popupIdFor(page)
      this.enqueue(
        () => this.report(this.converter.unsupported(classified, popupId)),
        kind,
        classified.action,
        Promise.resolve(true),
      )
      return
    }
    if (onMainPage && this.handleMainPageAction(kind, page, classified.action)) return
    this.receiveAction(kind, page, raw, classified.action, classified.ref, onMainPage)
  }

  /**
   * Apply the page-started navigation rule to a main-page action. True when
   * the action was a navigation the page started, whose replacement check was
   * queued so the caller drops the navigate step.
   */
  private handleMainPageAction(kind: "added" | "updated", page: Page, action: RecorderAction): boolean {
    if (action.name === "navigate") {
      const dropped = this.pageStartedNavigationAt()
      // A page that did not open stays a recorded step, whoever started it.
      if (dropped === null || (action.url !== undefined && isErrorPageUrl(action.url))) return false
      this.lastActionAt = Date.now()
      const proof = this.navigateProof(page, action, true)
      this.enqueue(async () => {
        if (proof !== undefined && !(await proof)) {
          this.report(this.converter.processingError(kind, { name: action.name }))
          return
        }
        if (dropped.timingOnly) this.warnDroppedNavigation()
        await this.checkPageNavigation(page, dropped.actedAt)
      }, kind)
      return true
    }
    if (action.name !== "openPage") this.noteUserAction()
    return false
  }

  /** The address check a navigation the page started earns: no landmarks, only the path at the last action and now. */
  private async checkPageNavigation(page: Page, actedAt: number): Promise<void> {
    // Once Stop is asked for, one address check is kept, as after a click; the rest would hold later steps past the drain limit.
    if (this.ending) {
      if (this.endedCheckUsed || pathOf(page.url()) === this.pathAt(actedAt)) return
      this.endedCheckUsed = true
    }
    try {
      await settle(page, OUTCOME_SETTLE_MS, OUTCOME_SETTLE_INTERVAL_MS)
      // Firefox keeps the address of a page it could not open: ask the page.
      const address = await pageAddress(page)
      if (address === null || isErrorPageUrl(address)) return
      if ((await Promise.all([...this.waitingOutcomes])).some((changes) => changes)) return
      const before: PageState = { path: this.pathAt(actedAt), landmarks: [] }
      const after: PageState = { path: pathOf(address), landmarks: [] }
      const check = outcomeCheck(before, after, this.converter.avoidedTexts(), this.converter.checkValues())
      if (check !== null) this.report(this.converter.addCheck(check.config))
    } catch {
      // An automatic check never creates a gap or fails a step.
    }
  }

  /** Validate a raw action; a classifier that throws is treated like a malformed payload so it cannot escape the listener. */
  private classifyAction(raw: unknown): RawActionClass {
    try {
      return classifyRecorderAction(raw)
    } catch {
      return { kind: "malformed" }
    }
  }

  private receiveAction(
    kind: "added" | "updated",
    page: Page,
    raw: unknown,
    action: RecorderAction,
    ref: string | undefined,
    onMainPage: boolean,
  ): void {
    // Read here, at receipt, not in the queue: a dialog is judged on how long
    // after the action Playwright sent it, and the queue may lag behind that.
    this.lastActionAt = Date.now()
    try {
      const receipt = this.receiptWork(kind, page, raw, action, ref, onMainPage)
      this.enqueue(() => this.handle(kind, page, action, onMainPage, receipt), kind, action, receipt.unhandled)
    } catch {
      this.enqueueFailure(kind, action)
    }
  }

  /** Ask the page at receipt about the action; a synchronous failure becomes a processing-error gap. */
  private receiptWork(
    kind: "added" | "updated",
    page: Page,
    raw: unknown,
    action: RecorderAction,
    ref: string | undefined,
    onMainPage: boolean,
  ): ActionReceipt {
    // Asked of the page now, not when the queue reaches the event: a click's
    // outcome check holds the queue for a moment, and by then the field may
    // be gone — a password field read too late would count as one not found,
    // and a click's element is still the one the user used.
    const { field, imageMap } = this.receiptQueries(kind, page, action, onMainPage, ref)
    // Asked at receipt: a page-level key handler may already have replaced the
    // page text and moved focus by the time the queue reaches this event.
    const pageLevel = this.pageLevelKey(page, action, onMainPage, ref)
    const navigateProof = this.navigateProof(page, action, onMainPage)
    // The path the page was on when the user acted, read before the selector is
    // improved: a navigation the action itself caused has moved the page by now.
    const actedPath = this.pathAsActed()
    // A positioned click keeps the recorder's raw selector and has its target
    // measured now, while the action is still the one the user made.
    const position = this.clickPosition(page, action, onMainPage, ref)
    const improved = this.improvedSelectorAtReceipt(page, action, onMainPage, actedPath, position !== undefined)
    const before = this.pageBeforeAction(kind, action, onMainPage, actedPath, raw)
    const unhandled = this.outcomeTracker(page, action, onMainPage)
    return {
      field,
      imageMap,
      pageLevel,
      position,
      improved,
      before,
      unhandled,
      popupId: onMainPage ? undefined : this.popupIdFor(page),
      navigateProof,
    }
  }

  /**
   * In Firefox, the page keeps the whole address a navigation failed at and
   * the page it moved on to; a recorded `navigate` is kept only when its own
   * document is known to have opened: the page answers with that good address,
   * or the main-frame navigation request for it got a response and did not fail.
   */
  private navigateProof(page: Page, action: RecorderAction, onMainPage: boolean): Promise<boolean> | undefined {
    if (!this.firefox || !onMainPage || action.name !== "navigate" || action.url === undefined) return undefined
    const expected = action.url
    return pageAddress(page, NAVIGATE_PROOF_TIMEOUT_MS).then(
      (address) => {
        if (address === null || isErrorPageUrl(address)) return false
        if (address === expected) return true
        const record = this.navigationRequests.get(withoutFragment(expected))
        return record !== undefined && record.answered && !record.failed
      },
      () => false,
    )
  }

  /** Queue a processing-error gap for an event that could not be classified or read, pending on any page. */
  private enqueueFailure(kind: "added" | "updated", action?: RecorderAction): void {
    this.enqueue(() => this.report(this.converter.processingError(kind, action)), kind, action, Promise.resolve(true))
  }

  /**
   * Queue one recorder job, in order. Replacing the swallow here is what keeps
   * a failed conversion from dropping its action: its failure is reported as
   * one processing-error gap instead. A pending change is tracked from receipt
   * until the job reaches the front of the queue.
   */
  private enqueue(
    job: () => void | Promise<void>,
    kind: "added" | "updated",
    action?: RecorderAction,
    pending: Promise<boolean> | null = null,
  ): void {
    this.queueJob(job, pending, () => this.reportProcessingError(kind, action))
  }

  /** Queue a signal job; its failure becomes a gap that leaves the current step alone. */
  private enqueueSignal(job: () => void | Promise<void>, pending: Promise<boolean> | null = null): void {
    this.queueJob(job, pending, () => this.reportFailure(() => this.converter.signalProcessingError()))
  }

  /** Append one job to the ordered queue, tracking its pending change until it reaches the front. */
  private queueJob(
    job: () => void | Promise<void>,
    pending: Promise<boolean> | null,
    onFailure: () => void,
  ): void {
    if (pending !== null) this.waitingOutcomes.add(pending)
    this.queue = this.queue
      .then(() => {
        if (pending !== null) this.waitingOutcomes.delete(pending)
        if (this.sealed) {
          this.markLate()
          return
        }
        return job()
      })
      .catch(() => {
        if (pending !== null) this.waitingOutcomes.delete(pending)
        onFailure()
      })
  }

  /** Report a processing-error gap; the only failure left swallowed is reporting itself. */
  private reportProcessingError(kind: "added" | "updated", action?: RecorderAction): void {
    this.reportFailure(() => this.converter.processingError(kind, action))
  }

  /** Report one failure gap, swallowing a failure to report it. */
  private reportFailure(build: () => ConverterOutput): void {
    try {
      this.report(build())
    } catch {
      // There is no listener left to tell.
    }
  }

  /** A stable id for a non-main page, so the converter records one popup step for each. */
  private popupIdFor(page: Page): string {
    const known = this.popupIds.get(page)
    if (known !== undefined) return known
    this.nextPopupId += 1
    const id = `popup-${this.nextPopupId}`
    this.popupIds.set(page, id)
    return id
  }

  /** Ask the page at receipt about the action's field or click target. */
  private receiptQueries(
    kind: "added" | "updated",
    page: Page,
    action: RecorderAction,
    onMainPage: boolean,
    ref: string | undefined,
  ): { field?: Promise<SensitiveFieldFlags>; imageMap?: Promise<boolean> } {
    if (!onMainPage || action.selector === undefined) return {}
    if (readsField(action)) return { field: this.isPasswordField(kind, page, action.selector, ref) }
    if (action.name === "click") return { imageMap: checkImageMapTarget(page, action.selector, ref) }
    return {}
  }

  /**
   * Asked at the first key of a run of typing: at the last one the page may
   * have removed the field, so each key of the run reuses the answer asked
   * when the run began.
   */
  private isPasswordField(
    kind: "added" | "updated",
    page: Page,
    selector: string,
    ref: string | undefined,
  ): Promise<SensitiveFieldFlags> {
    if (kind === "updated" && this.typing?.selector === selector) return this.typing.field
    const field = (async (): Promise<SensitiveFieldFlags> => {
      const flags = await isSensitiveField(page, selector, ref)
      const identity = await fieldIdentity(page, selector)
      const key = identity === null ? null : `${page.url()}\n${identity}`
      if (flags.isPassword) {
        if (key !== null) this.passwordSelectors.set(selector, key)
        return flags
      }
      const known = this.passwordSelectors.get(selector)
      if (known === undefined) return flags
      // A swapped password field keeps its label and page; a new field that
      // merely reuses its test id or selector has another identity.
      if (key !== null && key !== known) {
        this.passwordSelectors.delete(selector)
        return flags
      }
      return { ...flags, isPassword: true }
    })()
    this.typing = { selector, field }
    return field
  }

  /** Whether a main-page press is a page-level key, asked at receipt. */
  private pageLevelKey(
    page: Page,
    action: RecorderAction,
    onMainPage: boolean,
    ref: string | undefined,
  ): Promise<boolean> | undefined {
    if (!onMainPage || action.name !== "press") return undefined
    return isPageKey(page, action, ref)
  }

  /** Measure a positioned main-page click's target now, while it is still the element the user clicked. */
  private clickPosition(
    page: Page,
    action: RecorderAction,
    onMainPage: boolean,
    ref: string | undefined,
  ): ReturnType<typeof recordedCanvasPosition> | undefined {
    if (!onMainPage || action.name !== "click" || action.position == null || action.selector === undefined) return undefined
    return recordedCanvasPosition(page, action.selector, action.position, this.canvasObserverKey, ref).catch(() => null)
  }

  /** Ask for a sturdier selector unless the raw selector stays, the page is elsewhere, or a click keeps its point. */
  private improvedSelectorAtReceipt(
    page: Page,
    action: RecorderAction,
    onMainPage: boolean,
    actedPath: string | null,
    hasPosition: boolean,
  ): Promise<string> | undefined {
    if (action.selector === undefined || !onMainPage || hasPosition) return undefined
    return this.improvedSelector(page, action.selector, action.name === "click", actedPath)
  }

  /** The page as the user acted, for an action that can change it. */
  private pageBeforeAction(
    kind: "added" | "updated",
    action: RecorderAction,
    onMainPage: boolean,
    actedPath: string | null,
    raw: unknown,
  ): PageState | null {
    if (!changesPage(kind, action) || !onMainPage) return null
    return this.pageAsActed(actedPath, raw)
  }

  /** Track an action that may still change what a check under way would read. */
  private outcomeTracker(page: Page, action: RecorderAction, onMainPage: boolean): Promise<boolean> | null {
    return affectsOutcome(action) ? this.mayChangeOutcome(page, action, onMainPage) : null
  }

  /**
   * The page as the user clicked or pressed: the landmarks in the snapshot
   * Playwright's recorder took in the page at that moment, and the path it
   * was on. The action may reach here up to half a second after it happened
   * (Playwright holds a left click that long), so the path is the one the
   * page had that long ago: a navigation since then is counted as this
   * action's.
   */
  private pageAsActed(actedPath: string | null, raw: unknown): PageState | null {
    const landmarks = readActionLandmarks(raw)
    return landmarks === null ? null : { path: actedPath, landmarks }
  }

  /** The path the main page was on when the user acted, or null when it is not known yet. */
  private pathAsActed(): string | null {
    return this.pathAt(Date.now() - RECORDER_BUFFER_MS)
  }

  /** The main page's path at `at`, or null when no path that early is known. */
  private pathAt(at: number): string | null {
    return [...this.paths].reverse().find((entry) => entry.at <= at)?.path ?? null
  }

  /**
   * Whether this action may still change what a check under way would read. A
   * fill or a choice does: its text may be what the page goes on to show. A
   * click does unless it only puts the cursor in a text field, or happens
   * inside an iframe, whose snapshot is another document. An action on a
   * popup counts too: it can change the main page through its opener.
   */
  private async mayChangeOutcome(page: Page, action: RecorderAction, onMainPage: boolean): Promise<boolean> {
    if (!onMainPage) return true
    const selector = action.selector
    if (selector !== undefined && selector.includes(ENTER_FRAME)) return false
    if (action.name !== "click" || selector === undefined) return true
    return !(await this.isTextField(page, selector))
  }

  /** A signal (`dialog`…) goes through the same queue, so it follows the action Playwright sent it after. */
  private receiveSignal(page: Page, raw: unknown): void {
    if (!this.accepting) {
      this.markDroppedLate()
      return
    }
    try {
      const signal = classifyRecorderSignal(raw)
      if (signal.kind === "noise") return
      if (signal.kind === "malformed") {
        this.enqueueSignal(() => this.report(this.converter.signalProcessingError()))
        return
      }
      const onMainPage = page === this.mainPage
      const isRecent = this.lastActionAt !== null && Date.now() - this.lastActionAt <= DIALOG_WINDOW_MS
      this.enqueueSignal(() => this.report(this.converter.signal("dialog", onMainPage, isRecent)))
    } catch {
      this.enqueueSignal(() => this.report(this.converter.signalProcessingError()))
    }
  }

  private async handle(
    kind: "added" | "updated",
    page: Page,
    action: RecorderAction,
    onMainPage: boolean,
    receipt: ActionReceipt,
  ): Promise<void> {
    const proven = receipt.navigateProof === undefined ? true : await receipt.navigateProof
    if (!proven) {
      // Keep no address of the action that was refused: the gap has none.
      this.report(this.converter.processingError(kind, { name: action.name }))
      return
    }
    const flags = await receipt.field
    const selector = receipt.improved === undefined ? action.selector : await receipt.improved
    const resolvedPosition = await receipt.position
    const resolvedPageLevel = await receipt.pageLevel
    const resolvedImageMap = await receipt.imageMap
    const output = this.converter.apply({
      kind,
      action: selector === undefined || selector === action.selector ? action : { ...action, selector },
      onMainPage,
      ...(flags === undefined ? {} : { isPassword: flags.isPassword, isFile: flags.isFile }),
      ...(resolvedPosition === undefined ? {} : { position: resolvedPosition }),
      ...(resolvedPageLevel === undefined ? {} : { pageLevel: resolvedPageLevel }),
      ...(resolvedImageMap === true ? { isImageMap: true } : {}),
      ...(receipt.popupId === undefined ? {} : { popupId: receipt.popupId }),
    })
    this.report(output)
    await this.outcomeCheckFor(page, kind, action, receipt, output.steps.length)
  }

  /**
   * Run the automatic outcome check unless the recording is ending. One
   * navigation check is kept while ending, so a Stop right after a link or
   * form click still records where it went.
   */
  private async outcomeCheckFor(
    page: Page,
    kind: "added" | "updated",
    action: RecorderAction,
    receipt: ActionReceipt,
    steps: number,
  ): Promise<void> {
    const navigated = receipt.before !== null && pathOf(page.url()) !== receipt.before.path
    const endingException = this.ending && navigated && !this.endedCheckUsed
    if (endingException) this.endedCheckUsed = true
    if (this.ending && !endingException) return
    await this.checkOutcomeAfterAction(page, kind, action, receipt.before, receipt.unhandled, steps, endingException)
  }

  /** Run the automatic check for an action that changed the page; a failure drops only the check. */
  private async checkOutcomeAfterAction(
    page: Page,
    kind: "added" | "updated",
    action: RecorderAction,
    before: PageState | null,
    unhandled: Promise<boolean> | null,
    steps: number,
    allowWhileEnding: boolean,
  ): Promise<void> {
    if (before === null || steps === 0 || (this.ending && !allowWhileEnding)) return
    try {
      const earnsOutcome = unhandled !== null && changesPage(kind, action) && (await unhandled)
      if (earnsOutcome) await this.checkOutcome(page, before, allowWhileEnding)
    } catch {
      // The step stays; only its automatic outcome check is dropped.
    }
  }

  /**
   * Add the check that proves what the click or key press just recorded did:
   * wait for the page to settle, then compare it with the page as the user acted.
   */
  private async checkOutcome(page: Page, before: PageState, allowWhileEnding: boolean): Promise<void> {
    await settle(page, OUTCOME_SETTLE_MS, OUTCOME_SETTLE_INTERVAL_MS)
    if (this.ending && !allowWhileEnding) return
    const after = await this.observe(page)
    if (this.ending && !allowWhileEnding) return
    // Playwright reports a left click up to half a second after it happened,
    // so a click it reports in that time may have changed the page before
    // this read. Once the recording is stopping, nothing more arrives.
    if (this.accepting && !this.ending) await new Promise<void>((resolve) => setTimeout(resolve, RECORDER_BUFFER_MS))
    if (after === null) return
    // An action received after this one, and still waiting in the queue, may
    // change the page or type into it: the page read here may show what that
    // action did, or nothing of what this one will, so no check here rather
    // than one pinned on the wrong step.
    if ((await Promise.all([...this.waitingOutcomes])).some((changes) => changes)) return
    const check = outcomeCheck(before, after, this.converter.avoidedTexts(), this.converter.checkValues())
    if (check === null) return
    if (check.probe !== null) {
      const count = await within(buildLocator(page, check.probe, (text) => text).count(), OBSERVE_MAX_MS, 0)
      if (count !== 1) return
    }
    this.report(this.converter.addCheck(check.config))
  }

  /**
   * The page's path and landmarks, read in one bounded call: null when the
   * page cannot answer. The snapshot is taken the way Playwright's recorder
   * takes the one it compares with (`mode: "ai"`, the body), and only its
   * landmarks are kept.
   */
  private async observe(page: Page): Promise<PageState | null> {
    if (page.isClosed()) return null
    const snapshot = await within(page.locator("body").ariaSnapshot({ mode: "ai", timeout: OBSERVE_TIMEOUT_MS }), OBSERVE_MAX_MS, "")
    const landmarks = snapshot === "" ? null : readLandmarks(snapshot)
    if (landmarks === null) return null
    const address = await pageAddress(page)
    if (address !== null && isErrorPageUrl(address)) return null
    return { path: address === null ? null : pathOf(address), landmarks }
  }

  private report(output: ConverterOutput): void {
    if (this.sealed) {
      this.markLate()
      return
    }
    this.emitOutput(output)
  }

  /**
   * Whether the field behind `selector` takes typed text: an input of one of
   * the types Playwright types into, a textarea, something editable, or a
   * widget whose role says text entry. Asked of the page as the click arrives,
   * because by the time the queue reaches it the user has moved on. A page that
   * cannot answer counts as one that does not: a needless check is a nuisance,
   * a missing one means the step after the click is never checked.
   */
  private isTextField(page: Page, selector: string): Promise<boolean> {
    try {
      const answer = page
        .locator(selector)
        .first()
        .evaluate(
          (element) => {
            const role = element.getAttribute("role")
            if (role === "textbox" || role === "searchbox") return true
            if (element instanceof HTMLTextAreaElement) return true
            if (element instanceof HTMLInputElement) return ["text", "search", "email", "password", "tel", "url", "number"].includes(element.type)
            return element instanceof HTMLElement && element.isContentEditable
          },
          undefined,
          { timeout: 1_000 },
        )
      return within(answer, 1_500, false)
    } catch {
      return Promise.resolve(false)
    }
  }

  /**
   * The selector made sturdier, asked once per run of events for the same
   * selector, page and action kind — the updates typing sends — and never
   * blocking a step for long: a page that cannot answer leaves the
   * selector as the recorder wrote it. A bare role gets its accessible name; a
   * fragile selector — kept whole, or CSS leaning on a position or a text
   * filter — is swapped for a role, label or exact text that finds the same one
   * element (see {@link betterSelector}).
   *
   * The answer belongs to the page the user acted on: once the page has left
   * that path, a candidate found there names another page's element, so the
   * recorded selector is kept. Only the last answer is remembered: a
   * single-page wizard keeps its path from one step to the next, so the same
   * fragile selector coming back after another action may name another
   * element, and is asked again.
   */
  private async improvedSelector(page: Page, selector: string, isClick: boolean, actedPath: string | null): Promise<string> {
    if (this.leftPath(page, actedPath)) return selector
    const key = selectorImprovementKey(actedPath, selector, isClick)
    if (this.lastImproved?.key === key) return this.lastImproved.answer
    const answered = selector.startsWith("internal:role=")
      ? within(this.accessibleName(page, selector), IMPROVE_TIMEOUT_MS, "").then((name) => roleSelectorWithName(selector, name) ?? selector)
      : within(betterSelector(page, selector, isClick), IMPROVE_TIMEOUT_MS, selector)
    // The page may navigate while the answer is being found, and what it named
    // was on the page the user acted on.
    const improved = answered.then((chosen) => (this.leftPath(page, actedPath) ? selector : chosen)).catch(() => selector)
    this.lastImproved = { key, answer: improved }
    return improved
  }

  /** Whether the page has left the path it was on when the user acted, so an element found now is not the one the user used. */
  private leftPath(page: Page, actedPath: string | null): boolean {
    if (actedPath === null) return false
    return pathOf(page.url()) !== actedPath
  }

  /** The accessible name in the element's ARIA snapshot. */
  private async accessibleName(page: Page, selector: string): Promise<string> {
    const snapshot = await page.locator(selector).first().ariaSnapshot({ timeout: 1_000 })
    return ariaRoleAndName(snapshot)?.name ?? ""
  }

  private send(step: RecordedBrowserStep): void {
    if (this.sealed) {
      this.markLate()
      return
    }
    if (!this.sentStepIds.has(step.stepId)) {
      this.sentStepIds.add(step.stepId)
      this.flush()
      this.emitStep(step)
      return
    }
    this.pending.set(step.stepId, step)
    this.timer ??= setTimeout(() => {
      this.timer = null
      if (this.sealed) return
      this.flush()
    }, this.options.throttleMs ?? DEFAULT_THROTTLE_MS)
  }

  private flush(): void {
    if (this.sealed) {
      this.markLate()
      return
    }
    this.flushPending()
  }

  private flushPending(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const steps = [...this.pending.values()]
    this.pending.clear()
    for (const step of steps) this.emitStep(step)
  }
}
