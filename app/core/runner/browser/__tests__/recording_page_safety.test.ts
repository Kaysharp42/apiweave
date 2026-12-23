// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording } from "../recording"
import { waitForRecordingMode } from "./support/recording_mode"

const MARKER = "rvw-fake"
const PROCESSING_WARNING =
  "A recorded action could not be processed, so it was saved as a Needs review step. Re-record it or replace it before running."
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let channel: BrowserChannel | undefined
let server: Server
let base = ""
let deadPort = 0

interface Recorded {
  readonly steps: readonly BrowserNodeData[]
  readonly warnings: readonly string[]
  readonly transcript: string
}

beforeAll(async () => {
  const dead = createServer()
  await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve))
  deadPort = (dead.address() as AddressInfo).port
  await new Promise<void>((resolve) => dead.close(() => resolve()))
  const failed = (login = true): string =>
    `http://${login ? `${MARKER}-user:${MARKER}-pass@` : ""}127.0.0.1:${deadPort}/${MARKER}-path?token=${MARKER}-query#${MARKER}-frag`
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://local").pathname
    const html = (body: string): void => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>${body}`)
    }
    switch (path) {
      case "/select":
        html(
          `<title>Select</title><h1>S</h1><label for="s">Pick</label><select id="s" onchange="setTimeout(()=>location.href='${failed()}',200)"><option>a</option><option>b</option></select>`,
        )
        return
      case "/timer":
        html(
          `<title>Timer</title><h1>T</h1><button id="b" onclick="setTimeout(()=>location.href='${failed(false)}',6000)">Go</button>`,
        )
        return
      case "/chooser":
        html(
          `<title>Choose</title><h1>Choose</h1><label for="go">Go</label><select id="go" onchange="location.href=this.value"><option value="/final">final</option><option value="/server-good">server good</option><option value="/server-fail">server fail</option><option value="/script-good">script good</option><option value="/script-fail">script fail</option></select>`,
        )
        return
      case "/server-good":
        response.writeHead(302, { location: "/final" }).end()
        return
      case "/server-fail":
        response.writeHead(302, { location: failed() }).end()
        return
      case "/script-good":
        html(`<title>Script</title><script>location.href='/final'</script><h1>Script</h1>`)
        return
      case "/script-fail":
        html(
          `<title>Script fail</title><script>setTimeout(()=>location.href='${failed()}',50)</script><h1>Script fail</h1>`,
        )
        return
      case "/final":
        html(`<title>Final</title><h1>Final</h1>`)
        return
      case "/busy-start":
        html(
          `<title>Busy start</title><h1>Busy start</h1><button id="after" onclick="document.querySelector('h1').textContent='Done'">After</button><script>setTimeout(()=>{const e=Date.now()+1800;while(Date.now()<e){}},350)</script>`,
        )
        return
      case "/next":
        html(`<title>Next</title><h1>Next</h1>`)
        return
      case "/start-busy":
        html(`<title>Start</title><h1>Start</h1><a id="go" href="/busy">busy</a>`)
        return
      case "/busy":
        html(
          `<title>Busy</title><h1>Busy</h1><p><i onclick="void 0" style="display:inline-block;width:40px;height:20px;background:red"></i></p><p><i onclick="location.href='/other'" style="display:inline-block;width:40px;height:20px;background:red"></i></p>`,
        )
        return
      case "/other":
        html(
          `<title>Other</title><h1>Other</h1><p><i style="display:inline-block;width:40px;height:20px"></i></p><p><i role="button" aria-label="Delete account" style="display:inline-block;width:40px;height:20px;background:blue"></i></p>`,
        )
        return
      default:
        response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function configsOf(sent: readonly RecordedBrowserStep[]): readonly BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of sent) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

async function beginRecording(path: string): Promise<{
  readonly recording: BrowserRecording
  readonly sent: RecordedBrowserStep[]
  readonly warnings: string[]
}> {
  const sent: RecordedBrowserStep[] = []
  const warnings: string[] = []
  let next = 0
  const recording = await BrowserRecording.start({
    launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
    startUrl: `${base}${path}`,
    values: { env: { BASE_URL: base }, secrets: {} },
    takenSecretNames: new Set(),
    newStepId: () => `safety-${++next}`,
    listener: { step: (step) => sent.push(step), warning: (message) => warnings.push(message), ended: () => undefined },
    throttleMs: 20,
  })
  return { recording, sent, warnings }
}

async function recordFrom(
  path: string,
  drive: (page: Page) => Promise<void>,
): Promise<Recorded> {
  const { recording, sent, warnings } = await beginRecording(path)
  const page = recording.page
  try {
    if (page === null) throw new Error("recording started without a page")
    await waitForRecordingMode(page, 5_000)
    await drive(page)
  } finally {
    await recording.stop()
  }
  return {
    steps: configsOf(sent),
    warnings,
    transcript: JSON.stringify({ sent, warnings }),
  }
}

function gapStep(outcome: Recorded): BrowserNodeData | undefined {
  return outcome.steps.find((step) => step.action === "needs-review" && step.reason === "processing-error")
}

/** Answer the Firefox in-page address question as `answer`, or never when null. */
function answerPageAddress(page: Page, answer: string | null): void {
  const patched = page as unknown as {
    evaluate: (fn: unknown, arg?: unknown) => Promise<unknown>
  }
  const original = patched.evaluate.bind(page)
  patched.evaluate = (fn, arg) =>
    typeof fn === "function" && fn.toString().includes("documentURI")
      ? answer === null
        ? new Promise<never>(() => undefined)
        : Promise.resolve({ failed: false, url: answer })
      : original(fn, arg)
}

describe("recording page safety", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it("keeps a busy start page's navigate step, drains a Stop, and keeps following steps in order", async (context) => {
    if (channel === undefined) context.skip()
    const first = await recordFrom("/busy-start", async () => {
      await sleep(500)
    })
    expect(first.steps[0]).toEqual({ action: "navigate", url: "{{env.BASE_URL}}/busy-start" })
    expect(first.steps.some((step) => step.action === "needs-review")).toBe(false)
    expect(first.warnings).not.toContain(PROCESSING_WARNING)

    const immediate = await beginRecording("/busy-start")
    expect(immediate.recording.page).not.toBeNull()
    const stopStarted = Date.now()
    await immediate.recording.stop()
    expect(configsOf(immediate.sent)[0]).toEqual({ action: "navigate", url: "{{env.BASE_URL}}/busy-start" })
    expect(configsOf(immediate.sent).some((step) => step.action === "needs-review")).toBe(false)
    expect(immediate.warnings).not.toContain(PROCESSING_WARNING)
    expect(Date.now() - stopStarted).toBeLessThan(5_000)

    const following = await recordFrom("/busy-start", async (page) => {
      await page.locator("#after").click()
      await page.getByRole("heading", { name: "Done" }).waitFor({ timeout: 5_000 })
      await sleep(1_500)
    })
    expect(following.steps[0]).toEqual({ action: "navigate", url: "{{env.BASE_URL}}/busy-start" })
    expect(following.steps[1]).toMatchObject({ action: "click", locator: { kind: "role", role: "button", name: "After" } })
    expect(following.steps.some((step) => step.action === "needs-review")).toBe(false)
    expect(following.warnings).not.toContain(PROCESSING_WARNING)
  })

  it("keeps the gap when Firefox still does not answer the address check for a navigation", async (context) => {
    if (channel !== "firefox") context.skip()
    const outcome = await recordFrom("/chooser", async (page) => {
      await sleep(1_200)
      answerPageAddress(page, null)
      await page.locator("#go").selectOption("/final")
      await page.waitForURL(`${base}/final`)
      await sleep(4_500)
    })
    expect(outcome.steps.some((step) => step.action === "navigate" && step.url === "{{env.BASE_URL}}/final")).toBe(false)
    expect(gapStep(outcome)).toEqual({ action: "needs-review", reason: "processing-error" })
    expect(outcome.warnings).toContain(PROCESSING_WARNING)
  })

  it("refuses a failed navigation recorded after a select, with no address anywhere", async (context) => {
    if (channel === undefined) context.skip()
    const outcome = await recordFrom("/select", async (page) => {
      await page.locator("#s").selectOption("b")
      await sleep(3_000)
    })
    expect(outcome.transcript).not.toContain(MARKER)
    if (channel === "firefox") {
      expect(gapStep(outcome)).toEqual({ action: "needs-review", reason: "processing-error" })
      expect(outcome.steps.some((step) => step.action === "navigate" && step.url !== "{{env.BASE_URL}}/select")).toBe(false)
      expect(outcome.warnings).toContain(PROCESSING_WARNING)
    } else {
      expect(outcome.steps.some((step) => step.action === "navigate" && step.url === "chrome-error://chromewebdata/")).toBe(true)
      expect(outcome.warnings).not.toContain(PROCESSING_WARNING)
    }
  })

  it("refuses a failed navigation recorded by a timer after a click, with no address anywhere", async (context) => {
    if (channel === undefined) context.skip()
    const outcome = await recordFrom("/timer", async (page) => {
      await page.locator("#b").click()
      await sleep(7_500)
    })
    expect(outcome.transcript).not.toContain(MARKER)
    if (channel === "firefox") {
      expect(gapStep(outcome)).toEqual({ action: "needs-review", reason: "processing-error" })
      expect(outcome.warnings).toContain(PROCESSING_WARNING)
    } else {
      expect(outcome.steps.some((step) => step.action === "navigate" && step.url === "chrome-error://chromewebdata/")).toBe(true)
    }
  })

  it("records an opened server redirect without a gap and refuses a redirect to a failed address", async (context) => {
    if (channel === undefined) context.skip()
    const good = await recordFrom("/chooser", async (page) => {
      await page.locator("#go").selectOption("/server-good")
      await page.waitForURL(`${base}/final`)
      await sleep(1_200)
    })
    // The choice goes there itself, so the address is checked and not opened again.
    expect(good.steps.some((step) => step.action === "expect-url" && step.url.endsWith("/final"))).toBe(true)
    expect(good.steps.filter((step) => step.action === "navigate")).toHaveLength(1)
    expect(good.steps.some((step) => step.action === "select")).toBe(true)
    expect(good.steps.some((step) => step.action === "needs-review")).toBe(false)

    const failed = await recordFrom("/chooser", async (page) => {
      await page.locator("#go").selectOption("/server-fail")
      await sleep(3_000)
    })
    expect(failed.transcript).not.toContain(MARKER)
    if (channel === "firefox") {
      expect(gapStep(failed)).toEqual({ action: "needs-review", reason: "processing-error" })
      expect(failed.warnings).toContain(PROCESSING_WARNING)
    } else {
      expect(failed.steps.some((step) => step.action === "navigate" && step.url === "chrome-error://chromewebdata/")).toBe(true)
    }
  })

  it("records an opened script redirect without a gap and refuses a redirect to a failed address", async (context) => {
    if (channel === undefined) context.skip()
    const good = await recordFrom("/chooser", async (page) => {
      await page.locator("#go").selectOption("/script-good")
      await page.waitForURL(`${base}/final`)
      await sleep(1_200)
    })
    // The choice goes there itself, so the address is checked and not opened again.
    expect(good.steps.some((step) => step.action === "expect-url" && step.url.endsWith("/final"))).toBe(true)
    expect(good.steps.filter((step) => step.action === "navigate")).toHaveLength(1)
    expect(good.steps.some((step) => step.action === "select")).toBe(true)
    expect(good.steps.some((step) => step.action === "needs-review")).toBe(false)

    const failed = await recordFrom("/chooser", async (page) => {
      await page.locator("#go").selectOption("/script-fail")
      await sleep(3_000)
    })
    expect(failed.transcript).not.toContain(MARKER)
    if (channel === "firefox") {
      expect(gapStep(failed)).toEqual({ action: "needs-review", reason: "processing-error" })
      expect(failed.warnings).toContain(PROCESSING_WARNING)
    } else {
      expect(failed.steps.some((step) => step.action === "navigate" && step.url === "chrome-error://chromewebdata/")).toBe(true)
    }
  })

  it("checks the main-frame navigation request when the page has moved on", async (context) => {
    if (channel === undefined) context.skip()
    const opened = await recordFrom("/final", async (page) => {
      answerPageAddress(page, `${base}/unrelated-good`)
      await page.goto(`${base}/next`)
      await sleep(1_500)
    })
    expect(opened.steps.some((step) => step.action === "navigate" && step.url === "{{env.BASE_URL}}/next")).toBe(true)
    expect(opened.steps.some((step) => step.action === "needs-review")).toBe(false)

    const failed = await recordFrom("/select", async (page) => {
      answerPageAddress(page, `${base}/unrelated-good`)
      await page.locator("#s").selectOption("b")
      await sleep(3_000)
    })
    expect(failed.transcript).not.toContain(MARKER)
    if (channel === "firefox") {
      expect(gapStep(failed)).toEqual({ action: "needs-review", reason: "processing-error" })
      expect(failed.warnings).toContain(PROCESSING_WARNING)
    }
  })

  it("keeps the first click and saves a gap for the nameless second click when pageAddress cannot answer", async (context) => {
    if (channel === undefined) context.skip()
    const outcome = await recordFrom("/start-busy", async (page) => {
      // Simulate a page whose in-page address question never answers (a busy main thread).
      answerPageAddress(page, null)
      await page.locator("#go").click()
      await page.waitForURL("**/busy")
      await waitForRecordingMode(page, 10_000)
      await sleep(1_500)
      await page.locator("i").nth(1).click()
      await page.waitForURL("**/other")
      await sleep(2_500)
    })
    const clicks = outcome.steps.filter((step) => step.action === "click")
    expect(clicks).toHaveLength(1)
    const gaps = outcome.steps.filter((step) => step.action === "needs-review" && step.reason === "ambiguous-target")
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
    const hints = gaps.flatMap((step) => (step.action === "needs-review" && step.locator !== undefined ? [JSON.stringify(step.locator)] : []))
    expect(JSON.stringify(outcome.steps)).not.toContain("Delete account")
    for (const hint of hints) expect(hint).not.toContain("Delete account")
    expect(outcome.transcript).not.toContain("Delete account")
  })
})
