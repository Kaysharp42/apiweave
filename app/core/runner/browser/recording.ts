import { randomUUID } from "node:crypto"
import type { Browser, BrowserContext, Page } from "playwright-core"
import { within } from "./capture"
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
import { installPasswordObserver, isSensitiveField, isKnownPassword, type SensitiveFieldFlags } from "./password_observer"
import { roleSelectorWithName } from "./selector_parse"
import type { RecordingValues } from "./recording_values"
import {
  BrowserSessionError,
  contextOptions,
  launchBrowser,
  proxyFailureExplanation,
  type BrowserLaunchSettings,
} from "./session"
import { settle } from "./settle"
import { disarmDialog } from "./step"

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
  /** The fewest milliseconds between two sends of the same step while the user types. */
  readonly throttleMs?: number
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
}

/** How long opening the start page may take. */
const START_TIMEOUT_MS = 30_000
const DEFAULT_THROTTLE_MS = 150
/** Just past Playwright's `kActionBufferTimeout` (500 ms in its `RecorderSignalProcessor`). */
const RECORDER_BUFFER_MS = 600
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
  private mainPage: Page | null = null
  private accepting = true
  private stopping: Promise<void> | null = null
  /** When the last recorder action arrived, to tell a dialog it opened from one the page raised later. */
  private lastActionAt: number | null = null
  /** Selectors that matched a password field at any time in this recording. */
  private readonly passwordSelectors = new Set<string>()
  /** The field being typed into, and whether it is a password field. */
  private typing: { readonly selector: string; readonly field: Promise<SensitiveFieldFlags> } | null = null
  /** The last selector made sturdier, by {@link selectorImprovementKey}, and its answer: only the run of events that repeat it reuses it. */
  private lastImproved: { readonly key: string; readonly answer: Promise<string> } | null = null
  private readonly sentStepIds = new Set<string>()
  private readonly pending = new Map<string, RecordedBrowserStep>()
  private readonly canvasObserverKey = randomUUID()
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
  }

  /** Launch the browser, start recording and open the start page. Throws, with nothing left open, when any of it fails. */
  public static async start(options: NewRecordingOptions): Promise<BrowserRecording> {
    const launched = await launchBrowser(options.launch)
    const browser = launched.browser
    let recording: BrowserRecording | null = null
    try {
      const context = await browser.newContext(contextOptions(options.launch))
      recording = new BrowserRecording(browser, context, options, false)
      await installPageKeyObserver(context)
      await installPasswordObserver(context)
      await installCanvasObserver(context, recording.canvasObserverKey)
      await recording.listen()
      const page = await context.newPage()
      recording.watch(page)
      try {
        await page.goto(options.startUrl, { waitUntil: "load", timeout: START_TIMEOUT_MS })
      } catch (error) {
        const explanation = proxyFailureExplanation(error, (options.launch.clientCertificates?.length ?? 0) > 0, launched.proxyRefused(), launched.proxyUnreachable())
        if (explanation !== undefined) throw new BrowserSessionError(explanation)
        const reason = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
        throw new BrowserSessionError(`the start page could not be opened: ${reason.slice(0, 200)}`)
      }
      return recording
    } catch (error) {
      // The recorder may already have sent a step, and closing the browser fires
      // `disconnected`, which would end the recording: silence it first, or a
      // start that failed would still put steps on the canvas and report an end.
      recording?.abandon()
      await browser.close().catch(() => undefined)
      throw error
    }
  }

  /**
   * Record on a page a run left open (re-recording from a step), and own its
   * browser from now on: stopping closes it. The page is not reloaded, so the
   * first step recorded is the user's first action. Throws, with the browser
   * closed, when recording cannot start.
   */
  public static async attach(page: Page, options: RecordingOptions): Promise<BrowserRecording> {
    const context = page.context()
    const browser = context.browser()
    if (browser === null) throw new BrowserSessionError("the replayed page has no browser to record in")
    // The last replayed step may have armed an answer for a dialog it never
    // opened; left armed, it would answer the first dialog of the recording.
    disarmDialog(page)
    const recording = new BrowserRecording(browser, context, options, true)
    try {
      await installPageKeyObserver(context, page)
      await installPasswordObserver(context, page)
      await installCanvasObserver(context, recording.canvasObserverKey, page)
      recording.watch(page)
      await recording.listen()
      await page.bringToFront()
      return recording
    } catch (error) {
      recording.abandon()
      await browser.close().catch(() => undefined)
      throw error
    }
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

  /** The page the run will drive: closing it, or the browser, ends the recording. */
  private watch(page: Page): void {
    this.mainPage ??= page
    this.paths.push({ at: Date.now(), path: pathOf(page.url()) })
    // Same-document navigations (a single-page app's pushState) count too.
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return
      this.paths.push({ at: Date.now(), path: pathOf(frame.url()) })
      if (this.paths.length > PATHS_KEPT) this.paths.shift()
    })
    page.on("close", () => void this.stop())
    this.browser.on("disconnected", () => void this.stop())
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
    this.stopping ??= this.finish()
    return this.stopping
  }

  /**
   * Discard a recording whose start is failing. Its owner was told the start
   * failed, so nothing it has sent or still sends — a step, a warning, or the
   * end that closing the browser would report — may reach the listener.
   */
  private abandon(): void {
    this.accepting = false
    this.listener = SILENT_LISTENER
  }

  private async finish(): Promise<void> {
    // Playwright holds a left click (and a navigate) back for 500 ms to attach
    // the navigation it causes, and stopping drops what it still holds: the
    // click the user made just before pressing Stop would be lost.
    if (this.browser.isConnected() && this.mainPage !== null && !this.mainPage.isClosed()) {
      await new Promise<void>((resolve) => setTimeout(resolve, RECORDER_BUFFER_MS))
    }
    this.accepting = false
    await this.queue
    const { steps, warnings } = this.converter.finish()
    for (const warning of warnings) this.listener.warning(warning)
    for (const step of steps) this.send(step)
    this.flush()
    await within((this.context as unknown as RecordingContext)._stopRecording(), 2_000, undefined)
    await this.browser.close().catch(() => undefined)
    this.listener.ended()
  }

  private receive(kind: "added" | "updated", page: Page, raw: unknown): void {
    if (!this.accepting) return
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
      const popupId = onMainPage ? undefined : this.popupIdFor(page)
      this.enqueue(
        () => this.report(this.converter.unsupported(classified, popupId)),
        kind,
        classified.action,
        Promise.resolve(true),
      )
      return
    }
    this.receiveAction(kind, page, raw, classified.action, classified.ref, onMainPage)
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
    // The path the page was on when the user acted, read before the selector is
    // improved: a navigation the action itself caused has moved the page by now.
    const actedPath = this.pathAsActed()
    // A positioned click keeps the recorder's raw selector and has its target
    // measured now, while the action is still the one the user made.
    const position = this.clickPosition(page, action, onMainPage, ref)
    const improved = this.improvedSelectorAtReceipt(page, action, onMainPage, actedPath, position !== undefined)
    const before = this.pageBeforeAction(kind, action, onMainPage, actedPath, raw)
    const unhandled = this.outcomeTracker(page, action, onMainPage)
    return { field, imageMap, pageLevel, position, improved, before, unhandled, popupId: onMainPage ? undefined : this.popupIdFor(page) }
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
    if (pending !== null) this.waitingOutcomes.add(pending)
    this.queue = this.queue
      .then(() => {
        if (pending !== null) this.waitingOutcomes.delete(pending)
        return job()
      })
      .catch(() => {
        this.reportProcessingError(kind, action)
      })
  }

  /** Queue a signal job; its failure becomes a gap that leaves the current step alone. */
  private enqueueSignal(job: () => void | Promise<void>): void {
    this.queue = this.queue
      .then(job)
      .catch(() => {
        this.reportFailure(() => this.converter.signalProcessingError())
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
    const actedBy = Date.now() - RECORDER_BUFFER_MS
    return [...this.paths].reverse().find((entry) => entry.at <= actedBy)?.path ?? null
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
    if (!this.accepting) return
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
    // A click into a text field only puts the cursor where the user types
    // next, and a click inside an iframe was made in another document: neither
    // earns a check of what it did. An automatic check is best effort: its
    // failure drops only the check, never the step just reported.
    await this.checkOutcomeAfterAction(page, kind, action, receipt.before, receipt.unhandled, output.steps.length)
  }

  /** Run the automatic check for an action that changed the page; a failure drops only the check. */
  private async checkOutcomeAfterAction(
    page: Page,
    kind: "added" | "updated",
    action: RecorderAction,
    before: PageState | null,
    unhandled: Promise<boolean> | null,
    steps: number,
  ): Promise<void> {
    if (before === null || steps === 0) return
    try {
      const earnsOutcome = unhandled !== null && changesPage(kind, action) && (await unhandled)
      if (earnsOutcome) await this.checkOutcome(page, before)
    } catch {
      // The step stays; only its automatic outcome check is dropped.
    }
  }

  /**
   * Add the check that proves what the click or key press just recorded did:
   * wait for the page to settle, then compare it with the page as the user acted.
   */
  private async checkOutcome(page: Page, before: PageState): Promise<void> {
    await settle(page, OUTCOME_SETTLE_MS, OUTCOME_SETTLE_INTERVAL_MS)
    const after = await this.observe(page)
    // Playwright reports a left click up to half a second after it happened,
    // so a click it reports in that time may have changed the page before
    // this read. Once the recording is stopping, nothing more arrives.
    if (this.accepting) await new Promise<void>((resolve) => setTimeout(resolve, RECORDER_BUFFER_MS))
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
    return landmarks === null ? null : { path: pathOf(page.url()), landmarks }
  }

  private report(output: ConverterOutput): void {
    for (const warning of output.warnings) this.listener.warning(warning)
    for (const step of output.steps) this.send(step)
  }

  /**
   * Asked at the first key of a run of typing: at the last one the page may
   * have removed the field. A selector that was a password field stays one,
   * because a Show button can swap in another input.
   */
  private isPasswordField(
    kind: "added" | "updated",
    page: Page,
    selector: string,
    ref: string | undefined,
  ): Promise<SensitiveFieldFlags> {
    const started = kind === "updated" && this.typing?.selector === selector ? this.typing.field : null
    const answer = started === null ? isSensitiveField(page, selector, ref) : this.stillTyping(page, selector, started)
    const field = answer.then((flags) => {
      if (flags.isPassword) this.passwordSelectors.add(selector)
      return this.passwordSelectors.has(selector) ? { ...flags, isPassword: true } : flags
    })
    this.typing = { selector, field }
    return field
  }

  /** The run's earlier answer, unless the field has since become a password; a field that is gone changes nothing. */
  private async stillTyping(page: Page, selector: string, started: Promise<SensitiveFieldFlags>): Promise<SensitiveFieldFlags> {
    const [flags, masked] = await Promise.all([started, isKnownPassword(page, selector)])
    return masked ? { ...flags, isPassword: true } : flags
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
  private improvedSelector(page: Page, selector: string, isClick: boolean, actedPath: string | null): Promise<string> {
    if (this.leftPath(page, actedPath)) return Promise.resolve(selector)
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
    return actedPath !== null && pathOf(page.url()) !== actedPath
  }

  /** The accessible name in the element's ARIA snapshot. */
  private async accessibleName(page: Page, selector: string): Promise<string> {
    const snapshot = await page.locator(selector).first().ariaSnapshot({ timeout: 1_000 })
    return ariaRoleAndName(snapshot)?.name ?? ""
  }

  private send(step: RecordedBrowserStep): void {
    if (!this.sentStepIds.has(step.stepId)) {
      this.sentStepIds.add(step.stepId)
      this.flush()
      this.listener.step(step)
      return
    }
    this.pending.set(step.stepId, step)
    this.timer ??= setTimeout(() => this.flush(), this.options.throttleMs ?? DEFAULT_THROTTLE_MS)
  }

  private flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const steps = [...this.pending.values()]
    this.pending.clear()
    for (const step of steps) this.listener.step(step)
  }
}
