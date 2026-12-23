import type { BrowserContext, Page } from "playwright-core"
import { within } from "./capture"

/** Registry key of the page-world observer, passed into both page functions. */
const OBSERVER_KEY = "apiweave.recording.passwordObserver"
const OBSERVE_TIMEOUT_MS = 1_000
const OBSERVE_BUDGET_MS = 1_500
const SEED_BUDGET_MS = 1_000

/**
 * In the frame: install the observer once, exposing only a boolean predicate.
 * Handler methods avoid esbuild name helpers inside a serialized page function.
 */
function installPasswordObserverInPage(key: string): void {
  const symbol = Symbol.for(key)
  if (Object.getOwnPropertyDescriptor(globalThis, symbol) !== undefined) return

  const sensitive = new WeakSet<Element>()
  const handlers = {
    edit(event: Event): void {
      const target = event.composedPath()[0]
      if (target instanceof HTMLInputElement && target.type.toLowerCase() === "password") sensitive.add(target)
    },
    mutations(records: MutationRecord[]): void {
      for (const record of records) {
        const target = record.target
        const oldValue = record.oldValue
        if (target instanceof Element && oldValue !== null && oldValue.toLowerCase() === "password") sensitive.add(target)
      }
    },
    isSensitive(element: Element): boolean {
      return sensitive.has(element) || (element instanceof HTMLInputElement && element.type.toLowerCase() === "password")
    },
  }

  Object.defineProperty(globalThis, symbol, {
    value: handlers.isSensitive,
    enumerable: false,
    configurable: false,
    writable: false,
  })

  // Only an element that is currently a password is remembered on edit.
  window.addEventListener("beforeinput", handlers.edit, true)
  window.addEventListener("input", handlers.edit, true)

  // Show-password toggles before the first input.
  const observer = new MutationObserver(handlers.mutations)
  observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true })

  // Existing password fields, including those in open shadow roots.
  const roots: Array<Document | ShadowRoot> = [document]
  for (let root = roots.pop(); root !== undefined; root = roots.pop()) {
    for (const element of Array.from(root.querySelectorAll('input[type="password" i]'))) sensitive.add(element)
    for (const element of Array.from(root.querySelectorAll("*"))) {
      const shadow = element.shadowRoot
      if (shadow !== null) roots.push(shadow)
    }
  }
}

/** Whether the checked field is a password or a file input; a lookup error counts as a password. */
export interface SensitiveFieldFlags {
  readonly isPassword: boolean
  readonly isFile: boolean
}

const SENSITIVE_FALLBACK: SensitiveFieldFlags = { isPassword: true, isFile: false }

/**
 * In the frame: isPassword is false only when the element is provably an
 * ordinary field. A missing or throwing observer, a ref mismatch, and any
 * non-boolean answer count as sensitive. A file input is always a file, even
 * when the ref or observer would make it look sensitive.
 */
function isSensitiveFieldInPage(element: Element, arg: { readonly key: string; readonly ref: string | null }): SensitiveFieldFlags {
  try {
    if (element instanceof HTMLInputElement && element.type.toLowerCase() === "file") return { isPassword: false, isFile: true }
    // Private Playwright ref (playwright-core is pinned): ties the evaluated
    // element to the recorder action's element; a same-tick replacement
    // differs or is missing. No event ref (toolbar value checks) falls through.
    const elementRef = (element as unknown as { readonly _ariaRef?: { readonly ref?: string } })._ariaRef?.ref ?? null
    if (arg.ref !== null && elementRef !== arg.ref) return { isPassword: true, isFile: false }
    if (element instanceof HTMLInputElement && element.type.toLowerCase() === "password") return { isPassword: true, isFile: false }
    const predicate = (globalThis as unknown as Record<PropertyKey, unknown>)[Symbol.for(arg.key)]
    if (typeof predicate !== "function") return { isPassword: true, isFile: false }
    return { isPassword: (predicate as (node: Element) => boolean)(element) !== false, isFile: false }
  } catch {
    return { isPassword: true, isFile: false }
  }
}

/**
 * Install the observer in every new document and frame of `context`. On an
 * already-open page, seed its existing frames too; a failed seed stays unknown
 * and is treated as sensitive.
 *
 * Limits: closed shadow roots are unreachable, later shadow-root fields are not
 * scanned until edited or checked, history before installation is unknown, and
 * only `<input type="password">` is recognised without the observer.
 */
export async function installPasswordObserver(context: BrowserContext, openPage?: Page): Promise<void> {
  await context.addInitScript(installPasswordObserverInPage, OBSERVER_KEY)
  if (openPage === undefined) return
  await Promise.all(
    openPage.frames().map((frame) => within(frame.evaluate(installPasswordObserverInPage, OBSERVER_KEY), SEED_BUDGET_MS, undefined)),
  )
}

/**
 * Whether the single element `selector` matches is or was a password field,
 * or is a file input, or no longer matches the recorder event's `ref`. Strict,
 * uncached, and fail-closed: zero or several matches, timeouts and errors are
 * sensitive password fields, never files.
 */
export function isSensitiveField(page: Page, selector: string, ref: string | undefined): Promise<SensitiveFieldFlags> {
  const answer = page
    .locator(selector)
    .evaluate(isSensitiveFieldInPage, { key: OBSERVER_KEY, ref: ref ?? null }, { timeout: OBSERVE_TIMEOUT_MS })
  return within(answer, OBSERVE_BUDGET_MS, SENSITIVE_FALLBACK)
}

/** In the frame: whether any of these is or was a password field, as the observer remembers it. */
function anyPasswordInPage(elements: Element[], key: string): boolean {
  const predicate = (globalThis as unknown as Record<PropertyKey, unknown>)[Symbol.for(key)]
  return elements.some((element) => typeof predicate !== "function" || (predicate as (node: Element) => boolean)(element) !== false)
}

/**
 * Whether an element `selector` matches is or was a password field. Never waits
 * for one: a field that is gone answers false. A page that does not answer in
 * time counts as sensitive, as at the first key.
 */
export function isKnownPassword(page: Page, selector: string): Promise<boolean> {
  const answer = page.locator(selector).evaluateAll(anyPasswordInPage, OBSERVER_KEY)
  return within(answer.catch(() => false), OBSERVE_BUDGET_MS, true)
}
