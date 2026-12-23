// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { chromium, type Browser, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { createSecretMasker } from "../../secret_masker"
import { capturePage } from "../capture"
import { PageTracker } from "../page_tracker"
import { runBrowserStep, type BrowserStepOutcome } from "../step"

vi.hoisted(() => {
  process.env["FORCE_COLOR"] = "1"
})

const KEY = `-----BEGIN FAKE KEY-----\n${Array.from({ length: 40 }, (_, i) => `m26fake${i}`.padEnd(64, "Q")).join("\n")}\n-----END FAKE KEY-----\n`
const COLORED_MULTI_LINE = "m26typed\n\u001b[22mpart"
const AT = { kind: "css", value: "#a" }
const FIELD = "<input id=a disabled>"

let channel: BrowserChannel | undefined
let browser: Browser | undefined
let page: Page
let pages: PageTracker | undefined

beforeAll(async () => {
  channel = await findTestBrowser()
  if (channel === undefined) return
  browser = await chromium.launch({ headless: true, ...(channel === "chromium" ? {} : { channel }) })
  page = await browser.newPage()
  pages = new PageTracker(page)
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await browser?.close()
})

describe("typed values", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  beforeEach(({ skip }) => {
    if (browser === undefined) skip()
  })

  async function step(html: string, config: object, secret = ""): Promise<BrowserStepOutcome> {
    await page.setContent(html)
    const known = new Set([secret])
    if (pages === undefined) throw new Error("browser is not ready")
    return await runBrowserStep(pages, { timeoutMs: 400, ...config } as BrowserNodeData, {
      resolve: (text) => text.replaceAll("{{secrets.X}}", () => secret),
      assertHostAllowed: () => undefined,
      maskValue: (value) => void known.add(value),
      mask: (text) => createSecretMasker(known)(text),
      regexTest: async () => true,
      setVariable: () => undefined,
    })
  }

  it("a failed fill hides a coloured multi-line secret", async () => {
    const { result } = await step(FIELD, { action: "fill", locator: AT, value: "{{secrets.X}}" }, COLORED_MULTI_LINE)
    expect(result.detail).toContain('fill("<SECRET>")')
    expect(result.detail).toContain("element is not enabled")
    expect(result.detail).not.toContain("m26typed")
  })

  it("a short password literal is hidden", async () => {
    const { result } = await step("<input id=a type=password disabled>", { action: "fill", locator: AT, value: "abc" })
    expect(result.detail).toContain('fill("<SECRET>")')
    expect(result.detail).not.toContain('fill("abc")')
  })

  it("an ordinary value is still shown", async () => {
    const { result } = await step(FIELD, { action: "fill", locator: AT, value: "ordinary value" })
    expect(result.detail).toContain('fill("ordinary value")')
  })

  it("masks a value before cutting it at the detail cap", async () => {
    const secret = "m26cap-0123456789-0123456789-secret"
    for (let pad = 0; pad < 40; pad += 10) {
      const { result } = await step(FIELD, { action: "fill", locator: AT, value: "w".repeat(1830 + pad) + secret }, secret)
      expect(result.detail).toMatch(/…$/)
      expect(result.detail).not.toContain("m26cap")
    }
  })

  it("hides a multi-line secret in a passing step's ARIA snapshot", async () => {
    const { passed } = await step("<textarea id=a></textarea>", { action: "fill", locator: AT, value: "{{secrets.X}}" }, KEY)
    expect(passed).toBe(true)
    const { ariaSnapshot } = await capturePage(page, [KEY], { screenshot: false })
    expect(ariaSnapshot).toBe('- textbox: "<SECRET>"')
  })
})
