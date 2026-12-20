import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { firefox, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { isPageKey } from "../page_key"
import { RecordingConverter, type RecorderEvent } from "../recorded"
import { classifyRecorderAction, type RawActionClass } from "../recorder_adapter"
import { BrowserRecording } from "../recording"

const pageKeyActual = vi.hoisted(() => ({
  isPageKey: undefined as typeof import("../page_key").isPageKey | undefined,
}))

vi.mock("../page_key", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../page_key")>()
  pageKeyActual.isPageKey = actual.isPageKey
  return { ...actual, isPageKey: vi.fn(actual.isPageKey) }
})

const recorderAdapterActual = vi.hoisted(() => ({
  classifyRecorderAction: undefined as ((raw: unknown) => RawActionClass) | undefined,
}))

vi.mock("../recorder_adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../recorder_adapter")>()
  recorderAdapterActual.classifyRecorderAction = actual.classifyRecorderAction
  return { ...actual, classifyRecorderAction: vi.fn(actual.classifyRecorderAction) }
})

const MARKER = "M0PWLEAK73xzq"
const UPLOAD_NAME = "private-note.pdf"
const PRIVATE_TEXT = "private-report-abc"
const POPUP_WARNING =
  "The page opened a popup or a new tab. Browser steps drive one page, so nothing done there was recorded."
const PROCESSING_ERROR_WARNING =
  "A recorded action could not be processed, so it was saved as a Needs review step. Re-record it or replace it before running."
const WAIT_MS = 5_000
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]

/**
 * A page that shows what an action doing its work in the page introduced: a
 * chosen file's name, typed text or a page key. The intervening action can
 * still be unprocessed in the queue while the click before it is checking what
 * changed, so its text must never reach that check.
 */
const UNPROCESSED_PAGE = `<!doctype html><meta charset="utf-8"><title>Unprocessed</title>
<h1>Unprocessed</h1>
<p id="status" role="status"></p>
<input id="file" type="file" onchange="show('Chosen ' + this.files[0].name)">
<label for="note">Note</label><input id="note" oninput="show('Typed ' + this.value)">
<button type="button" onclick="show('Started')">Start</button>
<button type="button" onclick="document.getElementById('done').textContent='Finished'">Finish</button>
<h2 id="done"></h2>
<script>
  function show(text) { document.getElementById('status').textContent = text }
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') show('Keyed ${PRIVATE_TEXT}')
  })
</script>`

const PAGES: Readonly<Record<string, string>> = {
  "/unprocessed": UNPROCESSED_PAGE,
  "/form": `<!doctype html><meta charset="utf-8"><title>Form</title>
<label for="name">Name</label><input id="name">
<button type="button">Save</button>`,
  "/password": `<!doctype html><meta charset="utf-8"><title>Password</title>
<label for="pw">Password</label><input id="pw" type="password">`,
  "/popup": `<!doctype html><meta charset="utf-8"><title>Popup</title>
<button type="button" onclick="window.open('/popup-child', 'child', 'width=400,height=300')">Open popup</button>`,
  "/popup-child": `<!doctype html><meta charset="utf-8"><title>Popup child</title>
<label for="tags">Tags</label><select id="tags" multiple><option value="a">A</option><option value="b">B</option></select>`,
  "/file-popup": `<!doctype html><meta charset="utf-8"><title>Upload from popup</title>
<button type="button" onclick="window.open('/file-popup-child', 'upload-child', 'width=420,height=320')">Open upload</button>
<button type="button" id="notice">Show notice</button>
<button type="button" id="echo">Echo chosen file</button>
<div id="out"></div>
<script>
window.__chosenFile = "";
window.addEventListener("message", (event) => {
  if (event.origin !== window.location.origin) return;
  window.__chosenFile = String(event.data);
});
function showHeading(text) {
  const heading = document.createElement("h2");
  heading.textContent = text;
  document.getElementById("out").replaceChildren(heading);
}
document.getElementById("notice").addEventListener("click", () => {
  showHeading("Saved successfully");
});
document.getElementById("echo").addEventListener("click", () => {
  showHeading(window.__chosenFile);
});
</script>`,
  "/file-popup-child": `<!doctype html><meta charset="utf-8"><title>Upload popup</title>
<label for="file">Choose File</label><input id="file" type="file">
<button type="button">Popup note</button>
<script>
document.getElementById("file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  window.opener.postMessage(file ? file.name : "", window.location.origin);
});
</script>`,
  "/instant-popup": `<!doctype html><meta charset="utf-8"><title>Popup echo</title>
<h1>Popup echo</h1>
<button type="button" onclick="window.open('/file-popup-child', 'upload-child', 'width=420,height=320')">Open upload</button>
<button type="button" onclick="startPulse()">Start</button>
<button type="button" onclick="stopPulse(); showHeading('Saved successfully')">Show notice</button>
<div id="pulse"></div>
<div id="out"></div>
<script>
let pulse = 0;
function startPulse() {
  if (pulse !== 0) return;
  let n = 0;
  pulse = setInterval(() => {
    n += 1;
    document.getElementById("pulse").textContent = ".".repeat((n % 3) + 1);
  }, 80);
}
function stopPulse() {
  if (pulse !== 0) clearInterval(pulse);
  pulse = 0;
  document.getElementById("pulse").textContent = "";
}
function showHeading(text) {
  const heading = document.createElement("h2");
  heading.textContent = text;
  document.getElementById("out").replaceChildren(heading);
}
window.addEventListener("message", (event) => {
  if (event.origin !== window.location.origin) return;
  showHeading(String(event.data));
});
</script>`,
}

let channel: BrowserChannel | undefined
let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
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
    newStepId: () => `failure-${engine}-${++next}`,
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
    recording = await BrowserRecording.start({ launch: { headless: true, channel }, startUrl: `${base}${path}`, ...options })
    const opened = recording.page
    if (opened === null) throw new Error("BrowserRecording started without a page")
    page = opened
  } else {
    const browser = await firefox.launch({ headless: true })
    try {
      page = await browser.newPage()
      await page.goto(`${base}${path}`, { waitUntil: "load" })
      recording = await BrowserRecording.attach(page, options)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
  try {
    await page.waitForSelector("x-pw-glass", { state: "attached", timeout: WAIT_MS })
    await drive(page, steps, warnings)
  } finally {
    await recording.stop()
  }
  return { steps, warnings }
}

function gapConfig(steps: readonly RecordedBrowserStep[]): BrowserNodeData | undefined {
  return steps
    .map((step) => step.config)
    .filter((config) => config.action === "needs-review" && config.reason === "processing-error")
    .at(-1)
}

function latestConfigs(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of steps) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

function hasClick(steps: readonly RecordedBrowserStep[], name: string): boolean {
  return steps.some(
    (step) =>
      step.config.action === "click" &&
      step.config.locator.kind === "role" &&
      step.config.locator.name === name,
  )
}

function hasGap(steps: readonly RecordedBrowserStep[], reason: string): boolean {
  return steps.some((step) => step.config.action === "needs-review" && step.config.reason === reason)
}

function hasHeadingCheck(steps: readonly RecordedBrowserStep[], name: string): boolean {
  return steps.some(
    (step) =>
      step.config.action === "expect-visible" &&
      step.config.locator.kind === "role" &&
      step.config.locator.role === "heading" &&
      step.config.locator.name === name,
  )
}

/**
 * One case per kind of unprocessed main-page action that must hold back the
 * earlier click's automatic check until its own gap is recorded.
 */
const BLOCKED_CASES = [
  {
    kind: "upload",
    label: "a main-page upload",
    status: `Chosen ${PRIVATE_TEXT}.pdf`,
    gapReason: "upload",
  },
  {
    kind: "malformed",
    label: "a malformed main-page action",
    status: `Typed ${PRIVATE_TEXT}`,
    gapReason: "processing-error",
  },
  {
    kind: "receipt",
    label: "a main-page action that failed at receipt",
    status: `Keyed ${PRIVATE_TEXT}`,
    gapReason: "processing-error",
  },
] as const

/** The two ways a popup upload reaches the recorder: a real fakepath fill or an unsupported setInputFiles. */
const POPUP_UPLOAD_CASES = [
  { mode: "fill", label: "a real popup upload fill" },
  { mode: "unsupported", label: "an unsupported classified setInputFiles on a popup" },
] as const

function isPopupUploadFill(classified: RawActionClass): classified is Extract<RawActionClass, { readonly kind: "action" }> {
  return (
    classified.kind === "action" &&
    classified.action.name === "fill" &&
    classified.action.text !== undefined &&
    /^[a-z]:\\fakepath\\/i.test(classified.action.text) &&
    classified.action.text.endsWith(UPLOAD_NAME)
  )
}

function expectNoLeak(text: string): void {
  expect(text).not.toContain(MARKER)
  for (let start = 0; start <= MARKER.length - 3; start++) {
    expect(text).not.toContain(MARKER.slice(start, start + 3))
  }
}

describe.each(ENGINES)("%s RecordingConverter failures", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "reports a failed conversion as a processing-error gap with the button locator and keeps recording",
    async () => {
      const originalApply = RecordingConverter.prototype.apply
      let failed = false
      const spy = vi.spyOn(RecordingConverter.prototype, "apply").mockImplementation(function (
        this: RecordingConverter,
        event: RecorderEvent,
      ) {
        if (!failed && event.action.name === "click") {
          failed = true
          throw new Error("injected conversion failure")
        }
        return originalApply.call(this, event)
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/form", async (page, steps) => {
          await page.getByRole("button", { name: "Save" }).click()
          await expect.poll(() => gapConfig(steps), { timeout: WAIT_MS }).toEqual({
            action: "needs-review",
            reason: "processing-error",
            locator: { kind: "role", role: "button", name: "Save" },
          })
          await page.getByLabel("Name").click()
          await page.keyboard.type("Ada", { delay: 15 })
          await expect.poll(
            () =>
              steps.some(
                (step) => step.config.action === "fill" && step.config.locator.kind === "role" && step.config.value === "Ada",
              ),
            { timeout: WAIT_MS },
          ).toBe(true)
          await page.getByRole("button", { name: "Save" }).click()
          await expect.poll(
            () =>
              steps.some(
                (step) =>
                  step.config.action === "click" &&
                  step.config.locator.kind === "role" &&
                  step.config.locator.name === "Save",
              ),
            { timeout: WAIT_MS },
          ).toBe(true)
        })
      } finally {
        spy.mockRestore()
      }
      expect(captured.warnings).toEqual([PROCESSING_ERROR_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "reports a synchronous page-key failure as a gap without a locator and keeps recording",
    async () => {
      vi.mocked(isPageKey).mockImplementationOnce(() => {
        throw new Error("injected key failure")
      })
      const { warnings } = await capture(engine, "/form", async (page, steps) => {
        await page.keyboard.press("Escape")
        await expect.poll(() => gapConfig(steps), { timeout: WAIT_MS }).toEqual({
          action: "needs-review",
          reason: "processing-error",
        })
        await page.getByLabel("Name").click()
        await page.keyboard.type("Ada", { delay: 15 })
        await expect.poll(
          () =>
            steps.some(
              (step) => step.config.action === "fill" && step.config.locator.kind === "role" && step.config.value === "Ada",
            ),
          { timeout: WAIT_MS },
        ).toBe(true)
      })
      expect(warnings).toEqual([PROCESSING_ERROR_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records one popup gap before an unsupported action on a popup page",
    async () => {
      const actualClassify = recorderAdapterActual.classifyRecorderAction
      if (actualClassify === undefined) throw new Error("recorder adapter mock was not installed")
      const classify = vi.mocked(classifyRecorderAction)
      let sawPopupSelect = false
      let injected = 0
      classify.mockImplementation((raw) => {
        const classified = actualClassify(raw)
        if (
          classified.kind === "action" &&
          classified.action.name === "select" &&
          (classified.action.options?.length ?? 0) === 0
        ) {
          sawPopupSelect = true
          injected += 1
          return { kind: "unsupported", reason: "unsupported-action", action: classified.action }
        }
        return classified
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/popup", async (page, steps) => {
          const popupPromise = page.waitForEvent("popup", { timeout: WAIT_MS })
          await page.getByRole("button", { name: "Open popup" }).click()
          const popup = await popupPromise
          await popup.waitForSelector("x-pw-glass", { state: "attached", timeout: WAIT_MS })
          await popup.getByLabel("Tags").selectOption([])
          await expect.poll(
            () => steps.some((step) => step.config.action === "needs-review" && step.config.reason === "popup"),
            { timeout: WAIT_MS },
          ).toBe(true)
        })
      } finally {
        classify.mockImplementation(actualClassify)
      }
      expect(classify).toHaveBeenCalled()
      expect(sawPopupSelect).toBe(true)
      expect(injected).toBe(1)
      expect(
        captured.steps.some(
          (step) =>
            step.config.action === "click" &&
            step.config.locator.kind === "role" &&
            step.config.locator.name === "Open popup",
        ),
      ).toBe(true)
      const gaps = captured.steps.filter((step) => step.config.action === "needs-review")
      expect(gaps).toHaveLength(1)
      expect(gaps[0]?.config).toEqual({ action: "needs-review", reason: "popup" })
      expect(captured.warnings).toEqual([POPUP_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "never records a popup file name echoed on the main page in an automatic check",
    async () => {
      const actualClassify = recorderAdapterActual.classifyRecorderAction
      if (actualClassify === undefined) throw new Error("recorder adapter mock was not installed")
      const classify = vi.mocked(classifyRecorderAction)
      let sawPopupUpload = false
      classify.mockImplementation((raw) => {
        const classified = actualClassify(raw)
        if (
          classified.kind === "action" &&
          classified.action.name === "fill" &&
          classified.action.text !== undefined &&
          /^[a-z]:\\fakepath\\/i.test(classified.action.text) &&
          classified.action.text.endsWith(UPLOAD_NAME)
        ) {
          sawPopupUpload = true
        }
        return classified
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/file-popup", async (page, steps) => {
          await page.getByRole("button", { name: "Show notice" }).click()
          await page.getByRole("heading", { name: "Saved successfully" }).waitFor({ timeout: WAIT_MS })
          await expect.poll(
            () =>
              steps.some(
                (step) =>
                  step.config.action === "expect-visible" &&
                  step.config.locator.kind === "role" &&
                  step.config.locator.role === "heading" &&
                  step.config.locator.name === "Saved successfully",
              ),
            { timeout: WAIT_MS * 2 },
          ).toBe(true)

          const popupPromise = page.waitForEvent("popup", { timeout: WAIT_MS })
          await page.getByRole("button", { name: "Open upload" }).click()
          const popup = await popupPromise
          await popup.waitForURL(/\/file-popup-child$/, { timeout: WAIT_MS * 2 })
          await popup.waitForLoadState("load")
          await popup.waitForSelector("x-pw-glass", { state: "attached", timeout: WAIT_MS * 2 })
          await popup.bringToFront()
          const choose = popup.locator('input[type="file"]')
          await choose.waitFor({ state: "visible", timeout: WAIT_MS * 2 })
          await choose.setInputFiles({ name: UPLOAD_NAME, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") })
          await expect.poll(
            () => steps.some((step) => step.config.action === "needs-review" && step.config.reason === "popup"),
            { timeout: WAIT_MS },
          ).toBe(true)
          await popup.getByRole("button", { name: "Popup note" }).click()

          await page.waitForFunction(
            (name) => (window as unknown as { readonly __chosenFile?: string }).__chosenFile === name,
            UPLOAD_NAME,
            { timeout: WAIT_MS },
          )
          await page.getByRole("button", { name: "Echo chosen file" }).click()
          await expect.poll(
            () =>
              steps.some(
                (step) =>
                  step.config.action === "click" &&
                  step.config.locator.kind === "role" &&
                  step.config.locator.name === "Echo chosen file",
              ),
            { timeout: WAIT_MS },
          ).toBe(true)
          await page.getByRole("heading", { name: UPLOAD_NAME }).waitFor({ timeout: WAIT_MS })
        })
      } finally {
        classify.mockImplementation(actualClassify)
      }
      expect(classify).toHaveBeenCalled()
      expect(sawPopupUpload).toBe(true)
      const { steps, warnings } = captured

      const transcript = JSON.stringify({ steps, warnings })
      expect(transcript).not.toContain(UPLOAD_NAME)
      expect(transcript.toLowerCase()).not.toContain("fakepath")

      const checks = steps.filter((step) => step.config.action === "expect-visible")
      expect(checks).toHaveLength(1)
      expect(checks[0]?.config).toEqual({
        action: "expect-visible",
        locator: { kind: "role", role: "heading", name: "Saved successfully", exact: true },
      })

      const gaps = steps.filter((step) => step.config.action === "needs-review")
      expect(gaps).toHaveLength(1)
      expect(gaps[0]?.config).toEqual({ action: "needs-review", reason: "popup" })
      expect(warnings).toEqual([POPUP_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.each(POPUP_UPLOAD_CASES)(
    "blocks an earlier click's automatic check while $label echoes its file name, and later checks still work",
    async (popupCase) => {
      const actualClassify = recorderAdapterActual.classifyRecorderAction
      if (actualClassify === undefined) throw new Error("recorder adapter mock was not installed")
      const classify = vi.mocked(classifyRecorderAction)
      classify.mockClear()
      let sawPopupFill = false
      let intercepted = 0
      classify.mockImplementation((raw) => {
        const classified = actualClassify(raw)
        if (!isPopupUploadFill(classified)) return classified
        sawPopupFill = true
        if (popupCase.mode === "fill") return classified
        intercepted += 1
        return {
          kind: "unsupported",
          reason: "upload",
          action: {
            name: "setInputFiles",
            ...(classified.action.selector === undefined ? {} : { selector: classified.action.selector }),
          },
          files: [UPLOAD_NAME],
        }
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/instant-popup", async (page, steps) => {
          const popupPromise = page.waitForEvent("popup", { timeout: WAIT_MS })
          await page.getByRole("button", { name: "Open upload" }).click()
          const popup = await popupPromise
          await popup.waitForURL(/\/file-popup-child$/, { timeout: WAIT_MS * 2 })
          await popup.waitForLoadState("load")
          await popup.waitForSelector("x-pw-glass", { state: "attached", timeout: WAIT_MS * 2 })
          const choose = popup.locator('input[type="file"]')
          await choose.waitFor({ state: "visible", timeout: WAIT_MS * 2 })

          await page.bringToFront()
          await page.getByRole("button", { name: "Start" }).click()
          await expect.poll(() => hasClick(steps, "Start"), { timeout: WAIT_MS * 2, interval: 10 }).toBe(true)
          await choose.setInputFiles({ name: UPLOAD_NAME, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") })
          await expect.poll(() => page.locator("#out").textContent(), { timeout: WAIT_MS * 2 }).toBe(UPLOAD_NAME)
          await expect.poll(() => hasGap(steps, "popup"), { timeout: WAIT_MS * 2 }).toBe(true)
          await page.getByRole("button", { name: "Show notice" }).click()
          await expect.poll(() => hasHeadingCheck(steps, "Saved successfully"), { timeout: WAIT_MS * 2 }).toBe(true)
        })
      } finally {
        classify.mockImplementation(actualClassify)
      }
      expect(classify).toHaveBeenCalled()
      expect(sawPopupFill).toBe(true)
      expect(intercepted).toBe(popupCase.mode === "unsupported" ? 1 : 0)
      const { steps, warnings } = captured
      const transcript = JSON.stringify({ steps, warnings })
      expect(transcript).not.toContain(UPLOAD_NAME)
      expect(transcript.toLowerCase()).not.toContain("fakepath")
      const checks = latestConfigs(steps).filter((config) => config.action === "expect-visible")
      expect(checks).toEqual([
        {
          action: "expect-visible",
          locator: { kind: "role", role: "heading", name: "Saved successfully", exact: true },
        },
      ])
      const gaps = steps.filter((step) => step.config.action === "needs-review")
      expect(gaps).toHaveLength(1)
      expect(gaps[0]?.config).toEqual({ action: "needs-review", reason: "popup" })
      expect(warnings).toEqual([POPUP_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "never leaks a typed password when its fill fails during processing",
    async () => {
      const originalApply = RecordingConverter.prototype.apply
      let failed = false
      const spy = vi.spyOn(RecordingConverter.prototype, "apply").mockImplementation(function (
        this: RecordingConverter,
        event: RecorderEvent,
      ) {
        if (
          !failed &&
          event.action.name === "fill" &&
          event.action.text !== undefined &&
          event.action.text.length >= 4 &&
          MARKER.startsWith(event.action.text)
        ) {
          failed = true
          throw new Error(`injected password failure for ${MARKER}`)
        }
        return originalApply.call(this, event)
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/password", async (page, steps) => {
          await page.getByLabel("Password").click()
          await page.keyboard.type(MARKER, { delay: 15 })
          await expect.poll(() => failed, { timeout: WAIT_MS }).toBe(true)
          await expect.poll(() => gapConfig(steps), { timeout: WAIT_MS }).toMatchObject({
            action: "needs-review",
            reason: "processing-error",
          })
        })
      } finally {
        spy.mockRestore()
      }
      const gap = gapConfig(captured.steps)
      expect(gap).toBeDefined()
      expect(JSON.stringify(gap)).not.toContain(MARKER)
      expectNoLeak(JSON.stringify(gap))
      expectNoLeak(JSON.stringify(captured.steps))
      expectNoLeak(JSON.stringify(captured.warnings))
      expect(captured.warnings).toEqual([PROCESSING_ERROR_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "turns a thrown classifier into a processing-error gap without details and keeps recording",
    async () => {
      const actualClassify = recorderAdapterActual.classifyRecorderAction
      if (actualClassify === undefined) throw new Error("recorder adapter mock was not installed")
      const classify = vi.mocked(classifyRecorderAction)
      let failed = false
      classify.mockImplementation((raw) => {
        if (!failed && typeof raw === "object" && raw !== null && (raw as { readonly name?: unknown }).name === "click") {
          failed = true
          throw new Error(`validation failed for ${PRIVATE_TEXT}`)
        }
        return actualClassify(raw)
      })
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/unprocessed", async (page, steps) => {
          await page.getByRole("button", { name: "Start" }).click()
          await expect.poll(
            () => steps.some((step) => step.config.action === "needs-review"),
            { timeout: WAIT_MS * 2 },
          ).toBe(true)
          await page.getByLabel("Note").fill("Ada")
          await expect.poll(
            () => latestConfigs(steps).some((config) => config.action === "fill" && config.value === "Ada"),
            { timeout: WAIT_MS * 2 },
          ).toBe(true)
          await page.getByRole("button", { name: "Finish" }).click()
          await expect.poll(
            () => hasClick(steps, "Finish"),
            { timeout: WAIT_MS * 2 },
          ).toBe(true)
        })
      } finally {
        classify.mockImplementation(actualClassify)
      }
      expect(latestConfigs(captured.steps).filter((config) => config.action === "needs-review")).toEqual([
        { action: "needs-review", reason: "processing-error" },
      ])
      expect(JSON.stringify(captured.steps)).not.toContain(PRIVATE_TEXT)
      expect(JSON.stringify(captured.steps)).not.toContain("validation failed")
      expect(captured.warnings).toEqual([PROCESSING_ERROR_WARNING])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.each(BLOCKED_CASES)(
    "blocks an earlier click's automatic check while $label is unprocessed, and later checks still work",
    async (blocked) => {
      const actualClassify = recorderAdapterActual.classifyRecorderAction
      const actualPageKey = pageKeyActual.isPageKey
      if (actualClassify === undefined || actualPageKey === undefined) {
        throw new Error("recorder mocks were not installed")
      }
      const classify = vi.mocked(classifyRecorderAction)
      const pageKey = vi.mocked(isPageKey)
      classify.mockClear()
      pageKey.mockClear()
      let intercepted = false
      if (blocked.kind === "upload") {
        classify.mockImplementation((raw) => {
          const classified = actualClassify(raw)
          if (
            classified.kind === "action" &&
            classified.action.name === "fill" &&
            classified.action.text?.includes(PRIVATE_TEXT) === true &&
            classified.action.selector !== undefined
          ) {
            intercepted = true
            return {
              kind: "unsupported",
              reason: "upload",
              action: { name: "setInputFiles", selector: classified.action.selector },
              files: [`${PRIVATE_TEXT}.pdf`],
            }
          }
          return classified
        })
      } else if (blocked.kind === "malformed") {
        classify.mockImplementation((raw) => {
          const classified = actualClassify(raw)
          if (classified.kind === "action" && classified.action.name === "fill") {
            intercepted = true
            return { kind: "malformed" }
          }
          return classified
        })
      }
      const trigger = async (page: Page): Promise<void> => {
        if (blocked.kind === "upload") {
          await page.setInputFiles("#file", {
            name: `${PRIVATE_TEXT}.pdf`,
            mimeType: "application/pdf",
            buffer: Buffer.from("x"),
          })
        } else if (blocked.kind === "malformed") {
          await page.getByLabel("Note").fill(PRIVATE_TEXT)
        } else {
          pageKey.mockImplementationOnce(() => {
            intercepted = true
            throw new Error(`key failure for ${PRIVATE_TEXT}`)
          })
          await page.keyboard.press("Escape")
        }
      }
      let captured: { steps: RecordedBrowserStep[]; warnings: string[] }
      try {
        captured = await capture(engine, "/unprocessed", async (page, steps) => {
          await page.getByRole("button", { name: "Start" }).click()
          await expect.poll(() => hasClick(steps, "Start"), { timeout: WAIT_MS * 2 }).toBe(true)
          await trigger(page)
          await expect.poll(() => page.locator("#status").textContent(), { timeout: WAIT_MS * 2 }).toBe(blocked.status)
          await expect.poll(() => hasGap(steps, blocked.gapReason), { timeout: WAIT_MS * 2 }).toBe(true)
          await page.getByRole("button", { name: "Finish" }).click()
          await expect.poll(() => hasHeadingCheck(steps, "Finished"), { timeout: WAIT_MS * 2 }).toBe(true)
        })
      } finally {
        classify.mockImplementation(actualClassify)
        pageKey.mockImplementation(actualPageKey)
      }
      expect(classify).toHaveBeenCalled()
      if (blocked.kind === "receipt") expect(pageKey).toHaveBeenCalled()
      expect(intercepted).toBe(true)
      const checks = latestConfigs(captured.steps).filter((config) => config.action === "expect-visible")
      expect(checks).toEqual([
        {
          action: "expect-visible",
          locator: { kind: "role", role: "heading", name: "Finished", exact: true },
        },
      ])
      const transcript = JSON.stringify({ steps: captured.steps, warnings: captured.warnings })
      expect(transcript).not.toContain(PRIVATE_TEXT)
      expect(transcript).not.toContain("key failure")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
