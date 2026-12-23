// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { chromium, firefox, type Browser, type BrowserContext, type Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { installPageKeyObserver, isPageKey } from "../page_key"
import type { RecorderAction } from "../recorder_adapter"

const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]

const PLAIN_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Plain</title></head><body>
<p>Page text</p><div id="zone" tabindex="0">Zone</div><input id="field">
</body></html>`
const EDITABLE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Editable</title></head><body contenteditable="true"><p>Editable page text</p></body></html>`

function press(key: string, selector: string, modifiers?: number): RecorderAction {
  return modifiers === undefined
    ? { name: "press", key, selector }
    : { name: "press", key, selector, modifiers }
}

let channel: BrowserChannel | undefined

beforeAll(async () => {
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

async function withPage(active: Browser, html: string, run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await active.newContext()
  try {
    const page = await context.newPage()
    await page.setContent(html)
    await installPageKeyObserver(context, page)
    await run(page, context)
  } finally {
    await context.close()
  }
}

describe.each(ENGINES)("%s page key observer", (engine) => {
  let browser: Browser | undefined

  beforeAll(async () => {
    if (engine === "chromium") {
      const selected = channel
      if (selected === undefined) return
      browser = selected === "chromium" ? await chromium.launch({ headless: true }) : await chromium.launch({ headless: true, channel: selected })
    } else {
      browser = await firefox.launch({ headless: true })
    }
  }, BROWSER_TEST_TIMEOUT_MS)

  afterAll(async () => {
    await browser?.close()
  })

  it(
    "records a trusted allowlisted key on the body and allows bare body or html without a ref",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
        expect(await isPageKey(page, press("Escape", "html"), undefined)).toBe(true)
        expect(await isPageKey(page, press("Escape", "body"), "e7")).toBe(false)
        // Tab moves focus after keydown, yet the stored page key still qualifies.
        await page.keyboard.press("Tab")
        expect(await isPageKey(page, press("Tab", "body"), undefined)).toBe(true)
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "requires a ref for a raw text selector and matches the body's Playwright ref",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.evaluate((ref: string) => {
          const body = document.body as unknown as { _ariaRef?: { ref: string } }
          body._ariaRef = { ref }
        }, "e7")
        await page.keyboard.press("Escape")
        // The text is never looked up; only the raw selector shape and ref are checked.
        const text = 'internal:text="not on this page"i'
        expect(await isPageKey(page, press("Escape", text), "e7")).toBe(true)
        expect(await isPageKey(page, press("Escape", text), "e8")).toBe(false)
        expect(await isPageKey(page, press("Escape", text), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body"), "e7")).toBe(true)
        expect(await isPageKey(page, press("Escape", "body"), "e8")).toBe(false)
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
        expect(await isPageKey(page, press("Escape", "html"), "e7")).toBe(true)
        expect(await isPageKey(page, press("Escape", "html"), "e8")).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "treats the stored page key as stale after three seconds",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
        await new Promise<void>((resolve) => setTimeout(resolve, 3_100))
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "ignores an untrusted dispatched keydown",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.evaluate(() => {
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
        })
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "rejects a focused div or input, contenteditable body and designMode",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.locator("#zone").focus()
        expect(await page.evaluate(() => document.activeElement?.id)).toBe("zone")
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
        await page.locator("#field").focus()
        expect(await page.evaluate(() => document.activeElement?.id)).toBe("field")
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
      await withPage(active, EDITABLE_PAGE, async (page) => {
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.evaluate(() => {
          document.designMode = "on"
        })
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "clears the stored key on another key and rejects modified page keys",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page) => {
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
        await page.keyboard.press("x")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(false)
        expect(await isPageKey(page, press("x", "body"), undefined)).toBe(false)
        // Shift is allowed, Ctrl is not.
        await page.keyboard.press("Shift+Escape")
        expect(await isPageKey(page, press("Escape", "body", 8), undefined)).toBe(true)
        await page.keyboard.press("Control+Escape")
        expect(await isPageKey(page, press("Escape", "body", 2), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "rejects other actions, keys, modifiers, selectors and closed pages",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      await withPage(active, PLAIN_PAGE, async (page, pageContext) => {
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, { name: "click", selector: "body", key: "Escape" }, undefined)).toBe(false)
        expect(await isPageKey(page, { name: "press", key: "Escape" }, undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body > p"), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body >> nth=0"), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", 'internal:text="Page text"i >> nth=0'), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", 'iframe >> internal:text="Page text"i'), "e1")).toBe(false)
        expect(
          await isPageKey(
            page,
            press("Escape", 'internal:text="Page text"i >> internal:control=enter-frame >> internal:text="Inner"i'),
            "e1",
          ),
        ).toBe(false)
        expect(await isPageKey(page, press("Escape", "body", 1), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body", 2), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body", 4), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body", 16), undefined)).toBe(false)
        expect(await isPageKey(page, press("Enter", "body"), undefined)).toBe(false)
        expect(await isPageKey(page, press("Space", "body"), undefined)).toBe(false)
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
        const closed = await pageContext.newPage()
        await closed.close()
        expect(await isPageKey(closed, press("Escape", "body"), undefined)).toBe(false)
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "installs through the context init script for a new main-frame document",
    async (context) => {
      if (browser === undefined) return context.skip()
      const active = browser
      const pageContext = await active.newContext()
      try {
        await installPageKeyObserver(pageContext)
        const page = await pageContext.newPage()
        await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(PLAIN_PAGE)}`)
        await page.keyboard.press("Escape")
        expect(await isPageKey(page, press("Escape", "body"), undefined)).toBe(true)
      } finally {
        await pageContext.close()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
