import type { BrowserContext, Locator } from "playwright-core"
import { RECORD_ENGINE, recordMatcher } from "./record_match"
import type { LocatorRoot } from "./locator"

/** What a page or frame the browser could not open shows instead of the browser's own error page. */
export const ERROR_PAGE_TEXT = "The browser could not open this page."

/** The address `pageAddress` reports for a Firefox error page, whose own URL keeps the failed address. */
export const FIREFOX_ERROR_URL = "about:neterror"

/** Whether `url` is where a browser shows its own error page. */
export function isErrorPageUrl(url: string): boolean {
  return url.startsWith("chrome-error:") || url.startsWith(FIREFOX_ERROR_URL)
}

/**
 * Replace the browser's own error page, in every page and frame of `context`.
 * It quotes the whole address it failed to open, login and token included, and
 * any read of the page would keep that: a text, a snapshot, Playwright's
 * messages, the pixels. Firefox keeps the failed address in `page.url()` as
 * well, so the document's own URL is how its error page is recognised.
 *
 * It normally runs before the document is parsed, and a document holds one
 * root element, so the browser's own page never enters it. In an iframe from
 * another site that its response refuses to have embedded (`X-Frame-Options`,
 * `frame-ancestors`), or a Firefox error document, the browser lets scripts in
 * only once its page is there, so the existing root is removed first.
 *
 * This only decides what is shown and kept. Whether a step may pass is
 * decided by `inOpenedPage` and `unlessErrorPage`, which test each document's
 * root before any page selector and do not depend on it.
 */
export async function installErrorPage(context: BrowserContext): Promise<void> {
  await context.addInitScript((text) => {
    if (
      location.protocol !== "chrome-error:" &&
      !/^about:(?:neterror|certerror|httpsonlyerror|blocked)\b/.test(document.documentURI)
    ) {
      return
    }
    const root = document.createElement("html")
    const body = document.createElement("body")
    body.textContent = text
    root.append(body)
    document.documentElement?.remove()
    document.append(root)
  }, ERROR_PAGE_TEXT)
}

/**
 * The selector engine behind `inOpenedPage` and `unlessErrorPage`. It runs
 * first on each document's root, before any selector the step was written
 * with, so a quote or engine in that selector cannot swallow it. It asks the
 * document for its own address in the same call that looks for the element,
 * so no navigation or reload can come between the two, and a site cannot fake
 * it: `location` cannot be redefined, and the engine runs outside the page's
 * own scripts.
 */
const ENGINE = "apiweave-page"
const KEEP = `${ENGINE}=opened`
const REFUSE = `${ENGINE}=required`
/** What the engine throws for `REFUSE`, as Playwright reports it in either engine. */
const REFUSED_RE = /^\S+: (?:Error: )?apiweave-error-page$/m

let registered: Promise<void> | undefined

/**
 * Make the check known to Playwright, once per process. Awaited before a
 * browser context is created: Playwright gives a context the engines known at
 * that moment, so one created while the first call is under way could miss it.
 */
export function registerErrorPageCheck(): Promise<void> {
  registered ??= import("playwright-core").then(({ selectors }) =>
    selectors.register(
      ENGINE,
      () => ({
        queryAll(root: Element, mode: string): Element[] {
          const failed =
            location.protocol === "chrome-error:" ||
            /^about:(?:neterror|certerror|httpsonlyerror|blocked)\b/.test(document.documentURI)
          if (mode === "opened") return failed ? [] : [root]
          if (failed) throw new Error("apiweave-error-page")
          return [root]
        },
      }),
      { contentScript: true },
    ).then(() => selectors.register(RECORD_ENGINE, recordMatcher, { contentScript: true })),
  )
  return registered
}

/** `root`, with a check ahead of any page selector that nothing in the browser's own error page matches under it. */
export function inOpenedPage(root: LocatorRoot): Locator {
  return root.locator(KEEP)
}

/**
 * `root`, with the browser's own error page refusing the locator ahead of any
 * page selector, instead of finding nothing.
 */
export function unlessErrorPage(root: LocatorRoot): Locator {
  return root.locator(REFUSE)
}

/** Whether `error` is `unlessErrorPage` meeting the browser's own error page. */
export function isErrorPageRefusal(error: unknown): boolean {
  return error instanceof Error && REFUSED_RE.test(error.message)
}

/** Playwright's message without the root check added ahead of the step's own locator, in both printed forms. */
export function withoutErrorPageCheck(message: string): string {
  return message
    .replaceAll(`locator('${KEEP}').`, "")
    .replaceAll(`locator('${REFUSE}').`, "")
    .replaceAll(`${KEEP} >> `, "")
    .replaceAll(`${REFUSE} >> `, "")
}
