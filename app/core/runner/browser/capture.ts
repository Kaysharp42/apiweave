import type { BrowserContext, Frame, Locator, Page } from "playwright-core"
import { MIN_MASKED_SECRET_LENGTH, createSecretMasker } from "../secret_masker"
import { ERROR_PAGE_TEXT, FIREFOX_ERROR_URL, isErrorPageUrl } from "./error_page"
import { findInFrame, type Painted, type PageHandle } from "./shown_secret"

/** The ARIA snapshot kept on every executed browser step's result. */
export const ARIA_SNAPSHOT_MAX_CHARS = 64 * 1024
/** A screenshot is dropped above this, whether stored or sent to an agent. */
export const SCREENSHOT_MAX_BYTES = 1024 * 1024
export const SCREENSHOT_TOO_LARGE_NOTE = "The screenshot was larger than 1 MB and was not kept."

/** Set on the elements a screenshot paints over, then removed. */
const SENSITIVE_MARK = "data-apiweave-sensitive"

/** Resolves to `fallback` if `promise` takes longer than `ms`, so evidence never hangs a run. */
export function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([promise.catch(() => fallback), timeout]).finally(() => clearTimeout(timer))
}

/** How long seeding an already-open page's frames with an observer may take. */
const OBSERVER_SEED_BUDGET_MS = 1_000

/** Install a keyed page observer in every new document and frame of `context`, and seed the frames of `openPage` too. */
export async function installInFrames(
  context: BrowserContext,
  pageFunction: (key: string) => void,
  key: string,
  openPage?: Page,
): Promise<void> {
  await context.addInitScript(pageFunction, key)
  if (openPage === undefined) return
  await Promise.all(
    openPage.frames().map((frame) => within(frame.evaluate(pageFunction, key), OBSERVER_SEED_BUDGET_MS, undefined)),
  )
}

const PAGE_ADDRESS_LIMIT_MS = 1_000
const PAGE_ADDRESS_RETRY_MS = 10

/**
 * In the page: whether this document is a Firefox error page and, only when it
 * is not, its own address. Both come from the same document in one evaluation,
 * and a failed page's address never crosses into main.
 */
function readPageDocument(): { readonly failed: boolean; readonly url: string } {
  const failed = /^about:(?:neterror|certerror|httpsonlyerror|blocked)\b/.test(document.documentURI)
  return failed ? { failed, url: "" } : { failed, url: window.location.href }
}

/**
 * Where the page is. Firefox keeps the whole address it failed to open as the
 * page's own, login and token included, so there an error page answers with
 * the browser's name for it, as Chromium does. The document answer and the
 * address are one read from the same document; a navigation that destroys it
 * is asked again within the timeout limit, after which the address is unknown
 * (null) because it is not known to be safe.
 */
export async function pageAddress(page: Page, timeoutMs: number = PAGE_ADDRESS_LIMIT_MS): Promise<string | null> {
  if (page.context().browser()?.browserType().name() !== "firefox") return page.url()
  const deadline = Date.now() + timeoutMs
  // A closed page never answers, so a cancelled run does not wait for it.
  while (Date.now() < deadline && !page.isClosed()) {
    const answered = await within(
      Promise.resolve().then(() => page.evaluate(readPageDocument)),
      Math.max(1, deadline - Date.now()),
      null,
    )
    if (answered !== null) return answered.failed ? FIREFOX_ERROR_URL : answered.url
    const left = deadline - Date.now()
    if (left > 0) await new Promise<void>((resolve) => setTimeout(resolve, Math.min(PAGE_ADDRESS_RETRY_MS, left)))
  }
  return null
}

/** What `page.title()` answers while a navigation is pending: not a title, but the address the page is going to. */
const PENDING_TITLE_RE = /^Loading [a-z][a-z0-9+.-]*:\S+$/i

/**
 * The page's title, or "" when it has none or cannot be read. Playwright stands
 * in `Loading <address>` while a navigation is pending, and that address can
 * carry a login or a token, so it is never returned.
 */
export async function readTitle(page: Page): Promise<string> {
  const title = await within(page.title(), 2_000, "")
  return PENDING_TITLE_RE.test(title) ? "" : title
}

/**
 * The page's ARIA snapshot, or "" when it cannot be read. A page the browser
 * could not open has nothing to read (see `installErrorPage`), so the snapshot
 * says that instead.
 */
export async function readAriaSnapshot(page: Page, timeoutMs: number, maxMs: number): Promise<string> {
  const address = await pageAddress(page)
  if (address !== null && isErrorPageUrl(address)) return `- text: ${ERROR_PAGE_TEXT}`
  return within(page.locator("body").ariaSnapshot({ timeout: timeoutMs }), maxMs, "")
}

/** What the page looks like: its ARIA snapshot and a JPEG of the viewport, or a note saying what could not be taken. */
export interface PageCapture {
  readonly ariaSnapshot?: string
  readonly screenshot?: Buffer
  readonly note?: string
}

/**
 * Why a step has no screenshot, in the words its result shows. None of them names
 * a secret, a selector or anything the page shows.
 */
const NO_SCREENSHOT = {
  failed: "The screenshot could not be taken.",
  unchecked: "No screenshot: the page could not be checked for secrets in time.",
  tooMuchText: "No screenshot: the page shows too much text to check for secrets.",
  moving: "No screenshot: a secret on this page was moving or changing, so it could not be covered.",
  styled: "No screenshot: a secret on this page is drawn by the page's style (::before or ::after), so it could not be covered.",
  zoomed: "No screenshot: the page is zoomed, so a secret on it could not be covered.",
  outside: "No screenshot: a secret on this page reaches past every box that could cover it.",
  frame: "No screenshot: a frame on this page did not answer and could not be covered.",
  lost: "No screenshot: what had to be covered on this page could not be found again.",
} as const

type Refusal = keyof typeof NO_SCREENSHOT

/**
 * The page's ARIA snapshot, masked and capped, and a screenshot with password
 * fields and every element showing one of `sensitiveValues` painted over. Best
 * effort and bounded in time: a page that is gone or stuck yields what could
 * be taken, with a note.
 *
 * `options.ariaSnapshot` is a snapshot a caller has already read of this page
 * (settle's, usually): it is kept as the capture's snapshot rather than read
 * again, and read anew only when it is empty or missing. The returned snapshot
 * is masked over `sensitiveValues` before the cap, so a secret cut by the cap
 * is never kept.
 *
 * The ARIA snapshot shows typed field values, passwords included:
 * `sensitiveValues` carries the run's secrets and every password a fill typed,
 * and the snapshot is masked with them before the cap. The screenshot cannot
 * be masked afterwards, so it is masked as it is taken. Masking reads every
 * frame and open shadow root; a closed shadow root cannot be read from script,
 * so text inside one is not painted over.
 */
export async function capturePage(
  page: Page,
  sensitiveValues: readonly string[],
  options: { readonly screenshot: boolean; readonly ariaSnapshot?: string; readonly mask?: (text: string) => string } = { screenshot: true },
): Promise<PageCapture> {
  const notes: string[] = []
  let snapshot = options.ariaSnapshot ?? ""
  if (snapshot === "") snapshot = await readAriaSnapshot(page, 2_000, 3_000)
  snapshot = (options.mask ?? createSecretMasker(sensitiveValues))(snapshot)
  if (snapshot === "") notes.push("The ARIA snapshot could not be taken.")
  const screenshot = options.screenshot ? await within<Buffer | Refusal>(maskedScreenshot(page, sensitiveValues), 8_000, "failed") : undefined
  if (typeof screenshot === "string") notes.push(NO_SCREENSHOT[screenshot])
  else if (screenshot !== undefined && screenshot.length > SCREENSHOT_MAX_BYTES) notes.push(SCREENSHOT_TOO_LARGE_NOTE)
  return {
    ...(snapshot !== ""
      ? { ariaSnapshot: snapshot.length > ARIA_SNAPSHOT_MAX_CHARS ? `${snapshot.slice(0, ARIA_SNAPSHOT_MAX_CHARS)}\n… (truncated)` : snapshot }
      : {}),
    ...(typeof screenshot === "object" && screenshot.length <= SCREENSHOT_MAX_BYTES ? { screenshot } : {}),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
  }
}

/**
 * The locators a fill typed a secret into, per page. The run's masker scrubs
 * the stored result but cannot reach the pixels, so a screenshot paints these
 * over — whatever the value's length, which matching by value cannot. Each is
 * re-resolved at screenshot time, which is what we want: a field that is gone
 * needs no paint, and one that is still there may hold the value.
 */
const secretFields = new WeakMap<Page, Locator[]>()

export function rememberSecretField(page: Page, element: Locator): void {
  const known = secretFields.get(page)
  if (known === undefined) secretFields.set(page, [element])
  else known.push(element)
}

/** How many fields of the page a secret was typed into so far, gone ones included. */
export function secretFieldCount(page: Page): number {
  return secretFields.get(page)?.length ?? 0
}

/**
 * Whether the page shows anything a screenshot would paint over for its value:
 * a field a secret was typed into, or text holding one of `sensitiveValues`.
 * Null when that cannot be told: a page or frame that cannot be read, or a
 * browser's own error page, which can quote the whole address it failed to
 * open. Changes nothing on the page.
 */
export async function showsSensitive(page: Page, sensitiveValues: readonly string[]): Promise<boolean | null> {
  const fields = await secretFieldMasks(page)
  if (fields === null) return null
  if (fields.length > 0) return true
  const address = await pageAddress(page)
  const frames = page.frames()
  if (address === null || isErrorPageUrl(address) || frames.some((frame) => isErrorPageUrl(frame.url()))) return null
  const values = sensitiveValues.filter((value) => value.length >= MIN_MASKED_SECRET_LENGTH)
  if (values.length === 0) return false
  const shown = await Promise.all(
    frames.map(async (frame) => {
      const found = await within(findInFrame(frame, values), FRAME_ANSWER_MS, null)
      found?.shown.dispose()
      return found === null ? null : found.hits.length > 0
    }),
  )
  if (shown.includes(true)) return true
  return shown.includes(null) ? null : false
}

const FRAME_ANSWER_MS = 2_000
const FRAME_MARK_VALUE = "frame"
const MARK_CHECK_MS = 1_000

/** One mark the capture set in a frame: remove its attribute through its handle, then dispose the handle. */
interface HeldMark {
  readonly clear: () => Promise<void>
  readonly dispose: () => Promise<void>
}

/** One answered frame's direct marks, or a silent frame's `<iframe>` mark in its answered parent. */
interface Marked extends HeldMark {
  readonly frame: Frame
  readonly count: number
  /** Where what is painted over is now, to tell whether it moved while the picture was taken. */
  readonly places?: () => Promise<string | null>
}

/**
 * The remembered secret fields that still match, for the screenshot's `mask`.
 * Playwright masks with `strict: false`, so a locator that matches nothing is
 * skipped rather than failing; a locator whose frame is gone cannot be
 * resolved at all, and is dropped as gone. A field that does not answer makes
 * this null, so no screenshot is taken without painting over it.
 */
async function secretFieldMasks(page: Page): Promise<Locator[] | null> {
  const remembered = secretFields.get(page) ?? []
  const present = await Promise.all(
    remembered.map((element) =>
      within<boolean | null>(
        element.count().then(
          (count) => count > 0,
          () => false,
        ),
        FRAME_ANSWER_MS,
        null,
      ),
    ),
  )
  if (present.includes(null)) return null
  return remembered.filter((_, index) => present[index] === true)
}

type FrameAnswer = "answered" | "gone" | "silent"

/** Whether a frame answered, is detached (gone) or did not answer within the limit. */
async function frameAnswer(frame: Frame): Promise<FrameAnswer> {
  return within<FrameAnswer>(
    frame.evaluate(() => true).then(
      (): FrameAnswer => "answered",
      (): FrameAnswer => (frame.isDetached() ? "gone" : "silent"),
    ),
    FRAME_ANSWER_MS,
    "silent",
  )
}

/**
 * Paint over the parent element of every silent frame that has an answered
 * parent. A frame inside a silent frame is covered by it and needs no mark of
 * its own. Null when the main frame is silent, a parent is gone or unknown, or
 * any mark could not be kept: then no screenshot is taken. The returned marks
 * remove their attributes through element handles, even inside a closed
 * shadow root that a DOM walk cannot reach.
 */
async function coverSilentFrames(
  silent: readonly Frame[],
  answered: readonly Frame[],
): Promise<Marked[] | null> {
  const silentFrames = new Set(silent)
  const answeredFrames = new Set(answered)
  const outcomes = await Promise.all(
    silent.map(async (frame): Promise<Marked | "covered" | null> => {
      const parent = frame.parentFrame()
      if (parent === null) return null
      if (silentFrames.has(parent)) return "covered"
      if (!answeredFrames.has(parent)) return null
      const element = await within(frame.frameElement(), 1_000, null)
      if (element === null) return null
      const marked = await within(
        element.evaluate(
          (node, { mark, value }) => {
            ;(node as Element).setAttribute(mark, value)
            return true
          },
          { mark: SENSITIVE_MARK, value: FRAME_MARK_VALUE },
        ),
        1_000,
        false,
      )
      if (!marked) {
        await within(element.evaluate(clearElementMark, SENSITIVE_MARK), 1_000, undefined)
        await element.dispose().catch(() => undefined)
        return null
      }
      return {
        frame: parent,
        count: 1,
        clear: () => within(element.evaluate(clearElementMark, SENSITIVE_MARK), 1_000, undefined),
        dispose: async () => {
          await element.dispose().catch(() => undefined)
        },
      }
    }),
  )
  const covered = outcomes.filter((outcome): outcome is Marked => outcome !== null && outcome !== "covered")
  if (outcomes.includes(null)) {
    await releaseMarks(covered)
    return null
  }
  return covered
}

async function releaseMarks(marks: readonly HeldMark[]): Promise<void> {
  await Promise.all(
    marks.map(async (mark) => {
      await mark.clear()
      await mark.dispose()
    }),
  )
}

/**
 * A JPEG of the viewport, password fields, fields a secret was typed into and
 * elements showing a sensitive value painted over. Says why instead when the page
 * will not paint over what it must.
 *
 * A screenshot of the page is composited from every frame, so a password field
 * or a secret shown inside an iframe is as visible as one on the page: each
 * frame contributes its own masks, taken from the frame itself because
 * `page.locator` reaches only the main frame.
 */
async function maskedScreenshot(page: Page, sensitiveValues: readonly string[]): Promise<Buffer | Refusal> {
  const values = sensitiveValues.filter((value) => value.length >= MIN_MASKED_SECRET_LENGTH)
  const all = page.frames()
  const answers = await Promise.all(all.map(frameAnswer))
  const frames = all.filter((_, index) => answers[index] === "answered")
  const silent = all.filter((_, index) => answers[index] === "silent")
  if (!frames.includes(page.mainFrame())) return "unchecked"
  const fields = await secretFieldMasks(page)
  if (fields === null) return "unchecked"
  const mask: Locator[] = [...frames.map((frame) => frame.locator('input[type="password" i]')), ...fields]
  const marks = await collectMarks(frames, silent, values)
  if (typeof marks === "string") return marks
  try {
    if (!(await paintMarks(marks, mask))) return "lost"
    const before = await markPlaces(marks)
    const picture = await page.screenshot({ type: "jpeg", quality: 70, timeout: 5_000, mask })
    // The paint is put where things were. What moved since may show past it, so that picture is not kept.
    const after = await markPlaces(marks)
    if (before === null || after === null) return "unchecked"
    return before === after ? picture : "moving"
  } finally {
    await releaseMarks(marks)
    if (values.length > 0 || silent.length > 0) {
      await within(clearMarks(frames), 1_000, undefined)
    }
  }
}

/** Every mark to paint, or why a sensitive value or silent frame could not be marked. */
async function collectMarks(frames: readonly Frame[], silent: readonly Frame[], values: readonly string[]): Promise<Marked[] | Refusal> {
  const marks: Marked[] = []
  try {
    if (values.length > 0) {
      const marked = await markSensitive(frames, values)
      if (typeof marked === "string") return marked
      marks.push(...marked)
    }
    if (silent.length > 0) {
      const covered = await coverSilentFrames(silent, frames)
      if (covered === null) {
        await releaseMarks(marks)
        return "frame"
      }
      marks.push(...covered)
    }
    return marks
  } catch (error) {
    await releaseMarks(marks)
    await clearMarks(frames)
    throw error
  }
}

/** The places of every painted element, or null when one cannot be told. */
async function markPlaces(marks: readonly Marked[]): Promise<string | null> {
  const places = await Promise.all(marks.map((mark) => mark.places?.() ?? ""))
  return places.includes(null) ? null : places.join("|")
}

/** Add one mask locator per frame with marks, after confirming each locator finds exactly the marks set. */
async function paintMarks(marks: readonly Marked[], mask: Locator[]): Promise<boolean> {
  const counts = new Map<Frame, number>()
  for (const mark of marks) counts.set(mark.frame, (counts.get(mark.frame) ?? 0) + mark.count)
  const checks = [...counts].map(([frame, expected]) => ({ locator: frame.locator(`[${SENSITIVE_MARK}]`), expected }))
  mask.push(...checks.map((check) => check.locator))
  const found = await Promise.all(checks.map((check) => within(check.locator.count(), MARK_CHECK_MS, -1)))
  return found.every((count, index) => count === checks[index]?.expected)
}

/**
 * Mark every element in every frame that shows one of `values`. Playwright's
 * CSS engine pierces open shadow roots, so one locator per frame covers the
 * marks inside them too. The marks keep their element handles so they can be
 * removed even where a DOM walk cannot reach them.
 *
 * Says why when a frame could not be read or painted, after removing any marks
 * already set: a secret that may be on screen is either painted over or not
 * captured at all.
 */
async function markSensitive(frames: readonly Frame[], values: readonly string[]): Promise<Marked[] | Refusal> {
  const outcomes = await Promise.all(frames.map((frame) => markFrame(frame, values)))
  const marks = outcomes.filter((outcome): outcome is Marked => typeof outcome !== "string")
  const refusal = outcomes.find((outcome): outcome is Refusal => typeof outcome === "string" && outcome !== "clean")
  if (refusal === undefined) return marks
  await releaseMarks(marks)
  await clearMarks(frames)
  return refusal
}

/**
 * Mark the elements to paint over for the values one frame shows, and keep
 * handles to them. Says why when the frame could not be read, or something on it
 * cannot be covered with certainty.
 */
async function markFrame(frame: Frame, values: readonly string[]): Promise<Marked | "clean" | Refusal> {
  const read = findInFrame(frame, values).catch((error: unknown) => (String(error).includes("too much text") ? "tooMuchText" : "unchecked"))
  const found = await within<Awaited<typeof read>>(read, 2_000, "unchecked")
  if (typeof found === "string") return found
  const { shown, hits } = found
  if (hits.length === 0) {
    shown.dispose()
    return "clean"
  }
  const answer = await within(
    shown.evaluateHandle((page, { hits, mark }) => page.paint(hits, mark), { hits, mark: SENSITIVE_MARK }),
    1_000,
    null,
  )
  shown.dispose()
  if (answer === null) return "unchecked"
  // How many were marked, or why none was.
  const count = await within<number | Refusal>(answer.evaluate((held) => (typeof held === "string" ? held : held.count)), 1_000, "unchecked")
  if (typeof count === "string") {
    answer.dispose()
    return count
  }
  const painted = answer as PageHandle<Painted>
  return {
    frame,
    count,
    clear: () => within(painted.evaluate((held) => held.clear()), 1_000, undefined),
    dispose: async () => painted.dispose(),
    places: () =>
      within<string | null>(
        painted.evaluate((held) => held.places()).then(async (places) => {
          // A frame moves with the element that holds it, which its own places do
          // not tell. With none to tell, as for dots alone, there is nothing to follow.
          if (places === "" || frame.parentFrame() === null) return places
          const element = await frame.frameElement()
          return `${places} ${JSON.stringify(await element.boundingBox().finally(() => element.dispose()))}`
        }),
        1_000,
        null,
      ),
  }
}

/** Clear any marks left in walkable documents of each answered frame, as a fallback for timed-out reads. */
async function clearMarks(frames: readonly Frame[]): Promise<void> {
  await Promise.all(frames.map((frame) => within(frame.evaluate(clearAllMarks, SENSITIVE_MARK), 1_000, false)))
}

/** In the page: remove one element's mark, called through its handle. */
function clearElementMark(element: Element, mark: string): void {
  element.removeAttribute(mark)
}

/** In the page: remove every mark from this document and its open shadow roots. */
function clearAllMarks(mark: string): boolean {
  const roots: ParentNode[] = [document]
  while (roots.length > 0) {
    const root = roots.pop()!
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (element.hasAttribute(mark)) element.removeAttribute(mark)
      if (element.shadowRoot !== null) roots.push(element.shadowRoot)
    }
  }
  return true
}
