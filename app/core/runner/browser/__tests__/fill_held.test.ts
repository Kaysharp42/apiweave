import type { Browser, Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { launchChannel } from "../launch_channel"
import { PageTracker } from "../page_tracker"
import { runBrowserStep, type BrowserStepContext } from "../step"

const VALUE = "zq-Secret-31/12"
let browser: Browser | undefined

beforeAll(async () => {
  const channel = await findTestBrowser()
  if (channel !== undefined) browser = await launchChannel(channel, { headless: true })
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await browser?.close()
})

const context = (assertHostAllowed: () => void): BrowserStepContext => ({
  resolve: (text) => text.replace("{{secrets.KEY}}", VALUE),
  assertHostAllowed,
  maskValue: () => undefined,
  mask: (text) => text,
  regexTest: async () => true,
  setVariable: () => undefined,
})

const SPACE = '<div style="height:3000px"></div>'

/** Moves the test id from the held field to its successor once the step has scrolled and holds the first. */
const handOver = (page: Page): (() => void) => () => {
  void page.evaluate(() => {
    document.querySelector("#a")?.removeAttribute("data-testid")
    document.querySelector("#b")?.setAttribute("data-testid", "f")
  })
}

describe("a secret fill after scrolling", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it.for([
    ["text", "date", true],
    ["date", "text", false],
  ] as const)("asks and types into the held %s field, not the %s field that took its place", async ([held, successor, passes], test) => {
    if (browser === undefined) return test.skip()
    const page = await browser.newPage()
    try {
      await page.setContent(`${SPACE}<input id="a" data-testid="f" type="${held}"><input id="b" type="${successor}">${SPACE}`)
      const outcome = await runBrowserStep(
        new PageTracker(page),
        { action: "fill", locator: { kind: "testId", value: "f" }, value: "{{secrets.KEY}}", scrollTo: 0.5, timeoutMs: 3_000 },
        context(handOver(page)),
      )

      expect(outcome.passed).toBe(passes)
      await expect(page.locator("#a").inputValue()).resolves.toBe(passes ? VALUE : "")
      await expect(page.locator("#b").inputValue()).resolves.toBe("")
      if (!passes) expect(outcome.error).toContain("the field cannot hold this value")
      expect(JSON.stringify(outcome)).not.toContain(VALUE)
    } finally {
      await page.close()
    }
  })
})
