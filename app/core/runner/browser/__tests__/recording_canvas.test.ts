import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { firefox, type Browser, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording } from "../recording"
import { CLICK_POSITION_REASON } from "../recorded"
import { BrowserSession, PAGE_VIEWPORT } from "../session"
import { DEFAULT_STEP_TIMEOUT_MS, perform, runBrowserStep, type BrowserStepContext } from "../step"
import { waitForRecordingMode } from "./support/recording_mode"

const TEST_ID = "pad"
const BUTTON_ID = "plain"
const CLICK = { x: 20, y: 50 } as const
const CENTRE = { x: 100, y: 50 } as const
const WAIT_MS = 5_000
const REFUSED_CLICK_WARNING = "The canvas click could not be measured. Re-record it before running this workflow."
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
type ClickConfig = Extract<BrowserNodeData, { action: "click" }>
type NeedsReviewConfig = Extract<BrowserNodeData, { action: "needs-review" }>

interface ClickLog {
  readonly run: string
  readonly offsetX: number
  readonly offsetY: number
  readonly zone: string
}

interface RecordedClicks {
  readonly base: ClickConfig
  readonly grow: ClickConfig
  readonly rotated: NeedsReviewConfig
  readonly button: ClickConfig
  readonly warnings: readonly string[]
}

interface ReplayResult {
  readonly passed: boolean
  readonly error: string | undefined
  readonly domClicks: number
}

function clickPage(targetId: string, body: string, zone: string, after = ""): string {
  return `<!doctype html><meta charset="utf-8"><title>Page</title>
<style>body{margin:0}.frame{display:inline-block}</style>${body}<output data-testid="clicks">0</output>
<script>
(() => {
  const run = new URLSearchParams(location.search).get("run") ?? "none"
  const target = document.querySelector('[data-testid="${targetId}"]')
  const output = document.querySelector('[data-testid="clicks"]')
  const log = (params) => void fetch("/log?" + new URLSearchParams({ run, ...params }).toString()).catch(() => undefined)
  target.addEventListener("click", (event) => {
    const offsetX = event.offsetX
    output.textContent = String(Number(output.textContent) + 1)
    log({ offsetX: String(offsetX), offsetY: String(event.offsetY), zone: ${zone} })
    ${after}
  })
})()
</script>`
}

function canvasPage(options: { frame?: string; style?: string; grow?: boolean; div?: boolean } = {}): string {
  const element = options.div === true ? "div" : "canvas"
  const style = options.style ?? "width:200px;height:100px"
  const attrs = element === "canvas" ? `width="200" height="100" style="display:block;${style}"` : `style="display:block;${style}"`
  const frame = options.frame === undefined ? "" : ` style="${options.frame}"`
  const after = options.grow === true ? 'target.style.width = "300px"' : ""
  return clickPage(TEST_ID, `<div class="frame"${frame}><${element} data-testid="${TEST_ID}" ${attrs}></${element}></div>`, 'offsetX < 80 ? "left" : "right"', after)
}

const PAGES: Readonly<Record<string, string>> = {
  "/canvas": canvasPage(),
  "/canvas-bordered": canvasPage({ style: "width:200px;height:100px;border:10px solid #111" }),
  "/canvas-half": canvasPage({ style: "width:200.5px;height:100px" }),
  "/canvas-wider": canvasPage({ style: "width:300px;height:100px" }),
  "/canvas-fractional": canvasPage({ style: "width:200px;height:100px;margin-left:0.8px" }),
  "/canvas-scaled": canvasPage({ frame: "transform:scale(1.5);transform-origin:0 0" }),
  "/canvas-rotated": canvasPage({ frame: "transform:rotate(180deg)" }),
  "/canvas-zoomed": canvasPage({ frame: "zoom:2" }),
  "/canvas-swapped": canvasPage({ div: true }),
  "/canvas-grow": canvasPage({ grow: true }),
  "/button": clickPage(BUTTON_ID, `<button data-testid="${BUTTON_ID}">Ordinary</button>`, '"button"'),
}

let channel: BrowserChannel | undefined
let server: Server
let base: string
const clicks: ClickLog[] = []

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    if (path === "/log") {
      const query = new URL(request.url ?? "/", "http://127.0.0.1").searchParams
      clicks.push({
        run: query.get("run") ?? "",
        offsetX: Number(query.get("offsetX")),
        offsetY: Number(query.get("offsetY")),
        zone: query.get("zone") ?? "",
      })
      response.writeHead(204).end()
      return
    }
    const page = PAGES[path]
    if (page === undefined) response.writeHead(404).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function logsFor(run: string): ClickLog[] {
  return clicks.filter((entry) => entry.run === run)
}

async function waitForReplayLog(run: string): Promise<void> {
  await expect.poll(() => logsFor(run).length, { timeout: WAIT_MS }).toBe(1)
}

async function expectSuccess(result: ReplayResult, run: string): Promise<void> {
  if (result.passed !== true || result.domClicks !== 1 || result.error !== undefined) {
    throw new Error(
      `replay result mismatch: passed=${result.passed} domClicks=${result.domClicks} error=${result.error === undefined ? "none" : "present"}`,
    )
  }
  await waitForReplayLog(run)
}

function isClickConfig(config: BrowserNodeData): config is ClickConfig {
  return config.action === "click"
}

function isNeedsReviewConfig(config: BrowserNodeData): config is NeedsReviewConfig {
  return config.action === "needs-review"
}

function roundTrip(config: BrowserNodeData): BrowserNodeData {
  const parsed: unknown = JSON.parse(JSON.stringify(config))
  return BrowserNodeDataSchema.parse(parsed)
}

function withoutPosition(config: BrowserNodeData): BrowserNodeData {
  const raw: Record<string, unknown> = { ...config }
  delete raw["position"]
  return BrowserNodeDataSchema.parse(raw)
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

async function captureRecordedClicks(engine: Engine): Promise<RecordedClicks> {
  const received = new Map<string, RecordedBrowserStep>()
  const warnings: string[] = []
  let next = 0
  const options = {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `canvas-${engine}-${++next}`,
    listener: {
      step: (step: RecordedBrowserStep) => received.set(step.stepId, step),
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
    recording = await BrowserRecording.start({ launch: { headless: true, channel }, startUrl: `${base}/canvas?run=record-base-${engine}`, ...options })
    const opened = recording.page
    if (opened === null) throw new Error("BrowserRecording started without a page")
    page = opened
  } else {
    const browser = await firefox.launch({ headless: true })
    try {
      page = await browser.newPage({ viewport: PAGE_VIEWPORT })
      await page.goto(`${base}/canvas?run=record-base-${engine}`, { waitUntil: "load" })
      recording = await BrowserRecording.attach(page, options)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
  const configs = (): BrowserNodeData[] => [...received.values()].map((step) => step.config)
  const clickCount = (): number => configs().filter(isClickConfig).length
  const needsReviewCount = (): number => configs().filter(isNeedsReviewConfig).length
  const waitForClick = (count: number): Promise<void> =>
    vi.waitFor(
      () => {
        if (clickCount() < count) throw new Error(`waiting for click step ${count}`)
      },
      { timeout: WAIT_MS },
    )
  const waitForNeedsReview = (count: number): Promise<void> =>
    vi.waitFor(
      () => {
        if (needsReviewCount() < count) throw new Error(`waiting for needs-review step ${count}`)
      },
      { timeout: WAIT_MS },
    )
  const clickCanvas = async (): Promise<void> => {
    const box = await page.getByTestId(TEST_ID).boundingBox()
    if (box === null) throw new Error("canvas has no bounding box")
    await page.mouse.click(box.x + CLICK.x, box.y + CLICK.y)
  }
  // Wait until the recorder's input mode is applied in this document; input sent earlier may be missed.
  const recorderReady = (): Promise<void> => waitForRecordingMode(page, WAIT_MS)
  try {
    await recorderReady()
    await clickCanvas()
    await waitForClick(1)
    await page.goto(`${base}/canvas-grow?run=record-grow-${engine}`, { waitUntil: "load" })
    await recorderReady()
    await clickCanvas()
    await waitForClick(2)
    await page.goto(`${base}/canvas-rotated?run=record-rotated-${engine}`, { waitUntil: "load" })
    await recorderReady()
    await clickCanvas()
    await waitForNeedsReview(1)
    await page.goto(`${base}/button?run=record-button-${engine}`, { waitUntil: "load" })
    await recorderReady()
    await page.getByTestId(BUTTON_ID).click()
    await waitForClick(3)
  } finally {
    await recording.stop()
  }
  const recordedConfigs = configs()
  const clickSteps = recordedConfigs.filter(isClickConfig)
  const [baseClick, growClick, buttonClick] = clickSteps
  const needsReviewSteps = recordedConfigs.filter(isNeedsReviewConfig)
  const [rotatedClick] = needsReviewSteps
  if (
    clickSteps.length !== 3 ||
    needsReviewSteps.length !== 1 ||
    baseClick === undefined ||
    growClick === undefined ||
    rotatedClick === undefined ||
    buttonClick === undefined
  ) {
    throw new Error(`expected three click steps and one needs-review step, got ${clickSteps.length} and ${needsReviewSteps.length}`)
  }
  return { base: baseClick, grow: growClick, rotated: rotatedClick, button: buttonClick, warnings }
}

async function replayChromium(session: BrowserSession, fixturePath: string, run: string, config: BrowserNodeData): Promise<ReplayResult> {
  const ctx = replayContext()
  return session.run(async (page) => {
    const open = await runBrowserStep(page, BrowserNodeDataSchema.parse({ action: "navigate", url: `${base}${fixturePath}?run=${run}` }), ctx)
    if (open.error !== undefined) throw new Error(`navigate failed: ${open.error}`)
    const outcome = await runBrowserStep(page, config, ctx)
    const domClicks = Number((await page.getByTestId("clicks").textContent()) ?? "0")
    if (domClicks > 0) await waitForReplayLog(run)
    return { passed: outcome.passed, error: outcome.error, domClicks }
  })
}

async function replayFirefox(browser: Browser, fixturePath: string, run: string, config: BrowserNodeData): Promise<ReplayResult> {
  const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
  try {
    const page = await context.newPage()
    await page.goto(`${base}${fixturePath}?run=${run}`, { waitUntil: "load" })
    let passed = true
    let error: string | undefined
    try {
      await perform(page, config, replayContext(), config.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS)
    } catch (caught) {
      passed = false
      error = caught instanceof Error ? caught.message : String(caught)
    }
    const domClicks = Number((await page.getByTestId("clicks").textContent()) ?? "0")
    if (domClicks > 0) await waitForReplayLog(run)
    return { passed, error, domClicks }
  } finally {
    await context.close()
  }
}

const ACCEPTED_CASES = [
  ["a 10px border", "/canvas-bordered"],
  ["a +0.5px resize", "/canvas-half"],
] as const

const REFUSED_CASES: readonly (readonly [name: string, path: string, error: RegExp])[] = [
  ["resized to 300px", "/canvas-wider", /size changed since recording/],
  ["inside a scale(1.5) ancestor", "/canvas-scaled", /\(transformed\)/],
  ["inside a rotate(180deg) ancestor", "/canvas-rotated", /\(transformed\)/],
  ["inside a zoom:2 ancestor", "/canvas-zoomed", /\(zoomed\)/],
  ["at a fractional margin-left:0.8px origin", "/canvas-fractional", /\(size-unread\)/],
  ["swapped for a div with the same test id", "/canvas-swapped", /\(not-canvas\)/],
]

describe.each(ENGINES)("%s recording canvas position", (engine) => {
  let recorded: RecordedClicks
  let session: BrowserSession | undefined
  let firefoxBrowser: Browser | undefined

  beforeAll(async () => {
    if (engine === "chromium" && channel === undefined) return
    recorded = await captureRecordedClicks(engine)
    if (engine === "chromium") session = new BrowserSession({ headless: true, channel: channel! })
    else firefoxBrowser = await firefox.launch({ headless: true })
  }, BROWSER_TEST_TIMEOUT_MS)

  afterAll(async () => {
    await session?.close()
    await firefoxBrowser?.close()
  })

  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  const replay = (fixturePath: string, run: string, config: BrowserNodeData): Promise<ReplayResult> => {
    if (engine === "chromium") {
      if (session === undefined) throw new Error("Chromium replay session is not ready")
      return replayChromium(session, fixturePath, run, config)
    }
    if (firefoxBrowser === undefined) throw new Error("Firefox replay browser is not ready")
    return replayFirefox(firefoxBrowser, fixturePath, run, config)
  }

  it(
    "replays the off-centre canvas click at the recorded position",
    async () => {
      const run = `${engine}-base`
      const result = await replay("/canvas", run, roundTrip(recorded.base))
      await expectSuccess(result, run)
      expect(logsFor(run)).toEqual([{ run, offsetX: CLICK.x, offsetY: CLICK.y, zone: "left" }])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it("records a strict measured position with the element size", () => {
    expect(recorded.base.position).toEqual({ status: "measured", x: CLICK.x, y: CLICK.y, width: 200, height: 100 })
  })

  it(
    "records the pre-click width when onclick resizes the canvas to 300px, and replays the click",
    async () => {
      expect(recorded.grow.position).toEqual({ status: "measured", x: CLICK.x, y: CLICK.y, width: 200, height: 100 })
      const run = `${engine}-grow`
      const result = await replay("/canvas-grow", run, roundTrip(recorded.grow))
      await expectSuccess(result, run)
      expect(logsFor(run)).toEqual([{ run, offsetX: CLICK.x, offsetY: CLICK.y, zone: "left" }])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "clicks the centre when the recorded position is removed (control)",
    async () => {
      const run = `${engine}-control`
      const result = await replay("/canvas", run, withoutPosition(roundTrip(recorded.base)))
      await expectSuccess(result, run)
      expect(logsFor(run)).toEqual([{ run, offsetX: CENTRE.x, offsetY: CENTRE.y, zone: "right" }])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.each(ACCEPTED_CASES)(
    "accepts %s and clicks the recorded offset",
    async (_name, fixturePath) => {
      const run = `${engine}-accept-${fixturePath.slice(1)}`
      const result = await replay(fixturePath, run, roundTrip(recorded.base))
      await expectSuccess(result, run)
      expect(logsFor(run)).toEqual([{ run, offsetX: CLICK.x, offsetY: CLICK.y, zone: "left" }])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.each(REFUSED_CASES)(
    "refuses without clicking when the target is %s",
    async (_name, fixturePath, expectedReason) => {
      const run = `${engine}-refuse-${fixturePath.slice(1)}`
      const result = await replay(fixturePath, run, roundTrip(recorded.base))
      expect(result.passed).toBe(false)
      expect(result.error).toMatch(expectedReason)
      expect(result.domClicks).toBe(0)
      expect(logsFor(run)).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records a rotated target as a needs-review click step with one warning and refuses to replay it without clicking",
    async () => {
      expect(recorded.warnings).toEqual([REFUSED_CLICK_WARNING])
      expect(recorded.rotated).toMatchObject({ action: "needs-review", reason: CLICK_POSITION_REASON })
      expect("position" in recorded.rotated).toBe(false)
      const run = `${engine}-rotated-recording`
      const result = await replay("/canvas-rotated", run, roundTrip(recorded.rotated))
      expect(result.passed).toBe(false)
      expect(result.error).toMatch(/needs review and cannot run/i)
      expect(result.domClicks).toBe(0)
      expect(logsFor(run)).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "leaves an ordinary button click unaffected and unpositioned",
    async () => {
      expect(recorded.button.position).toBeUndefined()
      const run = `${engine}-button`
      const result = await replay("/button", run, roundTrip(recorded.button))
      await expectSuccess(result, run)
      expect(logsFor(run)[0]).toMatchObject({ run, zone: "button" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "negative control: a perform that does not click fails with domClicks 0, not a log timeout",
    async () => {
      const run = `${engine}-no-click`
      const navigate = BrowserNodeDataSchema.parse({ action: "navigate", url: `${base}/button?run=${run}` })
      const result = await replay("/canvas", run, navigate)
      const started = Date.now()
      await expect(expectSuccess(result, run)).rejects.toThrow(/domClicks=0/)
      expect(Date.now() - started).toBeLessThan(1_000)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
