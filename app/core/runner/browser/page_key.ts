import type { BrowserContext, Page } from "playwright-core"
import { within } from "./capture"
import type { RecorderAction } from "./recorder_adapter"

/** Registry key of the page-world observer, passed into both page functions. */
const OBSERVER_KEY = "apiweave.recording.pageKeyObserver"
const SEED_BUDGET_MS = 1_000
const OBSERVE_BUDGET_MS = 1_500
const MAX_AGE_MS = 3_000
/** Playwright's Shift modifier bit; Ctrl, Alt and Meta are not allowed. */
const MODIFIER_SHIFT = 8
const ALLOWED_KEYS: readonly string[] = [
  "Escape",
  "Tab",
  "Enter",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
]

/** Arguments for installing the observer, passed into the page. */
interface PageKeyInstall {
  readonly key: string
  readonly keys: readonly string[]
}

/**
 * In the frame: install the observer once in the main frame, keeping only the
 * latest key and timestamp in this closure. No value, target or snapshot is
 * stored, and a trusted keydown that does not qualify clears the entry.
 */
function installPageKeyObserverInPage(args: PageKeyInstall): void {
  try {
    if (window.top !== window) return
  } catch {
    return
  }
  const symbol = Symbol.for(args.key)
  if (Object.getOwnPropertyDescriptor(globalThis, symbol) !== undefined) return

  let last: { readonly key: string; readonly at: number } | null = null
  const handlers = {
    keydown(event: Event): void {
      try {
        if (!(event instanceof KeyboardEvent) || !event.isTrusted) return
        const target = event.target
        const onPage = target !== null && (target === document.body || target === document.documentElement)
        const editing =
          (target instanceof HTMLElement && target.isContentEditable) ||
          (document.body !== null && document.body.isContentEditable) ||
          String(document.designMode).toLowerCase() === "on"
        const allowed =
          args.keys.indexOf(event.key) !== -1 &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey
        if (onPage && !editing && allowed) last = { key: event.key, at: performance.now() }
        else last = null
      } catch {
        last = null
      }
    },
  }

  Object.defineProperty(globalThis, symbol, {
    value: (): { readonly key: string; readonly at: number } | null =>
      last === null ? null : { key: last.key, at: last.at },
    enumerable: false,
    configurable: false,
    writable: false,
  })
  window.addEventListener("keydown", handlers.keydown, true)
}

/** Arguments for the at-receipt check, passed into the page. */
interface PageKeyCheck {
  readonly observerKey: string
  readonly expectedKey: string
  readonly ref: string | null
  readonly maxAgeMs: number
}

/**
 * In the frame: whether the closure holds a trusted key matching the action,
 * no older than `maxAgeMs`, and (when supplied) attached to the body's
 * Playwright ref. Any missing state or error answers false.
 */
function isPageKeyInPage(args: PageKeyCheck): boolean {
  try {
    const reader = (globalThis as unknown as Record<PropertyKey, unknown>)[Symbol.for(args.observerKey)]
    if (typeof reader !== "function") return false
    const entry: unknown = (reader as () => unknown)()
    if (typeof entry !== "object" || entry === null) return false
    const key = (entry as { readonly key?: unknown }).key
    const at = (entry as { readonly at?: unknown }).at
    if (typeof key !== "string" || key !== args.expectedKey) return false
    if (typeof at !== "number" || !Number.isFinite(at)) return false
    const now = performance.now()
    if (!Number.isFinite(now) || now < at || now - at > args.maxAgeMs) return false
    if (document.body === null) return false
    if (args.ref !== null) {
      const bodyRef = (document.body as unknown as { readonly _ariaRef?: { readonly ref?: unknown } })._ariaRef?.ref
      if (bodyRef !== args.ref) return false
    }
    return true
  } catch {
    return false
  }
}

/** Whether a raw selector is exactly one Playwright text selector, with no chain or frame. */
function isRawTextSelector(selector: string): boolean {
  if (!selector.startsWith("internal:text=")) return false
  return /^"(?:[^"\\]|\\.)*"[is]$/s.test(selector.slice("internal:text=".length))
}

/**
 * Install the observer in every new document of `context`, on the main frame
 * only, and seed an already-open page's main frame. Seed failures stay unknown
 * and arePageKey answers false.
 */
export async function installPageKeyObserver(context: BrowserContext, openPage?: Page): Promise<void> {
  const install = { key: OBSERVER_KEY, keys: ALLOWED_KEYS }
  await context.addInitScript(installPageKeyObserverInPage, install)
  if (openPage === undefined) return
  try {
    await within(openPage.mainFrame().evaluate(installPageKeyObserverInPage, install), SEED_BUDGET_MS, undefined)
  } catch {
    // The page cannot be seeded; a missing observer always answers false.
  }
}

/**
 * Whether a recorded press is a page-level key: an unmodified (or Shift)
 * press whose literal body/html selector, or raw text selector with a ref,
 * matches a trusted allowlisted keydown on the page body. Errors and unknown
 * state answer false so the caller keeps its locator.
 */
export function isPageKey(page: Page, action: RecorderAction, ref: string | undefined): Promise<boolean> {
  try {
    if (action.name !== "press") return Promise.resolve(false)
    if (typeof action.key !== "string" || ALLOWED_KEYS.indexOf(action.key) === -1) return Promise.resolve(false)
    const selector = action.selector
    if (typeof selector !== "string") return Promise.resolve(false)
    const modifiers = action.modifiers
    if (
      modifiers !== undefined &&
      (!Number.isInteger(modifiers) || modifiers < 0 || (modifiers & ~MODIFIER_SHIFT) !== 0)
    ) {
      return Promise.resolve(false)
    }
    const literal = selector === "body" || selector === "html"
    const text = isRawTextSelector(selector)
    if (!literal && !text) return Promise.resolve(false)
    const expectedRef = ref === undefined ? null : ref
    if (text && expectedRef === null) return Promise.resolve(false)
    return within(
      page.evaluate(isPageKeyInPage, {
        observerKey: OBSERVER_KEY,
        expectedKey: action.key,
        ref: expectedRef,
        maxAgeMs: MAX_AGE_MS,
      }),
      OBSERVE_BUDGET_MS,
      false,
    )
  } catch {
    return Promise.resolve(false)
  }
}
