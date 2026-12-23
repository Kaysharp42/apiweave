import type { Page } from "playwright-core"
import { redactUrlForRunHistory } from "../../services/secret_utils"
import { capturePage, pageAddress, readTitle } from "./capture"
import { settle } from "./settle"

/** How long inspect waits for the page a run left open to settle. */
const SETTLE_MAX_MS = 3_000
/** Evidence note when Firefox did not answer the in-page address question. */
export const PAGE_NO_ANSWER_NOTE = "The page did not answer, so its address could not be read."

/** The page a run left open, as `browser_inspect` returns it: every string already through the run's masker. */
export interface InspectedPage {
  /** As visited, losing only embedded userinfo, as run history stores URLs. An MCP read withholds secret-named query parameters and the fragment. */
  readonly url: string
  readonly title: string
  readonly ariaSnapshot?: string
  /** Password fields and every element showing a masked value painted over. */
  readonly screenshot?: Buffer
  readonly note?: string
}

/**
 * Read the page a run left open. `mask` is the run's masker: the ARIA
 * snapshot shows typed field values, and the title or URL can show anything
 * the page was given.
 */
export async function inspectPage(
  page: Page,
  options: {
    readonly mask: <T>(value: T) => T
    readonly sensitiveValues: readonly string[]
    readonly screenshot: boolean
  },
): Promise<InspectedPage> {
  const settled = await settle(page, SETTLE_MAX_MS)
  const title = await readTitle(page)
  // The snapshot settle ended on is the page as settled; keep it rather than read the page again.
  const capture = await capturePage(page, options.sensitiveValues, {
    screenshot: options.screenshot,
    mask: (text) => options.mask(text),
    ...(settled.ariaSnapshot !== undefined ? { ariaSnapshot: settled.ariaSnapshot } : {}),
  })
  const url = await pageAddress(page)
  const notes = [
    ...(capture.note === undefined ? [] : [capture.note]),
    ...(url === null ? [PAGE_NO_ANSWER_NOTE] : []),
  ]
  return {
    url: url === null ? "" : options.mask(redactUrlForRunHistory(url)),
    title: options.mask(title),
    ...(capture.ariaSnapshot !== undefined ? { ariaSnapshot: options.mask(capture.ariaSnapshot) } : {}),
    ...(capture.screenshot !== undefined ? { screenshot: capture.screenshot } : {}),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
  }
}
