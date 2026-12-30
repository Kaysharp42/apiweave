import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNeedsReviewReason } from "@shared/types/BrowserNeedsReviewReason"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserClickPositionSchema, BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { recordedFrame } from "./selector_parse"
import {
  containsSecret,
  containsSecretInAddress,
  showsMaskedPassword,
  showsSecret,
  holdsBraces,
  templateCheck,
  templateFill,
  templateUrl,
  type RecordedPassword,
  type RecordingValues,
} from "./recording_values"
import { fileBasename, type EventDisposition, type RawActionClass, type RawClickPoint, type RecorderAction } from "./recorder_adapter"
import { appName } from "@shared/utils/appName"

/** A click position as the browser step stores it. */
type ClickPosition = NonNullable<Extract<BrowserNodeData, { action: "click" }>["position"]>

/** The needs-review reason for a positioned click whose canvas measurement was refused. */
export const CLICK_POSITION_REASON: BrowserNeedsReviewReason = "click-unmeasured"

/** One recorder event, as the recording hands it over. */
export interface RecorderEvent {
  readonly kind: "added" | "updated"
  readonly action: RecorderAction
  /** False for a popup or a second tab: the runner drives one page only. */
  readonly onMainPage: boolean
  /** For a fill or a value check: whether the field is an `<input type="password">`. Asked of the page by the recording. */
  readonly isPassword?: boolean
  /** For a fill or a value check: true when the recording found a file field, even when the payload has no fake path. */
  readonly isFile?: boolean
  /** A separate, validated click measurement queued by the recording, or null when it was refused. */
  readonly position?: ClickPosition | null
  /** For a main-page press: whether the recording judged it a page-level key. */
  readonly pageLevel?: boolean
  /** For a main-page click: whether its target is an image map area, asked of the page by the recording. */
  readonly isImageMap?: boolean
  /** For a non-main page: which popup or new tab this event belongs to. */
  readonly popupId?: string
}

/** The recorder actions whose field the recording asks the page about: is it a password, or a file? */
export function readsField(action: RecorderAction): boolean {
  return action.name === "fill" || action.name === "assertValue"
}

/** Browsers' stand-in path for a chosen file (verified in Chromium and Firefox): a drive letter, then `\fakepath\`. */
const FAKE_FILE_PATH = /^[a-z]:\\fakepath\\/i

/** Whether an event reports a file choice, by flag or by that fake path. */
function uploadEvent(event: RecorderEvent): boolean {
  const { action } = event
  if (action.name === "setInputFiles") return true
  if (!readsField(action)) return false
  return event.isFile === true || FAKE_FILE_PATH.test(action.text ?? "") || FAKE_FILE_PATH.test(action.value ?? "")
}

/** A failed action carrying a chosen file's fake path keeps only its name and selector. */
function failedAction(action: RecorderAction): RecorderAction {
  if (!readsField(action)) return action
  const fake = [action.text, action.value].some((value) => value !== undefined && FAKE_FILE_PATH.test(value))
  if (!fake) return action
  return action.selector === undefined ? { name: action.name } : { name: action.name, selector: action.selector }
}

/** What one event changed: steps to insert or replace, in order, messages for the user, and what it came to. */
export interface ConverterOutput {
  readonly steps: readonly RecordedBrowserStep[]
  readonly warnings: readonly string[]
  readonly disposition: EventDisposition
}

/** Resolve a supplied raw click point against its optional validated measurement; null when it cannot be trusted. */
function resolveClickPosition(raw: RawClickPoint | null, measurement: unknown): ClickPosition | null {
  if (raw === null) return null
  const parsed = BrowserClickPositionSchema.safeParse(measurement)
  if (!parsed.success || parsed.data.x !== raw.x || parsed.data.y !== raw.y) return null
  return parsed.data
}

/** Playwright's modifier bitmask, the way its own code generator reads it: Control and Meta are both `ControlOrMeta`. */
function modifierKeys(mask: number | undefined): Array<"Alt" | "ControlOrMeta" | "Shift"> {
  const keys: Array<"Alt" | "ControlOrMeta" | "Shift"> = []
  if (mask === undefined) return keys
  if (mask & 1) keys.push("Alt")
  if (mask & 6) keys.push("ControlOrMeta")
  if (mask & 8) keys.push("Shift")
  return keys
}

/** The toolbar checks that have a browser step of their own. */
const SUPPORTED_CHECKS: ReadonlySet<string> = new Set(["assertVisible", "assertText", "assertValue"])
/** The recorder actions that act on an element. */
const ON_ELEMENT_ACTIONS: ReadonlySet<string> = new Set(["click", "fill", "check", "uncheck", "hover", "select"])

/**
 * Messages shown once per recording for what it cannot turn into a step. Made when one is said:
 * a host names the product after this module has loaded.
 */
const warningTexts = () => ({
  popup: "The page opened a popup or a new tab. Browser steps drive one page, so nothing done there was recorded.",
  check: "Checks of a checkbox's state and of an ARIA snapshot are not supported by browser steps yet, so this one was not recorded. Use a visibility, text or value check instead.",
  passwordCheck: "A check on a password field was not recorded: it would have stored the password.",
  dialog:
    "The page showed a dialog (alert, confirm or prompt). The recording clicked OK, and the step that opened it is set to do the same when it runs. To cancel instead, open that step and choose Click Cancel.",
  dialogElsewhere:
    "The page showed a dialog a while after the last step, or after a step that cannot answer one. When the workflow runs, that dialog is cancelled.",
  upload: "File uploads are not supported by browser steps yet, so this one was not recorded.",
  imageMap: "Clicks on an image map area are not supported by browser steps yet, so this click needs review.",
  processingError: "A recorded action could not be processed, so it was saved as a Needs review step. Re-record it or replace it before running.",
  unsupportedAction:
    `A recorded action has no matching step in ${appName()}, so it was saved as a Needs review step. Replace it with a step or delete it before running.`,
  secretUrl: "A page address contained a secret value, so it was not recorded.",
  secretStep: "A step was not recorded because it contained a secret value.",
  clickRefused: "The canvas click could not be measured. Re-record it before running this workflow.",
  deliveryUnproven:
    `The recording ended before ${appName()} could confirm every action was captured, so a Needs review step marks the end. Compare the steps with what you did, then delete it or re-record from it.`,
  inputBeforeRecorder: "You acted before the recorder was ready, so that action may be missing. A Needs review step marks where.",
  ambiguousTarget:
    `${appName()} could not tell an element apart from others on the page, so that action was saved as a Needs review step. Re-pick the element before running.`,
}) as const

type Warning = keyof ReturnType<typeof warningTexts>

type Converted =
  | { readonly kind: "config"; readonly config: BrowserNodeData }
  | { readonly kind: "withheld" }
  | { readonly kind: "skip"; readonly warning?: Warning }

/** What a config that has been checked comes to: it is sent, or there is a reason it is not. */
type CheckedResult = Exclude<Converted, { readonly kind: "withheld" }>

/** What one emitted event became: steps to send and the disposition to report. */
interface Emitted {
  readonly steps: readonly RecordedBrowserStep[]
  readonly disposition: EventDisposition
}

/** A classified raw recorder action with no matching step. */
type UnsupportedAction = Extract<RawActionClass, { readonly kind: "unsupported" }>

/**
 * Every string a config holds, walked as values: `JSON.stringify` escapes `"`
 * and `\`, so a secret holding either would not appear in the serialized form.
 */
function configStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    into.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value as unknown[]) configStrings(item, into)
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value as Record<string, unknown>)) configStrings(item, into)
  }
  return into
}

/**
 * Whether a selector Playwright wrote shows a secret or the start of one: the
 * whole selector as written and with its backslash escapes undone
 * (`pa\"ss\\word1` is `pa"ss\word1`) since a `{ kind: "selector" }` locator
 * keeps them, and each quoted name in it on its own. Only a quoted name is
 * shortened by Playwright to a unique prefix — which is why a shortened name
 * ends at its closing quote rather than at the end of the selector — so the
 * prefix rule applies to quoted names alone. Judging the whole selector by it
 * refused nameless ones such as `internal:role=link` whenever a secret begins
 * `link`; a whole secret in the selector is still caught.
 */
export function selectorShowsSecret(selector: string, values: RecordingValues): boolean {
  const unescape = (text: string): string => text.replace(/\\(.)/gs, "$1")
  const quoted = [...selector.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => unescape(match[1] ?? ""))
  return (
    containsSecretInAddress(selector, values) ||
    containsSecretInAddress(unescape(selector), values) ||
    quoted.some((name) => containsSecretInAddress(name, values) || showsSecret(name, values))
  )
}

/**
 * The locator keys that hold no page text: the `kind` discriminator, an ARIA
 * `role` name, the `exact` match switch and the `nth` index. The prefix rule
 * must not judge them: a secret that begins `role`, `text` or `link` is a
 * secret that begins most of a page, and refusing every locator of that kind
 * or role would make the page unpickable. A whole secret in them is still
 * caught, because {@link checked} walks the whole config with
 * {@link containsSecret}.
 */
const STRUCTURAL_LOCATOR_KEYS: ReadonlySet<string> = new Set(["kind", "role", "exact", "nth"])

/**
 * Every string a locator takes from the page — a name, a label, a placeholder,
 * a test id, a `hasText`, a CSS or raw selector value — and the same fields of
 * a nested `within` locator, which is the only object one holds. Only this text
 * can end in the start of a secret, since Playwright shortens an element's name
 * to a unique prefix.
 */
function locatorPageText(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    into.push(value)
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (!STRUCTURAL_LOCATOR_KEYS.has(key)) locatorPageText(child, into)
    }
  }
  return into
}

/** Whether a locator's page text shows a secret or the start of one. */
function locatorShowsSecret(locator: BrowserLocator, values: RecordingValues): boolean {
  return locatorPageText(locator).some((text) => showsSecret(text, values) || containsSecretInAddress(text, values))
}

/** Whether a stored text is one piece of a secret the page shows whole, such as a password with its digits coloured. */
function showsSecretInPieces(texts: readonly string[], around: readonly string[], values: RecordingValues): boolean {
  const secrets = [...Object.values(values.secrets), ...(values.recordedPasswords ?? []).map(({ value }) => value)].filter((secret) => containsSecret(secret, values))
  return secrets.some((secret) => {
    if (!around.some((text) => text.includes(secret))) return false
    // One or two characters in all, such as a page number, tell nothing about the secret.
    const pieces = texts.filter((text) => secret.includes(text))
    return pieces.join("").length > 2
  })
}

/** The password `action` is typing, if it is one: not remembered yet, but already not to be stored. */
function typedPassword(state: StepState): string | undefined {
  return state.isPassword && state.action.name === "fill" ? state.action.text : undefined
}

/** What an element the user picked becomes: its locator, or why it cannot have one. */
export type PickedLocator =
  | { readonly kind: "locator"; readonly locator: BrowserLocator }
  /** The element's text or attributes show a secret, or its start: storing the locator would store it. */
  | { readonly kind: "secret" }
  /** Nothing on the page tells the element apart from others like it. */
  | { readonly kind: "ambiguous" }

/** A recorded action's locator, or null when the page did not tell its element, or its iframe, apart from others. */
function identified(action: RecorderAction): BrowserLocator | null {
  if (action.target == null || action.selector === undefined) return null
  const frame = recordedFrame(action.selector)
  if (frame === null) return null
  return withoutBraces(frame === "" ? action.target : { ...action.target, frame }) ?? null
}

/** A step that failed, or whose own text holds braces. A fill's text goes through templateFill, which may write a placeholder itself. */
function notStorable({ action, failed }: StepState): boolean {
  if (failed === true) return true
  if (action.name === "fill") return false
  return [action.text, action.value, action.url, ...(action.options ?? [])].some((text) => text !== undefined && holdsBraces(text))
}

/** `locator`, unless one of its texts holds braces: a run would fill them. */
function withoutBraces(locator: BrowserLocator | undefined): BrowserLocator | undefined {
  return configStrings(locator).some(holdsBraces) ? undefined : locator
}

/** The locator for a selector from `page.pickLocator()` and its in-page target, checked like a recorded step's. */
export function locatorFromPick(selector: string, target: BrowserLocator | null, values: RecordingValues, around: readonly string[] = []): PickedLocator {
  const locator = identified({ name: "pick", selector, target })
  if (locator === null) return { kind: "ambiguous" }
  if (selectorShowsSecret(selector, values) || locatorShowsSecret(locator, values) || showsSecretInPieces(locatorPageText(locator), around, values)) return { kind: "secret" }
  return { kind: "locator", locator }
}

/** `dialog: "accept"` for a click or key press after which the recording answered a dialog with OK. */
function dialogField(state: StepState): { dialog?: "accept" } {
  return state.acceptsDialog === true ? { dialog: "accept" } : {}
}

/** One step the recording has produced. */
interface StepState {
  readonly stepId: string
  action: RecorderAction
  isPassword: boolean
  /** The click position resolved for this step, preserved across updates that lack a raw point; null when refused. */
  position?: ClickPosition | null
  /** For a click: whether the recording found an image map area as its target. */
  isImageMap?: boolean
  /** Whether the last config sent for this step was a needs-review gap that no later action may take over. */
  needsReview?: boolean
  /** The placeholder secret this step was given, kept so its updates keep the same name. */
  unsetSecret?: string
  /** The last update was held back because it ended in the start of a secret. */
  withheld: boolean
  /** For a press: whether it was judged a page-level key, kept across its updates. */
  pageLevel?: boolean
  /** The latest value this password fill step remembered, if any. */
  passwordEntry?: RecordedPassword
  /** The selector and text last recorded while this password field's selector stayed the same as its text changed. */
  stableSelector?: { readonly selector: string; readonly password: string }
  /** The page showed a dialog after this click or key press, and the recording clicked OK. */
  acceptsDialog?: true
  /** The action could not be processed: it converts to a processing-error gap. */
  failed?: boolean
  /** Where the user scrolled to before acting, 0 top to 1 bottom; kept across updates. */
  scrollTo?: number | undefined
  /** The config last sent, so an update that changes nothing sends nothing. */
  sent?: string
}

/** Record the click position an event carries, preserving a previous measured one when the update omits its raw point. */
function applyClickPosition(state: StepState, event: RecorderEvent): void {
  if (event.action.name !== "click") return
  if (event.action.position !== undefined) {
    state.position = resolveClickPosition(event.action.position, event.position)
    return
  }
  if (event.kind !== "added" || event.position === undefined) return
  if (event.position === null) {
    state.position = null
    return
  }
  const parsed = BrowserClickPositionSchema.safeParse(event.position)
  if (parsed.success) state.position = parsed.data
}

/** The recorded scroll place, rounded to two decimals, for a config that has a locator. */
function scrollToField(state: StepState): { readonly scrollTo?: number } {
  return state.scrollTo === undefined ? {} : { scrollTo: Math.round(state.scrollTo * 100) / 100 }
}

/** Build a click step's config from its measured point, modifiers and button. */
function clickConfig(state: StepState, locator: BrowserLocator): BrowserNodeData {
  const { action } = state
  const modifiers = modifierKeys(action.modifiers)
  const clickCount = action.clickCount ?? 1
  const button = action.button === "right" || action.button === "middle" ? action.button : undefined
  return {
    action: "click",
    locator,
    ...(state.position == null ? {} : { position: state.position }),
    ...(button === undefined ? {} : { button }),
    ...(clickCount > 1 ? { clickCount } : {}),
    ...(modifiers.length > 0 ? { modifiers } : {}),
    ...dialogField(state),
    ...scrollToField(state),
  }
}

/**
 * Turns Playwright recorder events into browser steps, one event at a time,
 * so the canvas can show each step as the user records it.
 *
 * Events arrive live, which shapes the rules from the Phase 0 recording:
 * - A fill arrives as one `added` and then one `updated` per keystroke; each
 *   update replaces the same step.
 * - Clicking into a field comes as a `click` just before its `fill`. The click
 *   has already been sent, so the fill takes over its step instead of dropping it.
 * - A `click` with `clickCount: 0` (after a key press) is noise and is dropped.
 * - `openPage` and `closePage` produce no step; a popup or second tab
 *   contributes one needs-review step at its first action.
 * - The toolbar's checks arrive as `assertVisible`, `assertText` and
 *   `assertValue`, and become `expect-*` steps.
 * - A `dialog` signal follows the action that opened the dialog, at once (see
 *   {@link signal}).
 *
 * Every value goes through {@link templateFill} or {@link templateUrl} before
 * it is returned, and a step whose config — or the selector it came from —
 * would still contain a secret is dropped: what this returns may be sent to
 * the renderer as it is.
 */
export class RecordingConverter {
  private readonly steps: StepState[] = []
  /** The step the last recorder action became, which an `updated` event replaces. Null when it became none. */
  private current: StepState | null = null
  private sawFirstPage: boolean
  private readonly warned = new Set<Warning>()
  private unsetCount = 0
  /**
   * An upload was skipped and its `updated` events may still be arriving.
   * If an update arrives without a path or flag, it still belongs to the
   * skipped upload, so updates are dropped until the next added action.
   */
  private skippingUpload = false
  /** Basenames of skipped uploads, kept in memory only so automatic outcome checks never record one. */
  private readonly uploadNames = new Set<string>()
  /** Popup pages that have already contributed their one needs-review step. */
  private readonly popupPages = new Set<string>()
  /** The recording already ended with its one delivery-unproven gap. */
  private deliveryUnprovenSent = false
  /** Values typed into password fields in this recording, kept in memory only under their step's placeholder secret. */
  private readonly recordedPasswords: RecordedPassword[] = []
  /** Password values typed in fields whose selector stayed the same while their text changed; that selector cannot hold them. */
  private readonly stableSelectors = new Map<string, Set<string>>()
  private readonly values: RecordingValues

  public constructor(
    values: RecordingValues,
    private readonly newStepId: () => string,
    /** Secret names the workflow already uses: a placeholder never takes one, set or not. */
    private readonly takenSecretNames: ReadonlySet<string> = new Set(),
    /**
     * The recording joins a page that is already open (re-recording after a
     * replay), so Playwright sends no `openPage` for it and the first one it
     * does send is a popup.
     */
    pageAlreadyOpen = false,
  ) {
    this.values = { ...values, recordedPasswords: this.recordedPasswords }
    this.sawFirstPage = pageAlreadyOpen
  }

  /** Apply one recorder event. */
  // fallow-ignore-next-line complexity -- one linear pass over a recorder event's facts, in the order they must land; CRAP is a coverage estimate.
  public apply(event: RecorderEvent): ConverterOutput {
    const warnings: string[] = []
    this.rememberUpload(event.action, event.isFile === true)
    if (!event.onMainPage) return this.applyPopup(event, warnings)
    if (event.kind === "added") this.skippingUpload = false
    if (uploadEvent(event)) {
      this.current = null
      this.skippingUpload = true
      this.warn("upload", warnings)
      if (event.kind === "updated") return { steps: [], warnings, disposition: "merged" }
      return {
        steps: [this.needsReviewStep("upload", event.action, event.action.selector)],
        warnings,
        disposition: "gap",
      }
    }
    if (this.skippingUpload && event.kind === "updated") return { steps: [], warnings, disposition: "merged" }
    const state = event.kind === "updated" && this.current !== null ? this.current : this.place(event.action, warnings)
    if (state === null) return { steps: [], warnings, disposition: "noise" }
    applyClickPosition(state, event)
    state.scrollTo = event.action.scrollTo ?? state.scrollTo
    state.isPassword ||= event.isPassword === true
    state.isImageMap ||= event.isImageMap === true
    if (event.action.name === "press" && event.pageLevel !== undefined) state.pageLevel = event.pageLevel
    this.noteSelectorStability(state, event.action)
    state.action = event.action
    const passwordFill = state.action.name === "fill" && state.isPassword
    if (passwordFill) this.forgetPassword(state)
    const emitted = this.emit(state, warnings)
    if (passwordFill) this.rememberPassword(state, state.action.text ?? "")
    return { steps: emitted.steps, warnings, disposition: emitted.disposition }
  }

  /** Note whether this password fill kept its selector while its text changed. */
  private noteSelectorStability(state: StepState, action: RecorderAction): void {
    if (state.action.name !== "fill" || action.name !== "fill" || state.action.text === action.text || !state.isPassword) return
    if (state.action.selector === action.selector) this.setStableSelector(state, action.selector, action.text ?? "")
    else this.setStableSelector(state, undefined, "")
  }

  /** Remember (or clear) the password value this step typed while its selector stayed the same as the text changed. */
  private setStableSelector(state: StepState, selector: string | undefined, password: string): void {
    if (state.stableSelector !== undefined) {
      const previous = this.stableSelectors.get(state.stableSelector.selector)
      previous?.delete(state.stableSelector.password)
      if (previous?.size === 0) this.stableSelectors.delete(state.stableSelector.selector)
      delete state.stableSelector
    }
    if (selector === undefined || password === "") return
    const values = this.stableSelectors.get(selector) ?? new Set<string>()
    values.add(password)
    this.stableSelectors.set(selector, values)
    state.stableSelector = { selector, password }
  }

  /** Drop this password fill step's earlier value before converting its latest text. */
  private forgetPassword(state: StepState): void {
    if (state.passwordEntry === undefined) return
    const index = this.recordedPasswords.indexOf(state.passwordEntry)
    if (index >= 0) this.recordedPasswords.splice(index, 1)
    delete state.passwordEntry
  }

  /**
   * Remember the latest value of a password fill step after converting it:
   * Playwright sends successive fills of one field as updates of the same
   * action, while a fill after another action is a new step, whose earlier
   * value stays remembered. A saved secret or a value already typed into
   * another password step reuses its name.
   */
  private rememberPassword(state: StepState, text: string): void {
    if (text === "" || Object.values(this.values.secrets).includes(text)) return
    const existing = this.recordedPasswords.find((entry) => entry.value === text)
    state.unsetSecret ??= existing?.name ?? this.nextUnsetSecret("UNSET_PASSWORD")
    const entry: RecordedPassword = { name: state.unsetSecret, value: text }
    state.passwordEntry = entry
    this.recordedPasswords.push(entry)
  }

  /** Drop a recorder action that records no step, and end the step an update would replace. */
  public noise(): ConverterOutput {
    this.current = null
    return { steps: [], warnings: [], disposition: "noise" }
  }

  /** A recorder action APIWeave has no step for: record its gap, with a safe locator when one can be read. */
  public unsupported(c: UnsupportedAction, popupId?: string): ConverterOutput {
    const warnings: string[] = []
    for (const name of c.files ?? []) if (name !== "") this.uploadNames.add(name)
    if (popupId !== undefined) return this.popupGap(c.action, popupId, warnings)
    this.current = null
    if (c.reason === "upload") {
      this.skippingUpload = true
      this.warn("upload", warnings)
      return {
        steps: [this.needsReviewStep("upload", c.action, c.action.selector)],
        warnings,
        disposition: "gap",
      }
    }
    if (c.reason === "unsupported-check") this.warn("check", warnings)
    else if (c.reason === "unsupported-action") this.warn("unsupportedAction", warnings)
    const config = this.gapConfig(c.reason, c.action, c.action.selector)
    const state: StepState = {
      stepId: this.newStepId(),
      action: c.action,
      isPassword: false,
      withheld: false,
      needsReview: true,
      sent: JSON.stringify(config),
    }
    this.current = state
    this.steps.push(state)
    return { steps: [{ stepId: state.stepId, config }], warnings, disposition: "gap" }
  }

  /** A failed state with the action whose typed data automatic checks must still avoid. */
  private failedState(action: RecorderAction | undefined): StepState {
    return {
      stepId: this.newStepId(),
      action: action ?? { name: "unknown" },
      isPassword: false,
      withheld: false,
      failed: true,
    }
  }

  /** Emit a failed state and return its output. */
  private emitFailure(state: StepState, warnings: string[]): ConverterOutput {
    const emitted = this.emit(state, warnings)
    return { steps: emitted.steps, warnings, disposition: emitted.disposition }
  }

  /**
   * Record an action that could not be processed as a processing-error gap.
   * An update replaces the step it belongs to under the same `stepId`; any
   * other event becomes a new gap that later updates merge into. The failed
   * state keeps its action so typed values stay out of automatic checks.
   */
  public processingError(kind: "added" | "updated", action?: RecorderAction): ConverterOutput {
    const warnings: string[] = []
    if (action !== undefined) this.rememberUpload(action, false)
    const failed = action === undefined ? undefined : failedAction(action)
    if (kind === "updated" && this.current !== null) {
      const state = this.current
      if (failed !== undefined) state.action = failed
      state.failed = true
      const emitted = this.emit(state, warnings)
      return { steps: emitted.steps, warnings, disposition: emitted.disposition }
    }
    const state = this.failedState(failed)
    this.current = state
    return this.emitFailure(state, warnings)
  }

  /**
   * A signal that could not be handled becomes a processing-error gap without
   * taking over the current action: a later update still belongs to that action.
   */
  public signalProcessingError(): ConverterOutput {
    const warnings: string[] = []
    return this.emitFailure(this.failedState(undefined), warnings)
  }

  /** One needs-review step per popup or new tab, emitted at that page's first action. */
  private popupGap(action: RecorderAction, popupId: string | undefined, warnings: string[]): ConverterOutput {
    this.current = null
    this.warn("popup", warnings)
    if (action.name === "closePage") return { steps: [], warnings, disposition: "noise" }
    const key = popupId ?? "popup"
    if (this.popupPages.has(key)) return { steps: [], warnings, disposition: "merged" }
    this.popupPages.add(key)
    return { steps: [this.needsReviewStep("popup", action, undefined)], warnings, disposition: "gap" }
  }

  /** One needs-review step per popup or new tab, emitted at that page's first action. */
  private applyPopup(event: RecorderEvent, warnings: string[]): ConverterOutput {
    return this.popupGap(event.action, event.popupId, warnings)
  }

  /**
   * Apply one recorder signal. Only `dialog` changes a step: Playwright sends
   * it right after the action that opened the dialog, which the recording
   * answered with OK, so that click or key press is set to do the same.
   *
   * A dialog that arrives later than that (`isRecent` false) was opened by a
   * timer or by the page itself, not by the step before it, so no step claims
   * it and the warning says the run will cancel it.
   */
  public signal(name: string, onMainPage: boolean, isRecent: boolean): ConverterOutput {
    const warnings: string[] = []
    if (name !== "dialog" || !onMainPage) return { steps: [], warnings, disposition: "noise" }
    const state = this.current
    const opener = state?.action.name
    if (
      !isRecent ||
      state === null ||
      state.sent === undefined ||
      state.needsReview === true ||
      (opener !== "click" && opener !== "press")
    ) {
      this.warn("dialogElsewhere", warnings)
      return { steps: [], warnings, disposition: "noise" }
    }
    this.warn("dialog", warnings)
    state.acceptsDialog = true
    const emitted = this.emit(state, warnings)
    return { steps: emitted.steps, warnings, disposition: emitted.disposition }
  }

  /**
   * End the recording: a step still held back because it ended in the start
   * of a secret becomes a placeholder secret, so the partial value is never
   * sent. Its locator was never checked while it was held back, so the step is
   * checked here too and dropped if the element's own text shows a secret.
   */
  // fallow-ignore-next-line complexity -- one branch per withheld state outcome: unreadable, ambiguous gap, or placeholder fill
  public finish(): ConverterOutput {
    const steps: RecordedBrowserStep[] = []
    const warnings: string[] = []
    for (const state of this.steps) {
      if (!state.withheld || state.action.selector === undefined) continue
      const locator = identified(state.action)
      if (locator === null) {
        state.withheld = false
        const converted = this.convertNeedsReview("ambiguous-target", state.action)
        if (converted.kind === "skip") {
          if (converted.warning !== undefined) this.warn(converted.warning, warnings)
          continue
        }
        state.needsReview = true
        state.sent = JSON.stringify(converted.config)
        this.warnForNeedsReview(converted.config, warnings)
        steps.push({ stepId: state.stepId, config: converted.config })
        continue
      }
      state.withheld = false
      const unsetSecret = state.unsetSecret ?? this.nextUnsetSecret("UNSET_SECRET")
      const converted = this.checked(
        { action: "fill", locator, value: `{{secrets.${unsetSecret}}}`, ...scrollToField(state) },
        state.action,
      )
      if (converted.kind === "skip") {
        if (converted.warning !== undefined) this.warn(converted.warning, warnings)
        continue
      }
      state.unsetSecret = unsetSecret
      state.sent = JSON.stringify(converted.config)
      steps.push({ stepId: state.stepId, config: converted.config })
    }
    const disposition =
      steps.length === 0 ? "noise" : steps.some((step) => step.config.action === "needs-review") ? "gap" : "step"
    return { steps, warnings, disposition }
  }

  /**
   * Mark an end whose delivery could not be proven, once: a locator-less
   * needs-review step at the end plus its warning. Later calls do nothing.
   */
  public deliveryUnproven(): ConverterOutput {
    if (this.deliveryUnprovenSent) return { steps: [], warnings: [], disposition: "noise" }
    this.deliveryUnprovenSent = true
    const warnings: string[] = []
    this.warn("deliveryUnproven", warnings)
    this.current = null
    return {
      steps: [this.needsReviewStep("delivery-unproven", { name: "unknown" }, undefined)],
      warnings,
      disposition: "gap",
    }
  }

  /** Mark where input happened before the recorder was listening. */
  public inputBeforeRecorder(): ConverterOutput {
    const warnings: string[] = []
    this.warn("inputBeforeRecorder", warnings)
    this.current = null
    return {
      steps: [this.needsReviewStep("input-before-recorder", { name: "unknown" }, undefined)],
      warnings,
      disposition: "gap",
    }
  }

  /**
   * A check the recording made itself, after the click or key press it proves
   * (see `outcomeCheck`): a new step right after it, checked like any other and
   * dropped without a word when it would show a secret, since the user never
   * asked for it. The step it follows stays the one an update or a dialog
   * applies to, and a fill that comes next no longer takes over that click.
   */
  public addCheck(config: BrowserNodeData): ConverterOutput {
    const action: RecorderAction = { name: config.action }
    const converted = this.checked(config, action, undefined, "drop")
    if (converted.kind === "skip") {
      return { steps: [], warnings: [], disposition: converted.warning === undefined ? "noise" : "secret" }
    }
    const state: StepState = { stepId: this.newStepId(), action, isPassword: false, withheld: false, sent: JSON.stringify(converted.config) }
    this.steps.push(state)
    return { steps: [{ stepId: state.stepId, config: converted.config }], warnings: [], disposition: "step" }
  }

  /** The values every check compares against, including passwords typed in this recording. Never sent. */
  public checkValues(): RecordingValues {
    return this.values
  }

  /** Every value typed into a field or chosen in a select so far, passwords included: test data a recorded check must not hold. */
  public typedValues(): string[] {
    return [
      ...this.recordedPasswords.map(({ value }) => value),
      ...this.steps.flatMap(({ action }) => {
        if (action.name === "fill") return action.text === undefined ? [] : [action.text]
        return action.name === "select" ? [...(action.options ?? [])] : []
      }),
    ]
  }

  /** What an automatic outcome check must not record: typed values plus the basenames of skipped uploads. */
  public avoidedTexts(): string[] {
    return [...this.typedValues(), ...this.uploadNames]
  }

  /** Keep the basenames of file choices in `action` in memory, never the path or a step. */
  private rememberUpload(action: RecorderAction, isFile: boolean): void {
    if (!readsField(action)) return
    for (const value of [action.text, action.value]) {
      if (value === undefined || (!isFile && !FAKE_FILE_PATH.test(value))) continue
      const name = fileBasename(value)
      if (name !== "") this.uploadNames.add(name)
    }
  }

  /** The step a newly added action becomes, or null when it becomes none. */
  private place(action: RecorderAction, warnings: string[]): StepState | null {
    this.current = null
    if (action.name === "openPage") {
      if (this.sawFirstPage) this.warn("popup", warnings)
      this.sawFirstPage = true
      return null
    }
    if (action.name === "closePage" || (action.name === "click" && action.clickCount === 0)) return null
    const last = this.steps.at(-1)
    if ((action.name === "fill" && action.field !== undefined && last?.action.name === "fill" && last.action.field === action.field) || (action.completesClick === true && last?.action.name === "click")) {
      this.current = last!
      return last!
    }
    if (
      action.name === "fill" &&
      last !== undefined &&
      last.action.name === "click" &&
      last.action.selector === action.selector &&
      last.needsReview !== true
    ) {
      this.current = last
      return last
    }
    const state: StepState = { stepId: this.newStepId(), action, isPassword: false, withheld: false }
    this.current = state
    return state
  }

  /** Convert `state` and return it as a step, unless it is unchanged, held back or skipped. */
  private emit(state: StepState, warnings: string[]): Emitted {
    const converted = this.convert(state)
    if (converted.kind === "skip") {
      if (converted.warning !== undefined) this.warn(converted.warning, warnings)
      // A step already on the canvas stays as it was; a new one never appears.
      if (this.current === state && state.sent === undefined) this.current = null
      return { steps: [], disposition: "secret" }
    }
    if (!this.steps.includes(state)) this.steps.push(state)
    if (converted.kind === "withheld") {
      state.withheld = true
      return { steps: [], disposition: "withheld" }
    }
    state.withheld = false
    state.needsReview = converted.config.action === "needs-review"
    this.warnForNeedsReview(converted.config, warnings)
    const serialized = JSON.stringify(converted.config)
    if (serialized === state.sent) return { steps: [], disposition: "merged" }
    state.sent = serialized
    return {
      steps: [{ stepId: state.stepId, config: converted.config }],
      disposition: converted.config.action === "needs-review" ? "gap" : "step",
    }
  }

  /** Warn once per recording for the needs-review reasons that explain themselves. */
  private warnForNeedsReview(config: BrowserNodeData, warnings: string[]): void {
    if (config.action !== "needs-review") return
    if (config.reason === CLICK_POSITION_REASON) this.warn("clickRefused", warnings)
    else if (config.reason === "image-map") this.warn("imageMap", warnings)
    else if (config.reason === "unsupported-check") this.warn("check", warnings)
    else if (config.reason === "unsupported-action") this.warn("unsupportedAction", warnings)
    else if (config.reason === "processing-error") this.warn("processingError", warnings)
    else if (config.reason === "ambiguous-target") this.warn("ambiguousTarget", warnings)
  }

  private convert(state: StepState): Converted {
    const { action } = state
    if (notStorable(state)) return this.convertNeedsReview("processing-error", action)
    const special = this.convertSpecialAction(state)
    if (special !== null) return special
    if (!ON_ELEMENT_ACTIONS.has(action.name) && !action.name.startsWith("assert")) {
      return this.convertNeedsReview("unsupported-action", action)
    }
    if (action.selector === undefined) return this.convertNeedsReview("processing-error", action)
    const locator = identified(action)
    if (locator === null) {
      // A fill whose typed value ends in the start of a secret stays held back
      // until the value settles or the recording ends, even without a target.
      if (action.name === "fill") {
        const templated = templateFill(action.text ?? "", this.values, state.isPassword)
        if (templated.kind === "withheld") return templated
      }
      return this.convertNeedsReview("ambiguous-target", action, typedPassword(state))
    }
    return action.name.startsWith("assert") ? this.convertCheck(state, locator) : this.convertOnElement(state, locator)
  }

  /** Actions with their own conversion, or a needs-review gap, before element lookup. */
  private convertSpecialAction(state: StepState): Converted | null {
    const { action } = state
    if (action.name === "navigate") return this.convertNavigate(action)
    if (action.name === "press") return this.convertPress(state)
    if (action.name === "click" && state.isImageMap === true) return this.convertNeedsReview("image-map", action)
    if (action.name === "click" && state.position === null) return this.convertNeedsReview(CLICK_POSITION_REASON, action)
    if (action.name.startsWith("assert") && !SUPPORTED_CHECKS.has(action.name)) {
      return this.convertNeedsReview("unsupported-check", action)
    }
    return null
  }

  /** A needs-review config carrying only its reason and, when it can be read safely, an element locator. */
  private needsReviewConfig(
    reason: BrowserNeedsReviewReason,
    action: RecorderAction,
    selector: string | undefined,
  ): BrowserNodeData {
    const locator = selector === undefined || action.name === "press" ? undefined : (identified(action) ?? withoutBraces(action.hint))
    return {
      action: "needs-review",
      reason,
      ...(locator === undefined ? {} : { locator }),
    }
  }

  /** A checked needs-review config; an invalid one still leaves a locator-less gap. */
  private gapConfig(
    reason: BrowserNeedsReviewReason,
    action: RecorderAction,
    selector: string | undefined,
    currentPassword?: string,
  ): BrowserNodeData {
    const converted = this.checked(this.needsReviewConfig(reason, action, selector), { name: action.name, ...(action.around === undefined ? {} : { around: action.around }) }, currentPassword)
    if (converted.kind !== "config") return this.needsReviewConfig(reason, action, undefined)
    const description = "locator" in converted.config && reason === "ambiguous-target" ? this.placeDescription(action, currentPassword) : undefined
    return description === undefined ? converted.config : { ...converted.config, description }
  }

  /** Which of the look-alike elements was used, in words, for whoever repairs the step. The text beside it is checked like a locator's. */
  private placeDescription(action: RecorderAction, currentPassword: string | undefined): string | undefined {
    if (action.place === undefined) return undefined
    const { index, count, near } = action.place
    const which = `Recorded on match ${index} of ${count} for this element on the page`
    if (near === undefined) return `${which}.`
    const check = this.checked({ action: "expect-visible", locator: { kind: "text", value: near } }, { name: action.name, ...(action.around === undefined ? {} : { around: action.around }) }, currentPassword)
    return check.kind === "config" ? `${which}, near "${near}".` : `${which}.`
  }

  private convertNeedsReview(reason: BrowserNeedsReviewReason, action: RecorderAction, currentPassword?: string): CheckedResult {
    return { kind: "config", config: this.gapConfig(reason, action, action.selector, currentPassword) }
  }

  /** A needs-review step that is not part of the step list's update tracking, such as an upload or popup. */
  private needsReviewStep(
    reason: BrowserNeedsReviewReason,
    action: RecorderAction,
    selector: string | undefined,
  ): RecordedBrowserStep {
    return { stepId: this.newStepId(), config: this.gapConfig(reason, action, selector) }
  }

  private convertNavigate(action: RecorderAction): Converted {
    if (action.url === undefined) return this.convertNeedsReview("processing-error", action)
    const url = templateUrl(action.url, this.values)
    return url === null ? { kind: "skip", warning: "secretUrl" } : this.checked({ action: "navigate", url }, action)
  }

  private convertPress(state: StepState): Converted {
    const { action } = state
    if (action.key === undefined) return this.convertNeedsReview("processing-error", action)
    const key = [...modifierKeys(action.modifiers), action.key].join("+")
    if (state.pageLevel === true) {
      // The locator is dropped deliberately: the selector held page text and
      // is not part of the step, so it is not judged as text that might show
      // a secret either.
      return this.checked({ action: "press", key, ...dialogField(state) }, { name: action.name })
    }
    if (action.selector === undefined) {
      return this.checked({ action: "press", key, ...dialogField(state) }, action)
    }
    const locator = identified(action)
    if (locator === null) return this.convertNeedsReview("ambiguous-target", action)
    const config: BrowserNodeData = { action: "press", key, locator, ...scrollToField(state), ...dialogField(state) }
    return this.checked(config, action)
  }

  /**
   * A check made with the recorder toolbar's assert buttons. The expected text
   * goes through {@link templateCheck}: a check cannot hold `{{secrets.*}}`,
   * so one that would show a secret, or the value of a password field, is not
   * recorded.
   */
  private convertCheck(state: StepState, locator: BrowserLocator): CheckedResult {
    const { action } = state
    switch (action.name) {
      case "assertVisible":
        return this.checked({ action: "expect-visible", locator }, action)
      case "assertText": {
        const text = templateCheck(action.text ?? "", this.values)
        if (text === null) return { kind: "skip", warning: "secretStep" }
        return this.checked({ action: "expect-text", locator, text, match: action.substring === false ? "equals" : "contains" }, action)
      }
      case "assertValue": {
        if (state.isPassword) return { kind: "skip", warning: "passwordCheck" }
        const value = templateCheck(action.value ?? "", this.values)
        if (value === null) return { kind: "skip", warning: "secretStep" }
        return this.checked({ action: "expect-value", locator, value }, action)
      }
      default:
        // Unsupported checks are caught before this point; keep the fallback for any new assert action.
        return this.convertNeedsReview("unsupported-check", action)
    }
  }

  private convertOnElement(state: StepState, locator: BrowserLocator): Converted {
    const { action } = state
    switch (action.name) {
      case "click":
        return this.checked(clickConfig(state, locator), action)
      case "fill":
        return this.convertFill(state, locator)
      case "check":
      case "uncheck":
      case "hover":
        return this.checked({ action: action.name, locator, ...scrollToField(state) }, action)
      case "select":
        return action.options === undefined || action.options.length === 0
          ? this.convertNeedsReview("unsupported-action", action)
          : this.checked({ action: "select", locator, values: [...action.options], ...scrollToField(state) }, action)
      default:
        return this.convertNeedsReview("unsupported-action", action)
    }
  }

  private convertFill(state: StepState, locator: BrowserLocator): Converted {
    const templated = templateFill(state.action.text ?? "", this.values, state.isPassword)
    if (templated.kind === "withheld") return templated
    if (templated.kind === "braces") return this.convertNeedsReview("processing-error", state.action, typedPassword(state))
    if (templated.kind === "unset") state.unsetSecret ??= this.nextUnsetSecret("UNSET_PASSWORD")
    const value = templated.kind === "unset" ? `{{secrets.${state.unsetSecret}}}` : templated.value
    return this.checked({ action: "fill", locator, value, ...scrollToField(state) }, state.action, typedPassword(state))
  }

  /**
   * The config, if it is valid and carries no secret anywhere: a whole secret
   * anywhere in it refuses the step, a locator's page text also refuses it when
   * it ends in the start of one, and the selector it came from is checked both
   * as written and with its escapes undone, since a `{ kind: "selector" }`
   * locator keeps them. A selector that stayed the same while a password field
   * changed its text cannot hold that text, so that field's typed password is
   * left out for steps using that selector, and for locator text the selector
   * itself holds. The rest of a locator is read from the page on its own, so it may
   * not show any typed password: whole, as an address writes it, half masked,
   * or as one piece of it (the page can split a text, and can lag a key behind
   * what was typed). Saved secrets are always checked.
   */
  private checked(
    config: BrowserNodeData,
    action: RecorderAction,
    currentPassword?: string,
    invalid: "gap" | "drop" = "gap",
  ): CheckedResult {
    const exempt = action.selector === undefined ? undefined : this.stableSelectors.get(action.selector)
    const current: RecordedPassword[] = currentPassword === undefined || currentPassword === "" ? [] : [{ name: "", value: currentPassword }]
    const typed = [...this.recordedPasswords, ...current]
    const { env, secrets } = this.values
    const all: RecordingValues = { env, secrets, recordedPasswords: typed }
    const values: RecordingValues = { env, secrets, recordedPasswords: typed.filter(({ value }) => exempt?.has(value) !== true) }
    const locatorText = "locator" in config && config.locator !== undefined ? locatorPageText(config.locator) : []
    const leaks =
      configStrings(config).some((text) => containsSecret(text, values)) ||
      locatorText.some((text) => showsSecret(text, values) || (action.selector?.includes(text) !== true && containsSecretInAddress(text, all))) ||
      showsSecretInPieces(locatorText, action.around ?? [], all) ||
      locatorText.some((text) => showsMaskedPassword(text, all)) ||
      (action.selector !== undefined && selectorShowsSecret(action.selector, values))
    if (leaks) return { kind: "skip", warning: "secretStep" }
    if (BrowserNodeDataSchema.safeParse(config).success) return { kind: "config", config }
    return invalid === "drop"
      ? { kind: "skip" }
      : { kind: "config", config: this.needsReviewConfig("processing-error", action, action.selector) }
  }

  /**
   * A placeholder secret name that no secret in scope and no step of the
   * workflow already uses, so it can never resolve to another value.
   */
  private nextUnsetSecret(prefix: string): string {
    let name: string
    do {
      this.unsetCount++
      name = `${prefix}_${this.unsetCount}`
    } while (
      Object.hasOwn(this.values.secrets, name) ||
      this.takenSecretNames.has(name) ||
      this.recordedPasswords.some((password) => password.name === name)
    )
    return name
  }

  private warn(kind: Warning, warnings: string[]): void {
    if (this.warned.has(kind)) return
    this.warned.add(kind)
    warnings.push(warningTexts()[kind])
  }
}
