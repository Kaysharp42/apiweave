import type { Dialog, ElementHandle, Locator, Page } from "playwright-core"
import { describeLocator } from "@shared/browser/describe_locator"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { BrowserStepResult } from "@shared/types/BrowserStepResult"
import { SECRET_PLACEHOLDER, redactUrlForRunHistory } from "../../services/secret_utils"
import { pageAddress, readTitle, rememberSecretField, within } from "./capture"
import { measureCanvas } from "./canvas_position"
import { inOpenedPage, isErrorPageRefusal, isErrorPageUrl, registerErrorPageCheck, unlessErrorPage, withoutErrorPageCheck } from "./error_page"
import { buildLocator } from "./locator"
import { runAndWait } from "./page_requests"
import { PageCrashedError, WindowStillOpenError, type PageTracker } from "./page_tracker"
import { pollUntil } from "./poll"
import { ScrollChangedError, locatorCounts, scrollFirst } from "./scroll_first"
import { BROWSER_STEP_PREFIX } from "./session"

export const DEFAULT_STEP_TIMEOUT_MS = 10_000
export const DEFAULT_NAVIGATE_TIMEOUT_MS = 30_000
/** Playwright's own failure text kept on the result. */
const DETAIL_MAX_CHARS = 2_000
/** The longest a single read inside a polling `expect-*` waits before the next try. */
const POLL_READ_MAX_MS = 1_000

/** How long a step waits after its action ends for requests begun during or after it, at most its own timeout. */
export const OWN_REQUESTS_MS = 5_000
/** The evidence note a step carries when its action's requests were still open when the wait ended. */
export const STILL_WAITING_NOTE = "The page was still waiting for the server when this step ended."
/** The actions whose own requests a step waits for after they finish. */
const WAITED_ACTIONS: ReadonlySet<BrowserNodeData["action"]> = new Set([
  "click",
  "press",
  "select",
  "check",
  "uncheck",
  "fill",
])

/** How long closing a tab or window may take before the step gives up on it. */
const CLOSE_WINDOWS_MS = 3_000

const OPENED_FAILURES = {
  opened: "the step opened a new tab or window, which browser steps do not support yet",
  stillOpen: "the step opened a new tab or window that could not be closed",
} as const
const OPENED_BEFORE_FAILURES = {
  opened: "a new tab or window opened after the previous step, which browser steps do not support yet; this step did not run",
  stillOpen: "a tab or window that opened before this step could not be closed; this step did not run",
} as const

/** What a step needs from the run it belongs to. */
export interface BrowserStepContext {
  /** Fill placeholders. `allowSecrets` is true only for a fill's value. */
  resolve(text: string, allowSecrets: boolean): string
  /** Throws unless the run may send data to `host` (with port), over an encrypted connection or not. */
  assertHostAllowed(host: string, encrypted: boolean): void
  /** Adds a value the page was given (a password typed into a password field) to what the run's masker scrubs. */
  maskValue(value: string): void
  /** Masks text with every value the run knows so far, before it is capped for storage. */
  mask(text: string): string
  /** The run's sandboxed regular expressions, as the `matches` assertion operator uses them. */
  regexTest(pattern: string, text: string): Promise<boolean>
  setVariable(name: string, value: string): void
}

export interface BrowserStepOutcome {
  readonly passed: boolean
  /** Value-free, starting with `Browser step:`: names the action and the locator as written, never page content. */
  readonly error?: string
  readonly result: BrowserStepResult
}

type Compared = Pick<BrowserStepResult, "expected" | "actual">

/** A failure the step itself diagnosed. `message` is value-free; what was compared rides in `compared`. */
class StepFailure extends Error {
  public constructor(message: string, public readonly compared: Compared = {}) {
    super(message)
    this.name = "StepFailure"
  }
}

/**
 * Any `{{...}}` a resolution left in place. The executor leaves one it cannot
 * fill whatever its namespace, so a direct node reference or an unknown
 * function call reaches here as literally as `{{env.X}}` does.
 */
const UNRESOLVED_RE = /\{\{[^{}]+\}\}/
const SECRET_RE = /\{\{\s*secrets\./

/**
 * The error for a placeholder still in `value`, or undefined when none is. It
 * names the placeholder only when the step's own text contains it: a resolved
 * value that itself carries braces — a secret's own text, say — must not have
 * part of itself quoted back in an error.
 */
export function unresolvedPlaceholderFailure(value: string, source: string): string | undefined {
  const left = UNRESOLVED_RE.exec(value)?.[0]
  if (left === undefined) return undefined
  return source.includes(left) ? `${left} is not set` : "a placeholder could not be resolved"
}

/**
 * A config value with its placeholders filled. A placeholder left unresolved
 * fails the step rather than being typed or navigated to as literal braces,
 * and a secret is refused anywhere but a fill's value.
 */
function resolveValue(ctx: BrowserStepContext, text: string, allowSecrets: boolean): string {
  if (!allowSecrets && SECRET_RE.test(text)) {
    throw new StepFailure("{{secrets.*}} is only allowed in a fill step's value")
  }
  let value: string
  try {
    value = ctx.resolve(text, allowSecrets)
  } catch (error) {
    // The executor's own refusals (a rerun reading a value masked in its source run) name placeholders, never values.
    throw new StepFailure(error instanceof Error ? error.message.replace(/^Error: /, "") : String(error))
  }
  const unresolved = unresolvedPlaceholderFailure(value, text)
  if (unresolved !== undefined) throw new StepFailure(unresolved)
  return value
}

/** Collapse runs of whitespace and trim, the way Playwright's own text assertions compare. */
function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

function seconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(1))}s`
}

/** A dialog answer armed by an earlier step and not used yet, removed when the next step starts. */
const pendingDialogs = new WeakMap<Page, (dialog: Dialog) => void>()

/**
 * Answer the next JavaScript dialog the way the step says. The answer stays
 * armed until the next step starts, because a dialog a click opens can arrive
 * just after the click resolves. Without one Playwright dismisses dialogs.
 */
function armDialog(page: Page, answer: "accept" | "dismiss" | undefined): void {
  if (answer === undefined) return
  const handler = (dialog: Dialog): void => {
    pendingDialogs.delete(page)
    void (answer === "accept" ? dialog.accept() : dialog.dismiss()).catch(() => undefined)
  }
  pendingDialogs.set(page, handler)
  page.once("dialog", handler)
}

/** Drop a dialog answer an earlier step armed and no dialog used: the next step starts, or someone else takes the page. */
export function disarmDialog(page: Page): void {
  const handler = pendingDialogs.get(page)
  if (handler === undefined) return
  pendingDialogs.delete(page)
  page.off("dialog", handler)
}

/** Text without terminal colors, which Playwright puts in its messages. */
function withoutColors(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "")
}

/** The input types whose value the browser rewrites when it cannot hold it, and how each is written. */
const WRITTEN_AS: Readonly<Record<string, string>> = {
  date: "a date is written 2026-12-31",
  time: "a time is written 09:00",
  month: "a month is written 2026-12",
  week: "a week is written 2026-W52",
  "datetime-local": "a date and time are written 2026-12-31T09:00",
  color: "a colour is written #ff0000",
  range: "a slider takes a number within its min, max and step",
}

/**
 * In the page: null when the field `fill` would type into keeps `value` as
 * written, else how its type is written. A clone is asked, so the page's own
 * field is not touched. The field is found as `fill` finds it: the
 * "follow-label" case of `retarget` in playwright-core 1.66.0's injected script
 * (`lib/coreBundle.js`).
 */
function howToWriteUnheld(element: Element, arg: { readonly value: string; readonly hints: Readonly<Record<string, string>> }): string | null {
  let control = element
  if (!control.matches("input, textarea, select") && !(control as HTMLElement).isContentEditable) {
    control = control.closest("button, [role=button], [role=checkbox], [role=radio]") ?? control
  }
  if (!control.matches("a, input, textarea, button, select, option, optgroup, [role=link], [role=button], [role=checkbox], [role=radio]") && !(control as HTMLElement).isContentEditable) {
    control = control.closest("label")?.control ?? control
  }
  if (!(control instanceof HTMLInputElement)) return null
  const hint = arg.hints[control.type]
  if (hint === undefined) return null
  const written = control.type === "color" ? arg.value.trim().toLowerCase() : arg.value.trim()
  const probe = control.cloneNode() as HTMLInputElement
  probe.value = written
  return probe.value === written ? null : hint
}

/**
 * Fails a fill whose field cannot hold `value`. A page may still be setting up a
 * field it has disabled (raising a slider's max, say), so a first refusal waits
 * for the field to be editable and asks again. The message never quotes the value.
 * `pinned`, when set, is the element `fill` will type into, and the only one asked.
 */
async function refuseUnheldValue(
  element: Locator,
  pinned: ElementHandle | null,
  value: string,
  locator: BrowserLocator,
  deadline: number,
): Promise<void> {
  const left = (): number => Math.max(1, deadline - Date.now())
  const arg = { value, hints: WRITTEN_AS }
  const ask = async (): Promise<string | null> => {
    if (pinned !== null) {
      const answer = await within<string | null | undefined>((pinned as ElementHandle<Element>).evaluate(howToWriteUnheld, arg), left(), undefined)
      if (answer === undefined) throw new StepFailure(`${describeLocator(locator)}: after scrolling to it, it was gone or the page did not answer`)
      return answer
    }
    // Playwright's own timeout covers finding the element, not the page's answer.
    let timer: ReturnType<typeof setTimeout> | undefined
    const silent = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new StepFailure(`${describeLocator(locator)}: the page did not answer`)), left() + 250)
    })
    try {
      return await Promise.race([element.evaluate(howToWriteUnheld, arg, { timeout: left() }), silent])
    } finally {
      clearTimeout(timer)
    }
  }
  if ((await ask()) === null) return
  const handle = pinned ?? (await element.elementHandle({ timeout: left() }))
  try {
    // "enabled" first, so a disabled field times out as disabled, as `fill` says it.
    await handle.waitForElementState("enabled", { timeout: left() })
    await handle.waitForElementState("editable", { timeout: left() })
  } catch (error) {
    // A replaced element is left to the second question, through the locator.
    // A pinned one cannot be replaced: `fill` could not type into its successor.
    if (pinned !== null || !(error instanceof Error && error.message.includes("Element is not attached"))) throw error
  } finally {
    // `perform` disposes what it pinned.
    if (pinned === null) await handle.dispose()
  }
  const written = await ask()
  if (written !== null) throw new StepFailure(`${describeLocator(locator)}: the field cannot hold this value (${written})`)
}

/** Refuse a step unless the run may send data to the page at `address` (an agent run holds its approved hosts). */
function requireHost(ctx: BrowserStepContext, address: string, what: string): void {
  const { host, protocol } = URL.canParse(address) ? new URL(address) : { host: "", protocol: "" }
  try {
    ctx.assertHostAllowed(host, protocol === "https:")
  } catch {
    throw new StepFailure(`${what} ${host || "this page"} was refused: this run may only reach the hosts approved for it`)
  }
}

/**
 * The address of the frame that actually owns `element`. A locator with `frame`
 * can reach into an iframe from another host than the page around it, so the
 * page's host alone does not say where a value goes.
 */
async function ownerAddress(element: Locator, timeout: number): Promise<string> {
  const handle = await element.elementHandle({ timeout })
  try {
    return (await handle.ownerFrame())?.url() ?? ""
  } finally {
    await handle.dispose().catch(() => undefined)
  }
}

function isAmbiguous(error: unknown): boolean {
  return error instanceof Error && error.message.includes("strict mode violation")
}

function isClosed(error: unknown): boolean {
  return error instanceof Error && /has been closed|Target closed/i.test(error.message)
}

/** Errors no later try can fix: the step's own diagnosis, an ambiguous locator, or a browser that is gone. */
function isFatal(error: unknown): boolean {
  return error instanceof StepFailure || isAmbiguous(error) || isClosed(error)
}

async function compareText(
  ctx: BrowserStepContext,
  actual: string,
  expected: string,
  match: "equals" | "contains" | "matches",
): Promise<boolean> {
  if (match !== "matches") return match === "equals" ? actual === expected : actual.includes(expected)
  try {
    return await ctx.regexTest(expected, actual)
  } catch (error) {
    // The sandbox's reasons (too long, invalid, timed out) name sizes, never the text.
    throw new StepFailure(`the regular expression could not be tested: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const MATCH_VERBS: Readonly<Record<"equals" | "contains" | "matches", string>> = {
  equals: "equal",
  contains: "contain",
  matches: "match",
}

/**
 * Poll `read` until `accept` passes. A miss throws a `StepFailure` carrying
 * what was expected and what the page showed last, or "not found" when the
 * element never resolved.
 */
async function expectRead(
  read: (timeoutMs: number) => Promise<string | undefined>,
  accept: (actual: string) => Promise<boolean>,
  timeoutMs: number,
  expected: string,
  describeMiss: (actual: string | undefined) => string,
  shown: (actual: string) => string = (actual) => actual,
): Promise<Compared> {
  let actual: string | undefined
  const { passed } = await pollUntil(
    timeoutMs,
    async (remaining) => {
      actual = await read(Math.min(remaining, POLL_READ_MAX_MS))
      return actual !== undefined && (await accept(actual))
    },
    isFatal,
  )
  if (passed && actual !== undefined) return { expected, actual: shown(actual) }
  throw new StepFailure(describeMiss(actual), { expected, ...(actual !== undefined ? { actual: shown(actual) } : {}) })
}

/**
 * An expect-text or expect-value check: poll what `read` takes from the element
 * at `where` until it compares to `expected` by `match`. `noun` names that part
 * of the element in the failure.
 */
function expectElementRead(
  ctx: BrowserStepContext,
  read: (timeoutMs: number) => Promise<string>,
  expected: string,
  match: "equals" | "contains" | "matches",
  timeout: number,
  where: string,
  noun: "text" | "value",
): Promise<Compared> {
  return expectRead(
    read,
    (actual) => compareText(ctx, actual, expected, match),
    timeout,
    expected,
    (actual) =>
      actual === undefined
        ? `${where} was not found within ${seconds(timeout)}`
        : `the ${noun} of ${where} did not ${MATCH_VERBS[match]} the expected ${noun} within ${seconds(timeout)}`,
  )
}

/**
 * Wait until `element` is hidden or gone in a page the browser did open.
 * `element` is built from `unlessErrorPage`, so each document root on the way
 * makes the browser's own error page, which hides everything and says nothing
 * about the site, throw instead of counting as hidden. It is waited out: the
 * browser reloads a page that failed.
 */
async function waitForHidden(element: Locator, where: string, timeout: number): Promise<void> {
  let refused = false
  const { passed, lastError } = await pollUntil(
    timeout,
    async (remaining) => {
      try {
        await element.waitFor({ state: "hidden", timeout: remaining })
        return true
      } catch (error) {
        if (error instanceof Error && error.message.includes("<iframe> was expected")) {
          throw new StepFailure(`${where} could not be checked: what it names as an iframe is not one`)
        }
        // A last try cut short by the timeout says nothing, so it does not replace what an earlier one saw.
        if (isErrorPageRefusal(error)) refused = true
        else if (error instanceof Error && error.message.includes("locator resolved to")) refused = false
        throw error
      }
    },
    isFatal,
  )
  if (passed) return
  if (refused) throw new StepFailure(`${where} could not be checked within ${seconds(timeout)}: the browser could not open the page or frame it belongs to`)
  throw lastError
}

/** Whitespace as `selectOption` compares it: one space, no leading or trailing run. */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/** Whether an option's value or visible label is the requested value, whitespace aside. */
function optionMatches(option: { value: string; label: string }, value: string): boolean {
  const wanted = collapseWhitespace(value)
  return collapseWhitespace(option.value) === wanted || collapseWhitespace(option.label) === wanted
}

/** What a native <select> holds, read in the page: whether it is multiple, and each selected option. */
function readSelected(element: Element): { multiple: boolean; options: Array<{ value: string; label: string }> } | undefined {
  // Playwright's own actions retarget a label to its control, but `evaluate`
  // runs on the element the locator matched: a `<label for=…>` locator must be
  // followed to the control the step actually selected.
  const control = element instanceof HTMLLabelElement ? element.control : element
  if (!(control instanceof HTMLSelectElement)) return undefined
  return {
    multiple: control.multiple,
    options: Array.from(control.selectedOptions, (option) => ({ value: option.value, label: option.label })),
  }
}

/** A navigation the selection itself started, which destroys the context the read-back runs in. */
function isNavigationDuringRead(error: unknown): boolean {
  return error instanceof Error && /Execution context was destroyed|Execution context is not available/i.test(error.message)
}

/**
 * Playwright's `selectOption` returns once it has dispatched its events, so a
 * page whose change handler puts the old value back still reports success.
 * Read the <select> back until it holds the requested options, each matched by
 * value or label as `selectOption` matched it.
 *
 * A single select holds one option however many were asked for — Playwright
 * picks the first match — so one of the requested values is enough; a
 * multi-select must hold exactly the requested set. A change handler that
 * navigates destroys the context the read would use, and that is the page
 * acting on the selection, so it passes.
 */
async function expectSelected(
  element: Locator,
  values: readonly string[],
  where: string,
  pollTimeout: number,
  configuredTimeout: number,
  navigated: () => boolean,
): Promise<Compared> {
  const expected = values.join(", ")
  let held: { multiple: boolean; options: Array<{ value: string; label: string }> } | undefined
  const { passed } = await pollUntil(
    pollTimeout,
    async (remaining) => {
      try {
        held = await element.evaluate(readSelected, undefined, { timeout: Math.min(remaining, POLL_READ_MAX_MS) })
      } catch (error) {
        // A navigating handler destroys the context, or — once the page has
        // replaced the form — leaves the locator nothing to resolve. Either way
        // the page acted on the selection rather than reverting it.
        if (isNavigationDuringRead(error) || navigated()) return true
        throw error
      }
      if (held === undefined && navigated()) return true
      const current = held
      if (current === undefined) return false
      const matched = (option: { value: string; label: string }, value: string): boolean => optionMatches(option, value)
      if (!current.multiple) return current.options.some((option) => values.some((value) => matched(option, value)))
      return (
        values.every((value) => current.options.some((option) => matched(option, value))) &&
        current.options.every((option) => values.some((value) => matched(option, value)))
      )
    },
    isFatal,
  )
  const actual = held === undefined ? undefined : held.options.map((option) => option.label).join(", ")
  if (passed) return actual !== undefined ? { expected, actual } : { expected }
  throw new StepFailure(
    `${where} did not hold the selected option within ${seconds(configuredTimeout)}: the page changed it back, or it is not a native <select>`,
    { expected, ...(actual !== undefined ? { actual } : {}) },
  )
}

type ClickOptions = Pick<NonNullable<Parameters<Locator["click"]>[0]>, "button" | "clickCount" | "modifiers">

/**
 * Replay a click at the recorded element-relative position on one handle:
 * verify the target size before and after a trial click, then click once
 * without retrying. Modifiers are left off the trial because Playwright
 * presses them even during a trial.
 */
async function clickAtPosition(
  element: Locator,
  recorded: NonNullable<Extract<BrowserNodeData, { action: "click" }>["position"]>,
  options: ClickOptions,
  timeout: number,
): Promise<void> {
  const deadline = Date.now() + timeout
  const remaining = (): number => {
    const ms = deadline - Date.now()
    if (ms <= 0) throw new StepFailure(`the click did not finish within ${seconds(timeout)}`)
    return ms
  }
  const position = { x: recorded.x, y: recorded.y }
  const verify = (measured: Awaited<ReturnType<typeof measureCanvas>>): void => {
    if ("reason" in measured) {
      throw new StepFailure(`the target could not be measured for the recorded click position (${measured.reason}); re-record this step`)
    }
    if (Math.abs(recorded.width - measured.width) > 1 || Math.abs(recorded.height - measured.height) > 1) {
      throw new StepFailure(
        `the target's size changed since recording (recorded ${recorded.width}x${recorded.height}, now ${measured.width}x${measured.height}); re-record this step`,
      )
    }
    if (recorded.x < 0 || recorded.y < 0 || recorded.x >= measured.width || recorded.y >= measured.height) {
      throw new StepFailure(
        `the recorded click position (${recorded.x}, ${recorded.y}) is outside the target's current size ${measured.width}x${measured.height}; re-record this step`,
      )
    }
  }
  const handle = await element.elementHandle({ timeout: remaining() })
  try {
    verify(await measureCanvas(handle, remaining()))
    await handle.click({ position, trial: true, timeout: remaining() })
    verify(await measureCanvas(handle, remaining()))
    await handle.click({ ...options, position, timeout: remaining() })
  } finally {
    await handle.dispose().catch(() => undefined)
  }
}

/** The host of the frame a held element is in; fails when that is not known, so no secret is typed blindly. */
async function heldAddress(held: ElementHandle, locator: BrowserLocator, timeout: number): Promise<string> {
  const frame = await within(held.ownerFrame(), timeout, null)
  if (frame === null) throw new StepFailure(`${describeLocator(locator)}: after scrolling to it, it was gone or the page did not answer`)
  return frame.url()
}

export async function perform(page: Page, config: BrowserNodeData, ctx: BrowserStepContext, timeout: number): Promise<Compared> {
  const resolve = (text: string): string => resolveValue(ctx, text, false)
  const locate = (locator: BrowserLocator): Locator => buildLocator(inOpenedPage(page), locator, resolve, inOpenedPage)
  await registerErrorPageCheck()
  let held: ElementHandle | null = null
  let remaining = timeout
  if ("scrollTo" in config && config.scrollTo !== undefined && config.locator !== undefined) {
    const deadline = Date.now() + timeout
    try {
      held = await scrollFirst(locate(config.locator), config.scrollTo, locatorCounts(config.locator), deadline)
    } catch (error) {
      if (error instanceof ScrollChangedError) throw new StepFailure(`${describeLocator(config.locator)}: ${error.message}`)
      throw error
    }
    remaining = Math.max(1, deadline - Date.now())
  }
  try {
    return await performAction(page, config, ctx, resolve, locate, remaining, held)
  } finally {
    if (held !== null) await within(held.dispose(), 250, undefined)
  }
}

// fallow-ignore-next-line complexity -- one case per browser action: the switch is the action table
async function performAction(
  page: Page,
  config: BrowserNodeData,
  ctx: BrowserStepContext,
  resolve: (text: string) => string,
  locate: (locator: BrowserLocator) => Locator,
  timeout: number,
  held: ElementHandle | null,
): Promise<Compared> {
  switch (config.action) {
    case "navigate": {
      const url = resolveValue(ctx, config.url, false)
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new StepFailure("navigate needs an absolute http:// or https:// URL")
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new StepFailure("navigate needs an absolute http:// or https:// URL")
      }
      requireHost(ctx, url, "navigation to")
      try {
        await page.goto(url, { waitUntil: "load", timeout })
      } catch (error) {
        throw new StepFailure(`the page could not be loaded: ${navigationFailure(error, timeout)}`)
      }
      return {}
    }
    case "click": {
      const element = locate(config.locator)
      armDialog(page, config.dialog)
      const options: ClickOptions = {
        ...(config.button !== undefined ? { button: config.button } : {}),
        ...(config.clickCount !== undefined ? { clickCount: config.clickCount } : {}),
        ...(config.modifiers !== undefined ? { modifiers: [...config.modifiers] } : {}),
      }
      if (config.position === undefined) await element.click({ ...options, timeout })
      else await clickAtPosition(element, config.position, options, timeout)
      return {}
    }
    case "fill": {
      const value = resolveValue(ctx, config.value, true)
      const element = locate(config.locator)
      const secret = SECRET_RE.test(config.value)
      if (secret) {
        requireHost(ctx, page.url(), "typing a secret into")
        requireHost(ctx, held === null ? await ownerAddress(element, timeout) : await heldAddress(held, config.locator, timeout), "typing a secret into")
      }
      const type = await element.getAttribute("type", { timeout })
      const password = type?.toLowerCase() === "password"
      // A password typed as a literal never reaches the masker through the
      // run's secrets, and the page's ARIA snapshot shows field values. The
      // screenshot cannot be masked by the masker at all, so both kinds of
      // field are remembered for it.
      if (value !== "" && (secret || password)) rememberSecretField(page, element)
      if (password && value !== "") ctx.maskValue(value)
      // The browser empties or clamps a value such a field cannot hold, and
      // `fill` then reports success.
      const deadline = Date.now() + timeout
      // A secret is typed into the element held after scrolling, so that one is asked.
      const pinned = secret ? held : null
      await refuseUnheldValue(element, pinned, value, config.locator, deadline)
      try {
        await (pinned ?? element).fill(value, { timeout: Math.max(1, deadline - Date.now()) })
      } catch (error) {
        // Playwright's call log quotes what it was asked to type, colouring each line of it.
        if ((secret || password) && error instanceof Error) {
          error.message = withoutColors(error.message).replaceAll(`fill("${withoutColors(value)}")`, `fill("${SECRET_PLACEHOLDER}")`)
        }
        throw error
      }
      // What was typed, so a value that resolved to "" shows. A secret or a
      // password is never written here, even one too short for the masker.
      return { actual: secret || password ? SECRET_PLACEHOLDER : value }
    }
    case "press": {
      armDialog(page, config.dialog)
      if (config.locator !== undefined) await locate(config.locator).press(config.key, { timeout })
      else await page.keyboard.press(config.key)
      return {}
    }
    case "check":
      await locate(config.locator).check({ timeout })
      return {}
    case "uncheck":
      await locate(config.locator).uncheck({ timeout })
      return {}
    case "hover":
      await locate(config.locator).hover({ timeout })
      return {}
    case "select": {
      const values = config.values.map((value) => resolveValue(ctx, value, false))
      const element = locate(config.locator)
      // The whole step shares one deadline: a read-back that started its own
      // full timeout would let a slow selection double the step's wait.
      const deadline = Date.now() + timeout
      const urlBefore = page.url()
      await element.selectOption(values, { timeout })
      return expectSelected(
        element,
        values,
        describeLocator(config.locator),
        Math.max(1, deadline - Date.now()),
        timeout,
        () => page.url() !== urlBefore,
      )
    }
    case "expect-visible": {
      const visible = config.visible ?? true
      const expected = visible ? "visible" : "hidden"
      try {
        if (visible) await locate(config.locator).waitFor({ state: "visible", timeout })
        else await waitForHidden(buildLocator(unlessErrorPage(page), config.locator, resolve, unlessErrorPage), describeLocator(config.locator), timeout)
      } catch (error) {
        if (isFatal(error)) throw error
        throw new StepFailure(`${describeLocator(config.locator)} was not ${expected} within ${seconds(timeout)}`, {
          expected,
          actual: visible ? "not visible" : "visible",
        })
      }
      return { expected, actual: expected }
    }
    case "expect-text": {
      const match = config.match ?? "contains"
      const expected = match === "matches" ? resolveValue(ctx, config.text, false) : normalizeText(resolveValue(ctx, config.text, false))
      const element = locate(config.locator)
      return expectElementRead(
        ctx,
        async (readTimeout) => normalizeText(await element.innerText({ timeout: readTimeout })),
        expected,
        match,
        timeout,
        describeLocator(config.locator),
        "text",
      )
    }
    case "expect-value": {
      const element = locate(config.locator)
      return expectElementRead(
        ctx,
        (readTimeout) => element.inputValue({ timeout: readTimeout }),
        resolveValue(ctx, config.value, false),
        config.match ?? "equals",
        timeout,
        describeLocator(config.locator),
        "value",
      )
    }
    case "expect-url": {
      const match = config.match ?? "contains"
      const expected = resolveValue(ctx, config.url, false)
      return expectRead(
        async (readTimeout) => (await pageAddress(page, readTimeout)) ?? undefined,
        async (actual) => !isErrorPageUrl(actual) && (await compareText(ctx, actual, expected, match)),
        timeout,
        redactUrlForRunHistory(expected),
        () => `the page URL did not ${MATCH_VERBS[match]} the expected URL within ${seconds(timeout)}`,
        redactUrlForRunHistory,
      )
    }
    case "extract": {
      const value = await extractValue(page, config, locate, timeout)
      ctx.setVariable(config.variable, value)
      return { actual: config.from === "url" ? redactUrlForRunHistory(value) : value }
    }
    case "needs-review":
      // The executor preflight refuses these first; this guard stays because `perform` is exported and called directly.
      throw new StepFailure("this step needs review and cannot run")
  }
}

/**
 * The loaded page's title, read from the document rather than `page.title()`:
 * while a navigation is pending Playwright's title answers with the address
 * instead (see `readTitle`).
 */
async function readLoadedTitle(page: Page, timeout: number): Promise<string> {
  try {
    return await inOpenedPage(page).locator(":root").evaluate(() => {
      const getter = Object.getOwnPropertyDescriptor(Document.prototype, "title")?.get
      if (getter === undefined) return document.title
      return String(getter.call(document) ?? "")
    }, undefined, { timeout })
  } catch (error) {
    if (isFatal(error)) throw error
    throw new StepFailure(`the page title could not be read within ${seconds(timeout)}: the page was still loading or could not be opened`)
  }
}

/** The page's address for `extract url`, refusing an error page or an unanswered page. */
async function readPageUrl(page: Page): Promise<string> {
  const url = await pageAddress(page)
  if (url === null) throw new StepFailure("the page did not answer, so its address could not be read")
  if (isErrorPageUrl(url)) throw new StepFailure("the browser could not open the page, so it has no address to read")
  return url
}

async function extractValue(
  page: Page,
  config: Extract<BrowserNodeData, { action: "extract" }>,
  locate: (locator: BrowserLocator) => Locator,
  timeout: number,
): Promise<string> {
  if (config.from === "url") return await readPageUrl(page)
  if (config.from === "title") return readLoadedTitle(page, timeout)
  if (config.locator === undefined) throw new StepFailure(`extract from ${config.from} needs a locator`)
  const element = locate(config.locator)
  if (config.from === "text") return normalizeText(await element.innerText({ timeout }))
  if (config.from === "value") return element.inputValue({ timeout })
  const attribute = config.attribute ?? ""
  const value = await element.getAttribute(attribute, { timeout })
  if (value === null) throw new StepFailure(`${describeLocator(config.locator)} has no ${attribute} attribute`)
  return value
}

/**
 * Why a Playwright action timed out, from its call log, in words that carry no
 * page content. "Not found" is a claim the call log must support: Playwright
 * logs `waiting for <locator>` before the first resolve attempt and
 * `locator resolved to <element>` only once the selector matched, so a log
 * that never got past waiting is the one case where the element truly was
 * not there. Anything else — the element existed but never became actionable,
 * or a message shape we do not recognise — stays neutral, and Playwright's
 * own account rides on the result's `detail`.
 */
export function timeoutReason(message: string): string {
  if (message.includes("element is inert")) return "it is behind something that blocks the page, such as an open dialog"
  if (message.includes("intercepts pointer events")) {
    return "another element covers it (if this is a visually hidden input, click its label or press Space)"
  }
  if (message.includes("element is not visible")) return "it is not visible"
  if (message.includes("element is not enabled")) return "it is disabled"
  if (message.includes("element is not editable")) return "it is not editable"
  if (message.includes("outside of the viewport")) return "it is outside the page"
  if (message.includes("element is not stable")) return "it kept moving"
  if (message.includes("waiting for") && !message.includes("locator resolved to")) return "it was not found (if an earlier step saw it, it may have closed or moved since)"
  return "it did not become ready in time (see detail)"
}

const CANDIDATES_SHOWN = 5
const CANDIDATE_MAX_CHARS = 80

/**
 * The candidates of a strict-mode violation as Playwright names them, each a
 * locator that would pick it (`getByRole('button', { name: 'Save' })`), the
 * first few and shortened. A candidate longer than the cap is left out whole
 * rather than cut: a half-name can be half a secret the run's masker only
 * matches whole, and it is still counted in the "N more" tail.
 */
function ambiguousCandidates(message: string): string[] {
  const plain = withoutColors(message)
  const all = [...plain.matchAll(/^\s*\d+\) .*? aka (.+?)\s*$/gm)].map((match) => match[1] ?? "")
  const shown = all.filter((name) => name.length <= CANDIDATE_MAX_CHARS).slice(0, CANDIDATES_SHOWN)
  return all.length > shown.length ? [...shown, `${all.length - shown.length} more`] : shown
}

/** The engine's code for a failed load, exactly where Playwright writes it: first in the message, before any address. */
const NETWORK_CODE_RE =
  /^page\.goto: ((?:net::ERR|NS_ERROR|NS_BINDING|SSL_ERROR|SEC_ERROR|MOZILLA_PKIX_ERROR)_[A-Z0-9_]+)(?= at |;|\n|$)/

/**
 * The value-free reason `page.goto` failed, for a run's navigate step and a
 * recording's start page. Playwright quotes the resolved address in its message
 * and its call log, so only a known network code or a fixed explanation is
 * returned, never any other part of the message.
 */
export function navigationFailure(error: unknown, timeoutMs: number): string {
  if (!(error instanceof Error)) return "the browser could not load it"
  const code = NETWORK_CODE_RE.exec(error.message)?.[1]
  if (code !== undefined) return code
  if (error.name === "TimeoutError") return `it did not finish loading within ${seconds(timeoutMs)}`
  if (error.message.startsWith("page.goto: Download is starting")) return "the address starts a download instead of opening a page"
  if (isClosed(error)) return "the browser was closed"
  return "the browser could not load it"
}

/** A Playwright error as a value-free message about this step. */
export function diagnose(error: unknown, config: BrowserNodeData, timeout: number): string {
  if (error instanceof StepFailure || error instanceof PageCrashedError) return error.message
  const message = error instanceof Error ? error.message : String(error)
  const target = "locator" in config && config.locator !== undefined ? describeLocator(config.locator) : "the page"
  if (isClosed(error)) return "the browser was closed"
  if (isAmbiguous(error)) {
    const count = /resolved to (\d+) elements/.exec(message)?.[1]
    const candidates = ambiguousCandidates(message)
    const listed = candidates.length > 0 ? ` (${candidates.join("; ")})` : ""
    return `${target} matches ${count ?? "several"} elements${listed}; narrow it with within or hasText`
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return `${config.action} on ${target} timed out after ${seconds(timeout)}: ${timeoutReason(message)}`
  }
  return `${config.action} failed`
}

/**
 * The call-log lines in which Playwright quotes the address of a navigation the
 * page started itself. It can carry a login inherited from the page's own address.
 */
const LOGGED_ADDRESS_RE = /^(\s*(?:- |\d+ × )(?:waiting for|navigated to)) ".*"/gm

/** Playwright's message without terminal colors, masked, capped, for the result's `detail`. */
function detailOf(error: unknown, mask: (text: string) => string): string | undefined {
  if (error instanceof StepFailure || error instanceof PageCrashedError || !(error instanceof Error)) return undefined
  const plain = mask(
    withoutErrorPageCheck(withoutColors(error.message))
      .replace(LOGGED_ADDRESS_RE, "$1 <address>")
      .trim(),
  )
  return plain.length > DETAIL_MAX_CHARS ? `${plain.slice(0, DETAIL_MAX_CHARS)}…` : plain
}

/**
 * Where the page is: its url and its title. Read after a step, and again of
 * the settled page when its evidence is taken, so both say which page they
 * belong to. The url is kept as visited — path, query and fragment — losing
 * only embedded userinfo ({@link redactUrlForRunHistory}); the run's own
 * secret-value masker still runs over it before it is stored.
 */
export async function pageFacts(page: Page): Promise<Pick<BrowserStepResult, "url" | "title">> {
  const url = await pageAddress(page)
  const title = await readTitle(page)
  return { ...(url !== null && url !== "" ? { url: redactUrlForRunHistory(url) } : {}), ...(title !== "" ? { title } : {}) }
}

/** Close every window but the step's own, and fail the step when there was one. */
async function refuseWindows(
  pages: Pick<PageTracker, "closeOpened">,
  failures: { readonly opened: string; readonly stillOpen: string },
): Promise<void> {
  let opened: boolean
  try {
    opened = await pages.closeOpened(CLOSE_WINDOWS_MS)
  } catch (error) {
    if (error instanceof WindowStillOpenError) throw new StepFailure(failures.stillOpen)
    if (error instanceof PageCrashedError) throw error
    throw new StepFailure("the browser was closed")
  }
  if (opened) throw new StepFailure(failures.opened)
}

/**
 * A window that opens while the page settles is closed after the step's
 * evidence. For a passed step it is why the step fails; a failed step keeps
 * its own error, and clearing the window stops the next step being blamed.
 */
export async function lateWindowFailure(pages: Pick<PageTracker, "closeOpened">): Promise<string | undefined> {
  try {
    await refuseWindows(pages, OPENED_FAILURES)
    return undefined
  } catch (error) {
    return `${BROWSER_STEP_PREFIX} ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Close a failed step's windows, reporting a crashed page over its action's own failure. */
async function failureAfterCleanup(pages: Pick<PageTracker, "page" | "closeOpened">, error: unknown): Promise<unknown> {
  if (isClosed(error) || error instanceof PageCrashedError || pages.page.isClosed()) return error
  return await pages.closeOpened(CLOSE_WINDOWS_MS).then(
    () => error,
    (caught: unknown) => (caught instanceof PageCrashedError ? caught : error),
  )
}

/** Runs one action, waiting for requests it started when that action is one of {@link WAITED_ACTIONS}. */
async function performAndWait(
  page: Page,
  config: BrowserNodeData,
  action: () => Promise<Compared>,
  timeout: number,
): Promise<{ readonly compared: Compared; readonly stillOpen: boolean }> {
  if (!WAITED_ACTIONS.has(config.action)) return { compared: await action(), stillOpen: false }
  const waited = await runAndWait(page, action, Math.min(OWN_REQUESTS_MS, timeout))
  if (page.isClosed()) throw new StepFailure("the browser was closed")
  return { compared: waited.value, stillOpen: waited.stillOpen }
}

/**
 * Run one browser step on the page in `pages`. Never throws for a failure of
 * the step itself: the outcome says whether it passed, with a value-free error
 * and, for `expect-*`, what was expected and what the page showed.
 */
export async function runBrowserStep(
  pages: Pick<PageTracker, "page" | "closeOpened">,
  config: BrowserNodeData,
  ctx: BrowserStepContext,
): Promise<BrowserStepOutcome> {
  const { page } = pages
  disarmDialog(page)
  const timeout = config.timeoutMs ?? (config.action === "navigate" ? DEFAULT_NAVIGATE_TIMEOUT_MS : DEFAULT_STEP_TIMEOUT_MS)
  let stillOpen = false
  try {
    await refuseWindows(pages, OPENED_BEFORE_FAILURES)
    // Requests a scroll to the element started count too: the next step may need what they load.
    const waited = await performAndWait(page, config, () => perform(page, config, ctx, timeout), timeout)
    stillOpen = waited.stillOpen
    const compared = waited.compared
    // Read the page facts before checking for a window: the round trip gives
    // a window that is still opening time to be listed.
    const facts = await pageFacts(page)
    // Steps drive one page. A step that opens another would leave the next
    // steps acting on the wrong one, so the new page is closed and the step fails.
    await refuseWindows(pages, OPENED_FAILURES)
    if (page.isClosed()) throw new StepFailure("the browser was closed")
    return {
      passed: true,
      result: {
        action: config.action,
        ...compared,
        ...(stillOpen ? { evidenceNote: STILL_WAITING_NOTE } : {}),
        ...facts,
      },
    }
  } catch (error) {
    const failure = await failureAfterCleanup(pages, error)
    const detail = detailOf(failure, ctx.mask)
    return {
      passed: false,
      error: `${BROWSER_STEP_PREFIX} ${diagnose(failure, config, timeout)}`,
      result: {
        action: config.action,
        ...(failure instanceof StepFailure ? failure.compared : {}),
        ...(detail !== undefined ? { detail } : {}),
        ...(isClosed(failure) || failure instanceof PageCrashedError ? {} : await pageFacts(page)),
        ...(stillOpen ? { evidenceNote: STILL_WAITING_NOTE } : {}),
      },
    }
  }
}
