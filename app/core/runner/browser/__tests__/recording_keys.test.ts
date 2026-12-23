import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { firefox, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { buildLocator } from "../locator"
import { BrowserRecording } from "../recording"
import { BrowserSession } from "../session"
import { DEFAULT_STEP_TIMEOUT_MS, runBrowserStep, type BrowserStepContext } from "../step"
import { waitForRecordingMode } from "./support/recording_mode"

const WAIT_MS = 5_000
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
type PressConfig = Extract<BrowserNodeData, { action: "press" }>

const FIXTURE_MODES = ["body", "empty", "input", "focusdiv", "cebody", "iframe"] as const
type FixtureMode = (typeof FIXTURE_MODES)[number]

function isFixtureMode(value: string | null): value is FixtureMode {
  return value !== null && (FIXTURE_MODES as readonly string[]).includes(value)
}

/** Long multi-element body copy. Variant is at the start so a recorded text locator never matches another variant. */
function bodyContent(variant: string): string {
  return (
    `<h1>Order review ${variant}</h1>` +
    `<p>First paragraph ${variant} with several ordinary words so the page body text spans multiple elements and is much longer than a short name.</p>` +
    `<ul><li>Line item alpha ${variant}</li><li>Line item beta ${variant}</li><li>Line item gamma ${variant}</li></ul>` +
    `<p>Second paragraph ${variant} adds even more prose to keep the body text long enough for the recorder to shorten it.</p>`
  )
}

const ESCAPE_HANDLER = `(() => {
  let escapes = 0
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return
    escapes += 1
    document.body.dataset.escapes = String(escapes)
    document.body.dataset.closed = "yes"
    document.body.innerHTML = '<h1>Closed after Escape</h1><p>The review text is gone.</p>'
    const input = document.createElement("input")
    input.id = "after"
    input.setAttribute("aria-label", "Closed input")
    document.body.appendChild(input)
    input.focus()
  })
})()`

const PAGE_STYLE = `body{margin:0}h1,p,ul{margin:8px 16px;font:16px/1.3 sans-serif;width:640px}`

const INNER_FRAME = `<!doctype html><meta charset="utf-8"><title>Keys inner</title><button>Ping</button>`

function fixturePage(mode: FixtureMode, variant: string): string {
  switch (mode) {
    case "body":
      return `<!doctype html><meta charset="utf-8"><title>Keys body</title><style>${PAGE_STYLE}</style>${bodyContent(variant)}<script>${ESCAPE_HANDLER}</script>`
    case "empty":
      return `<!doctype html><meta charset="utf-8"><title>Keys empty</title>`
    case "input":
      return `<!doctype html><meta charset="utf-8"><title>Keys input</title><label for="query">Query</label><input id="query">`
    case "focusdiv":
      return `<!doctype html><meta charset="utf-8"><title>Keys focusable div</title><style>${PAGE_STYLE}#panel{display:block;margin:16px}</style><div id="panel" tabindex="0">${bodyContent(variant)}</div>`
    case "cebody":
      return `<!doctype html><meta charset="utf-8"><title>Keys editable body</title><style>${PAGE_STYLE}</style><body contenteditable="true">${bodyContent(variant)}</body>`
    case "iframe":
      return `<!doctype html><meta charset="utf-8"><title>Keys frame</title><iframe title="Inner" src="/frame-inner" style="width:320px;height:80px"></iframe>`
  }
}

let channel: BrowserChannel | undefined
let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (url.pathname === "/frame-inner") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(INNER_FRAME)
      return
    }
    if (url.pathname !== "/keys") {
      response.writeHead(404).end()
      return
    }
    const mode = url.searchParams.get("mode")
    if (!isFixtureMode(mode)) {
      response.writeHead(404).end()
      return
    }
    const variant = url.searchParams.get("text") ?? "record"
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fixturePage(mode, variant))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function fixtureUrl(mode: FixtureMode, variant: string): string {
  return `${base}/keys?mode=${encodeURIComponent(mode)}&text=${encodeURIComponent(variant)}`
}

function finalConfigs(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of steps) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

function pressConfigs(steps: readonly RecordedBrowserStep[]): PressConfig[] {
  return finalConfigs(steps).filter((config): config is PressConfig => config.action === "press")
}

function receivedPress(steps: readonly RecordedBrowserStep[]): PressConfig {
  const presses = pressConfigs(steps)
  expect(presses).toHaveLength(1)
  const [press] = presses
  if (press === undefined) throw new Error("the recording emitted no press step")
  return press
}

async function waitForPress(steps: readonly RecordedBrowserStep[]): Promise<void> {
  await expect.poll(() => pressConfigs(steps).length, { timeout: WAIT_MS }).toBe(1)
}

async function capture(
  engine: Engine,
  path: string,
  drive: (page: Page, steps: RecordedBrowserStep[], warnings: string[]) => Promise<void>,
): Promise<{ steps: RecordedBrowserStep[]; warnings: string[] }> {
  const steps: RecordedBrowserStep[] = []
  const warnings: string[] = []
  let next = 0
  const options = {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `m12-${engine}-${++next}`,
    listener: {
      step: (step: RecordedBrowserStep) => {
        steps.push(step)
      },
      warning: (warning: string) => {
        warnings.push(warning)
      },
      ended: () => undefined,
    },
    throttleMs: 20,
  }
  let recording: BrowserRecording
  let page: Page
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    recording = await BrowserRecording.start({ launch: { headless: true, channel }, startUrl: path, ...options })
    const opened = recording.page
    if (opened === null) throw new Error("BrowserRecording started without a page")
    page = opened
  } else {
    const browser = await firefox.launch({ headless: true })
    try {
      page = await browser.newPage()
      await page.goto(path, { waitUntil: "load" })
      recording = await BrowserRecording.attach(page, options)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
  try {
    // Wait until the recorder's input mode is applied; a key pressed earlier may be missed.
    await waitForRecordingMode(page, WAIT_MS)
    await drive(page, steps, warnings)
  } finally {
    await recording.stop()
  }
  return { steps, warnings }
}

interface EscapeState {
  readonly closed: string | null
  readonly escapes: string | null
  readonly focused: string | null
}

async function readEscapeState(page: Page): Promise<EscapeState> {
  return page.evaluate(() => ({
    closed: document.body.getAttribute("data-closed"),
    escapes: document.body.getAttribute("data-escapes"),
    focused: document.activeElement instanceof HTMLElement ? document.activeElement.id || null : null,
  }))
}

interface ReplayResult {
  readonly error: string | undefined
  readonly state: EscapeState
  readonly initialText: string
}

function replayContext(): BrowserStepContext {
  return {
    resolve: (text) => text,
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async (pattern, text) => new RegExp(pattern).test(text),
    setVariable: () => undefined,
  }
}

/** Apply a recorded press on a fresh page with different text. Chromium runs the real step; Firefox uses isolated keyboard until M3. */
async function replayPressInFreshPage(engine: Engine, press: PressConfig, variant: string): Promise<ReplayResult> {
  const url = fixtureUrl("body", variant)
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    const session = new BrowserSession({ headless: true, channel })
    try {
      return await session.run(async (page) => {
        await page.goto(url, { waitUntil: "load" })
        const initialText = await page.locator("body").innerText()
        const outcome = await runBrowserStep(page, press, replayContext())
        return { error: outcome.error, state: await readEscapeState(page), initialText }
      })
    } finally {
      await session.close()
    }
  }
  const browser = await firefox.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(url, { waitUntil: "load" })
    const initialText = await page.locator("body").innerText()
    let error: string | undefined
    try {
      if (press.locator === undefined) await page.keyboard.press(press.key)
      else await buildLocator(page, press.locator, (text) => text).press(press.key, { timeout: press.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS })
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
    return { error, state: await readEscapeState(page), initialText }
  } finally {
    await browser.close().catch(() => undefined)
  }
}

function serializePress(press: PressConfig): PressConfig {
  const parsed = BrowserNodeDataSchema.parse(JSON.parse(JSON.stringify(press)) as unknown)
  if (parsed.action !== "press") throw new Error(`expected a press step after serialization, got ${parsed.action}`)
  return parsed
}

function expectBlankPoint(page: Page): Promise<string | undefined> {
  return page.evaluate(() => document.elementFromPoint(500, 450)?.tagName)
}

function expectTextTargeted(press: PressConfig): void {
  expect(press.locator).toBeDefined()
  if (press.locator === undefined) return
  expect(press.locator).toEqual({ kind: "text", value: expect.stringContaining("Order review record") })
}

describe.each(ENGINES)("%s recording keys", (engine) => {
  beforeEach(({ skip }) => { if (engine === "chromium" && channel === undefined) skip() })

  it(
    "records a page-level Escape as a locator-less press and replays it in a fresh page with different text",
    async () => {
      let recordedInitialText = ""
      const { steps, warnings } = await capture(engine, fixtureUrl("body", "record"), async (page, steps) => {
        recordedInitialText = await page.locator("body").innerText()
        expect(["BODY", "HTML"]).toContain(await expectBlankPoint(page))
        await page.mouse.click(500, 450)
        await page.keyboard.press("Escape")
        await expect.poll(async () => (await readEscapeState(page)).closed, { timeout: WAIT_MS }).toBe("yes")
        await waitForPress(steps)
        const handled = await readEscapeState(page)
        expect(handled).toEqual({ closed: "yes", escapes: "1", focused: "after" })
        expect(await page.locator("body").innerText()).not.toContain("Order review record")
      })
      expect(warnings).toEqual([])
      expect(recordedInitialText).toContain("Order review record")
      const press = receivedPress(steps)
      expect.soft("locator" in press).toBe(false)
      expect.soft(press).toEqual({ action: "press", key: "Escape" })
      const wire = JSON.stringify(press)
      expect.soft(wire).not.toContain("Order review")
      const serialized = serializePress(press)
      expect.soft(serialized).toEqual(press)
      const replay = await replayPressInFreshPage(engine, serialized, "fresh")
      expect.soft(replay.error).toBeUndefined()
      expect.soft(replay.initialText).toContain("fresh")
      expect.soft(replay.initialText).not.toBe(recordedInitialText)
      expect.soft(replay.initialText).not.toContain("Order review record")
      expect.soft(replay.state).toEqual({ closed: "yes", escapes: "1", focused: "after" })
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "converts a literal empty-body press with no ref into a locator-less press",
    async () => {
      const { steps, warnings } = await capture(engine, fixtureUrl("empty", "record"), async (page, steps) => {
        expect(["BODY", "HTML"]).toContain(await expectBlankPoint(page))
        await page.mouse.click(500, 450)
        await page.keyboard.press("Escape")
        await waitForPress(steps)
      })
      expect(warnings).toEqual([])
      expect(receivedPress(steps)).toEqual({ action: "press", key: "Escape" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a press on a focused input targeted",
    async () => {
      const { steps } = await capture(engine, fixtureUrl("input", "record"), async (page, steps) => {
        await page.locator("#query").click()
        await page.keyboard.press("Escape")
        await waitForPress(steps)
      })
      expect(receivedPress(steps)).toEqual({
        action: "press",
        key: "Escape",
        locator: { kind: "role", role: "textbox", name: "Query" },
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a press on a focusable div holding all body text targeted",
    async () => {
      const { steps } = await capture(engine, fixtureUrl("focusdiv", "record"), async (page, steps) => {
        await page.locator("#panel").click()
        await page.keyboard.press("Escape")
        await waitForPress(steps)
      })
      expectTextTargeted(receivedPress(steps))
      expect(receivedPress(steps).key).toBe("Escape")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a press on a contenteditable body targeted",
    async () => {
      const { steps } = await capture(engine, fixtureUrl("cebody", "record"), async (page, steps) => {
        expect(["BODY", "HTML"]).toContain(await expectBlankPoint(page))
        await page.mouse.click(500, 450)
        await page.keyboard.press("Escape")
        await waitForPress(steps)
      })
      expectTextTargeted(receivedPress(steps))
      expect(receivedPress(steps).key).toBe("Escape")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps an iframe press targeted to the frame",
    async () => {
      const { steps } = await capture(engine, fixtureUrl("iframe", "record"), async (page, steps) => {
        await page.frameLocator("iframe").getByRole("button", { name: "Ping" }).click()
        await page.keyboard.press("Escape")
        await waitForPress(steps)
      })
      const press = receivedPress(steps)
      expect(press.key).toBe("Escape")
      const locator: BrowserLocator | undefined = press.locator
      expect(locator).toEqual({
        kind: "role",
        role: "button",
        name: "Ping",
        frame: 'iframe[title="Inner"]',
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps ctrl+a on the body targeted",
    async () => {
      const { steps } = await capture(engine, fixtureUrl("body", "record"), async (page, steps) => {
        expect(["BODY", "HTML"]).toContain(await expectBlankPoint(page))
        await page.mouse.click(500, 450)
        await page.keyboard.press("Control+A")
        await waitForPress(steps)
      })
      const press = receivedPress(steps)
      expect(press.key).toBe("ControlOrMeta+A")
      expectTextTargeted(press)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
