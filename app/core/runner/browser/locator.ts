import type { Locator } from "playwright-core"
import type { BrowserAriaRole } from "@shared/types/BrowserAriaRole"
import { RECORD_ENGINE } from "./record_match"
import type { BrowserLocator } from "@shared/types/BrowserLocator"

/**
 * The calls a locator chain is built from. `Page`, `Locator` and `FrameLocator`
 * all have them, so a chain can start at the page, inside a parent element
 * (`within`) or inside an iframe (`frame`).
 */
export interface LocatorRoot {
  locator(selector: string): Locator
  getByRole(role: BrowserAriaRole, options?: { name?: string; exact?: boolean }): Locator
  getByLabel(text: string, options?: { exact?: boolean }): Locator
  getByPlaceholder(text: string, options?: { exact?: boolean }): Locator
  getByText(text: string, options?: { exact?: boolean }): Locator
  getByAltText(text: string, options?: { exact?: boolean }): Locator
  getByTitle(text: string, options?: { exact?: boolean }): Locator
  getByTestId(testId: string): Locator
}

function exactOption(exact: boolean | undefined): { exact?: boolean } {
  return exact === undefined ? {} : { exact }
}

/** How a raw Playwright selector steps into the iframe it has matched so far. */
const ENTER_FRAME_RE = /\s*>>\s*internal:control=enter-frame\s*>>\s*/

/** `selector` from `root`, with `rootCheck` applied to the document root of each iframe it steps into on the way. */
function bySelector(root: LocatorRoot, selector: string, rootCheck: (root: LocatorRoot) => LocatorRoot): Locator {
  const parts = selector.split(ENTER_FRAME_RE)
  const last = parts.pop() ?? ""
  return parts.reduce<LocatorRoot>((scope, part) => rootCheck(scope.locator(part).contentFrame()), root).locator(last)
}

function byKind(
  root: LocatorRoot,
  locator: BrowserLocator,
  resolve: (text: string) => string,
  rootCheck: (root: LocatorRoot) => LocatorRoot,
): Locator {
  switch (locator.kind) {
    case "role":
      return root.getByRole(locator.role, {
        ...(locator.name !== undefined ? { name: resolve(locator.name) } : {}),
        ...exactOption(locator.exact),
      })
    case "label":
      return root.getByLabel(resolve(locator.value), exactOption(locator.exact))
    case "placeholder":
      return root.getByPlaceholder(resolve(locator.value), exactOption(locator.exact))
    case "text":
      return root.getByText(resolve(locator.value), exactOption(locator.exact))
    case "alt":
      return root.getByAltText(resolve(locator.value), exactOption(locator.exact))
    case "title":
      return root.getByTitle(resolve(locator.value), exactOption(locator.exact))
    case "testId":
      return root.getByTestId(resolve(locator.value))
    case "css":
    case "selector":
      return bySelector(root, resolve(locator.value), rootCheck)
  }
}

/**
 * The Playwright locator for `locator`, built outside-in: the iframe, then the
 * parent (`within`), then the element's own kind, then `hasText`, then
 * `has`, then `under`, then `nth`.
 * Only public Playwright methods are used. `resolve` fills placeholders in
 * every value. `rootCheck` is applied to the root inside each iframe on the way
 * to the element, those a raw selector steps into included.
 */
export function buildLocator(
  root: LocatorRoot,
  locator: BrowserLocator,
  resolve: (text: string) => string,
  rootCheck: (root: LocatorRoot) => LocatorRoot = (root) => root,
): Locator {
  let scope: LocatorRoot = root
  if (locator.frame !== undefined) scope = rootCheck(bySelector(scope, resolve(locator.frame), rootCheck).contentFrame())
  if (locator.within !== undefined) scope = buildLocator(scope, locator.within, resolve, rootCheck)
  let element = byKind(scope, locator, resolve, rootCheck)
  if (locator.hasText !== undefined) element = element.filter({ hasText: resolve(locator.hasText) })
  for (const fact of locator.has ?? []) element = element.locator(`${RECORD_ENGINE}=${JSON.stringify({ ...fact, text: resolve(fact.text) })}`)
  if (locator.under !== undefined) element = element.locator(`${RECORD_ENGINE}=${JSON.stringify({ under: resolve(locator.under) })}`)
  if (locator.nth !== undefined) element = locator.nth === -1 ? element.last() : element.nth(locator.nth)
  return element
}
