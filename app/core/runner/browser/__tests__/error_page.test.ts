// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Browser, BrowserContext, Locator, Page } from "playwright-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { capturePage } from "../capture"
import { ERROR_PAGE_TEXT, inOpenedPage, installErrorPage, isErrorPageRefusal, registerErrorPageCheck, unlessErrorPage } from "../error_page"
import { launchChannel } from "../launch_channel"
import { buildLocator } from "../locator"
import { PageTracker } from "../page_tracker"
import { BrowserRecording } from "../recording"
import { runBrowserStep, type BrowserStepContext, type BrowserStepOutcome } from "../step"
import { waitForRecordingMode } from "./support/recording_mode"

const MARKER = "m25-fake-ep"
const NOT_OPENED = "the browser could not open the page or frame it belongs to"
const ENTER = " >> internal:control=enter-frame >> "
const H: BrowserLocator = { kind: "css", value: "#h" }

let channel: BrowserChannel | undefined
let server: Server
let port = 0
let deadPort = 0
let base = ""
let browser: Browser
let context: BrowserContext
let page: Page
let pages: PageTracker

const stepContext: BrowserStepContext = {
  resolve: (text) => text,
  assertHostAllowed: () => undefined,
  maskValue: () => undefined,
  mask: (text) => text,
  regexTest: async () => true,
  setVariable: () => undefined,
}

/** An address whose error page shows the whole of it, with a login only where a browser accepts one: not in a frame. */
function broken(name: string, login = true): string {
  return `http://${login ? `${MARKER}-user:${MARKER}-pass@` : ""}127.0.0.1:${deadPort}/broken/${MARKER}-${name}?token=${MARKER}-query`
}

const PAGES: Readonly<Record<string, () => string>> = {
  "/site": () => '<title>Site</title><h1 id="h">ready</h1><p id="tis">\'Tis the season</p>',
  "/empty": () => "<title>Empty</title><p>nothing here</p>",
  "/frame": () => `<title>Site</title><iframe id="f" src="${broken("frame", false)}"></iframe>`,
  // `localhost` is another site than 127.0.0.1, so Chromium gives the frame a process of its own.
  // Five of them, because how far the browser's page has got when the script arrives varies.
  "/blocked": () => `<title>Site</title><h1 id="h">ready</h1><iframe id="f" src="http://localhost:${port}/refuses-frames"></iframe>${`<iframe src="http://localhost:${port}/refuses-frames"></iframe>`.repeat(4)}`,
  "/record": () => `<button id="go" onclick="location.href='${broken("record")}'">Go</button>`,
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    if (path.startsWith("/broken/")) return void response.writeHead(200, { "x-big": "a".repeat(400_000) }).end()
    response
      .writeHead(200, { "content-type": "text/html", ...(path === "/refuses-frames" ? { "x-frame-options": "DENY" } : {}) })
      .end(PAGES[path]?.() ?? "framed")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  port = (server.address() as AddressInfo).port
  base = `http://127.0.0.1:${port}`
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
  deadPort = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(async ({ skip }) => {
  if (channel === undefined) {
    skip()
    return
  }
  browser = await launchChannel(channel, { headless: true })
  context = await browser.newContext({ viewport: { width: 800, height: 400 } })
  await installErrorPage(context)
  page = await context.newPage()
  pages = new PageTracker(page)
}, BROWSER_TEST_TIMEOUT_MS)

afterEach(async () => {
  vi.restoreAllMocks()
  await browser?.close().catch(() => undefined)
})

function run(config: BrowserNodeData): Promise<BrowserStepOutcome> {
  return runBrowserStep(pages, { timeoutMs: 500, ...config }, stepContext)
}

function hidden(locator: BrowserLocator): Promise<BrowserStepOutcome> {
  return run({ action: "expect-visible", visible: false, locator })
}

async function openBroken(target: Page = page, name = "main"): Promise<void> {
  await target.goto(broken(name)).catch(() => undefined)
  if (channel === "firefox") {
    await expect.poll(() => target.evaluate(() => /^about:neterror\b/.test(document.documentURI)).catch(() => false), { timeout: 5_000 }).toBe(true)
  } else {
    await target.waitForURL(/^chrome-error:/)
  }
  // Wait for the replacement document to be live before a timed step runs on it; `untouched` has no replacement script.
  if (target === page) await target.getByText(ERROR_PAGE_TEXT).waitFor({ timeout: 5_000 })
}

describe("the browser's own error page", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it("is replaced by a sentence that quotes no address, in the page and in a frame", async () => {
    const shot = async (target: Page, name: string): Promise<string> => {
      await openBroken(target, name)
      await target.waitForTimeout(200)
      return (await capturePage(target, [])).screenshot!.toString("base64")
    }
    const ownShot = async (name: string, host: string): Promise<string> => {
      const context = await browser.newContext({ viewport: { width: 800, height: 400 } })
      const target = await context.newPage()
      try {
        const address = `http://${host}:${deadPort}/broken/${MARKER}-${name}?token=${MARKER}-query`
        await target.goto(address).catch(() => undefined)
        if (channel === "firefox") {
          await expect.poll(() => target.evaluate(() => /^about:neterror\b/.test(document.documentURI)).catch(() => false), { timeout: 5_000 }).toBe(true)
        } else {
          await target.waitForURL(/^chrome-error:/)
        }
        await target.waitForTimeout(200)
        return (await capturePage(target, [])).screenshot!.toString("base64")
      } finally {
        await context.close().catch(() => undefined)
      }
    }
    // A full browser's own error page names the host it failed at, so two
    // failed pages on different hosts differ until the replacement replaces
    // them. The headless shell's own error page is empty and proves nothing.
    if (channel !== "chromium") expect(await ownShot("one", "127.0.0.1")).not.toBe(await ownShot("two", "localhost"))
    expect(await shot(page, "one")).toBe(await shot(page, "two"))

    expect((await capturePage(page, [])).ariaSnapshot).toBe(`- text: ${ERROR_PAGE_TEXT}`)
    expect(await page.content()).not.toContain(MARKER)
    await page.goto(`${base}/frame`)
    const frame = page.frames()[1]!
    const frameContent = await Promise.race([
      frame.content().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
    ])
    // In Firefox a frame that failed to load stays silent; if it answers, it
    // shows the replacement and never the address.
    if (frameContent !== null) expect(frameContent).toBe(`<html><body>${ERROR_PAGE_TEXT}</body></html>`)
  })

  it("has nothing a step can read, check or act on", async () => {
    await openBroken()
    const root: BrowserLocator = { kind: "css", value: ":root" }
    for (const config of [
      { action: "extract", from: "text", locator: root, variable: "v" },
      { action: "extract", from: "title", variable: "v" },
      { action: "extract", from: "url", variable: "v" },
      { action: "expect-url", url: "chrome-error" },
      { action: "expect-visible", locator: root },
      { action: "click", locator: root },
    ] satisfies BrowserNodeData[]) {
      const outcome = await run(config)
      expect(outcome.passed, JSON.stringify(config)).toBe(false)
      expect(JSON.stringify(outcome)).not.toMatch(/m25-fake|apiweave-page/)
    }
    const mistyped = await run({ action: "click", locator: { kind: "css", value: "div[" } })
    expect(mistyped.passed).toBe(false)
    expect(JSON.stringify(mistyped)).not.toContain("apiweave-page")
  })

  it("passes nothing in a cross-site frame whose response refuses to be embedded", async () => {
    await page.goto(`${base}/blocked`)
    const inFrame = (value: string): BrowserLocator => ({ frame: "#f", kind: "css", value })
    const hiddenOutcome = await hidden(inFrame("#h"))
    expect(hiddenOutcome.passed).toBe(false)
    if (channel !== "firefox") expect(hiddenOutcome.error).toContain(NOT_OPENED)
    expect((await run({ action: "expect-text", locator: inFrame("body"), text: "refused" })).passed).toBe(false)
    expect((await run({ action: "press", locator: inFrame("body"), key: "a" })).passed).toBe(false)
    for (const frame of page.frames().slice(1)) {
      const text = await Promise.race([
        frame.locator("body").innerText().catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500)),
      ])
      if (text !== null) expect(text).toBe(ERROR_PAGE_TEXT)
    }
    // The frame is not on the way to this one.
    expect((await hidden({ kind: "css", value: "#missing" })).passed).toBe(true)
  })

  it("does not match has filters, also inside within", async () => {
    await registerErrorPageCheck()
    await openBroken()
    const locators: BrowserLocator[] = [
      { kind: "css", value: "body", has: [{ text: ERROR_PAGE_TEXT }] },
      { kind: "role", role: "button", within: { kind: "css", value: "body", has: [{ text: ERROR_PAGE_TEXT }] } },
    ]
    for (const locator of locators) {
      const identity = (text: string): string => text
      await expect(buildLocator(inOpenedPage(page), locator, identity).count(), JSON.stringify(locator)).resolves.toBe(0)
      let refused = false
      try {
        await buildLocator(unlessErrorPage(page), locator, identity).count()
      } catch (error) {
        refused = isErrorPageRefusal(error)
      }
      expect(refused, JSON.stringify(locator)).toBe(true)
      const gone = await hidden(locator)
      expect(gone.passed, JSON.stringify(locator)).toBe(false)
      expect(gone.error, JSON.stringify(locator)).toContain(NOT_OPENED)
    }
  })

  it("puts the check before the selector", async () => {
    await page.goto(`${base}/site`)
    const tis: BrowserLocator = { kind: "css", value: "text='Tis" }
    expect((await hidden(tis)).passed).toBe(false)
    expect((await run({ action: "expect-visible", locator: tis })).passed).toBe(true)
    await openBroken()
    expect((await hidden(tis)).error).toContain(NOT_OPENED)
    expect((await hidden({ kind: "css", value: "*css=#zz >> text=foo" })).error).toContain(NOT_OPENED)
  })

  it("is not taken for a page without the iframe a hidden check goes through", async () => {
    await openBroken()
    expect((await hidden({ ...H, frame: "#f" })).error).toContain(NOT_OPENED)
    expect((await hidden({ kind: "selector", value: `#f${ENTER}#h` })).error).toContain(NOT_OPENED)
    await page.goto(`${base}/frame`)
    await expect.poll(() => page.frames().length, { timeout: 5_000 }).toBe(2)
    const withinSilentFrame = await hidden({ kind: "css", value: "#h", within: { kind: "css", value: "body", frame: "#f" } })
    expect(withinSilentFrame.passed).toBe(false)
    if (channel !== "firefox") expect(withinSilentFrame.error).toContain(NOT_OPENED)
  })

  it.each([["the site", 0], ["the error page", 1]])("cannot arrive or leave between a hidden check and its verdict, starting on %s", async (_name, start) => {
    // The page changes before every wait, so a check that looks twice sees two different documents.
    let calls = start
    const prototype = Object.getPrototypeOf(page.locator("html")) as Locator
    const waitFor = prototype.waitFor
    vi.spyOn(prototype, "waitFor").mockImplementation(async function (this: Locator, options) {
      if (calls++ % 2 === 0) await page.goto(`${base}/site`)
      else await openBroken()
      return waitFor.call(this, options)
    })
    const outcome = await runBrowserStep(pages, { action: "expect-visible", visible: false, locator: H, timeoutMs: 1_500 }, stepContext)
    expect(outcome.passed).toBe(false)
  })

  it("is waited out by a read and by a hidden check", async () => {
    await openBroken()
    const read = runBrowserStep(pages, { action: "expect-text", locator: H, text: "ready", timeoutMs: 5_000 }, stepContext)
    await page.waitForTimeout(150)
    await page.goto(`${base}/site`)
    expect((await read).error).toBeUndefined()

    await openBroken()
    const gone = runBrowserStep(pages, { action: "expect-visible", visible: false, locator: H, timeoutMs: 5_000 }, stepContext)
    await page.waitForTimeout(150)
    await page.goto(`${base}/empty`)
    expect((await gone).error).toBeUndefined()
  })

  it("is not blamed when `frame` names something that is not an iframe", async () => {
    await page.goto(`${base}/site`)
    expect((await hidden({ kind: "css", value: "b", frame: "#h" })).error).toBe(
      "Browser step: locator('#h').contentFrame().locator('b') could not be checked: what it names as an iframe is not one",
    )
  })

  it("puts no address in a recording that meets it", async () => {
    const seen: unknown[] = []
    const recording = await BrowserRecording.start({
      values: { env: {}, secrets: {} },
      takenSecretNames: new Set<string>(),
      newStepId: () => `step-${seen.length}`,
      listener: { step: (step) => seen.push(step), warning: (warning) => seen.push(warning), ended: () => undefined },
      throttleMs: 20,
      launch: { headless: true, channel: channel! },
      startUrl: `${base}/record`,
    })
    try {
      const recorded = recording.page!
      await waitForRecordingMode(recorded, 5_000)
      await recorded.locator("#go").click()
      await recorded.getByText(ERROR_PAGE_TEXT).waitFor({ timeout: 5_000 })
      if (channel !== "firefox") await recorded.waitForURL(/^chrome-error:/)
    } finally {
      await recording.stop()
    }
    expect(seen.length).toBeGreaterThan(0)
    expect(JSON.stringify(seen)).not.toContain(MARKER)
  })

  it("stores about:neterror instead of a failed page's address in Firefox", async (context) => {
    if (channel !== "firefox") context.skip()
    await openBroken()
    const outcome = await run({ action: "expect-visible", locator: H })
    expect(outcome.passed).toBe(false)
    expect(outcome.result.url).toBe("about:neterror")
    expect(JSON.stringify(outcome)).not.toContain(MARKER)
  })
})
