import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { isSensitiveField } from "../password_observer"
import { launchChannel } from "../launch_channel"
import { BrowserRecording } from "../recording"
import { waitForRecordingMode } from "./support/recording_mode"

const MARKER = "M0PWLEAK73xzq"
const TEST_ID = "stage-user-alpha"
const FRAME_TEXT_ID = "stage-note-beta"
const USERNAME = "ada@example.test"
const UPLOAD_NAME = "m0-private-5521.pdf"
const UPLOAD_NOTE = "ordinary note"
const UPLOAD_WARNING = "File uploads are not supported by browser steps yet, so this one was not recorded."
const WAIT_MS = 5_000
const PASSWORD_PLACEHOLDER = /^\{\{secrets\.UNSET_PASSWORD_\d+\}\}$/
function stagePage(mode: "replace" | "mask" | "navigate"): string {
  const next =
    mode === "replace"
      ? `document.getElementById("stage").innerHTML = '<label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password">'`
      : mode === "mask"
        ? `const field = document.getElementById("field"); field.type = "password"; field.value = ""`
        : `location.assign("/stage-second")`
  return `<!doctype html><meta charset="utf-8"><title>Stage</title><section id="stage">
<label for="field">Username</label><input id="field" data-testid="${TEST_ID}" type="text">
<button type="button" id="next">Next</button>
</section>
<script>document.getElementById("next").onclick = () => { ${next} }</script>`
}

const SHOW_PAGE = `<!doctype html><meta charset="utf-8"><title>Show</title>
<label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password">
<button type="button" id="show">Show</button>
<script>document.getElementById("show").onclick = () => {
  const field = document.getElementById("field")
  field.type = field.type === "password" ? "text" : "password"
}</script>`

const PASSWORD_TO_TEXT_PAGE = `<!doctype html><meta charset="utf-8"><title>Password to text</title><section id="stage">
<label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password">
<button type="button" id="replace">Replace</button>
</section>
<script>document.getElementById("replace").onclick = () => {
  document.getElementById("stage").innerHTML = '<label for="field">New value</label><input id="field" data-testid="${TEST_ID}" type="text">'
}</script>`

const SWAP_ON_INPUT_PAGE = `<!doctype html><meta charset="utf-8"><title>Swap on input</title>
<label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password">
<script>document.getElementById("field").addEventListener("input", (event) => {
  const field = event.currentTarget
  const next = field.cloneNode(false)
  next.type = "text"
  next.value = field.value
  field.replaceWith(next)
})</script>`

const PAGES: Readonly<Record<string, string>> = {
  "/stage-replace": stagePage("replace"),
  "/stage-mask": stagePage("mask"),
  "/stage-navigate": stagePage("navigate"),
  "/stage-second": `<!doctype html><meta charset="utf-8"><title>Stage second</title><label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password">`,
  "/fast-submit": `<!doctype html><meta charset="utf-8"><title>Fast</title><form action="/after" method="post"><label for="password">Password</label><input id="password" name="secret" type="password"><button type="submit">Sign in</button></form>`,
  "/after": `<!doctype html><meta charset="utf-8"><title>After</title><h1>After</h1>`,
  "/show": SHOW_PAGE,
  "/password-to-text": PASSWORD_TO_TEXT_PAGE,
  "/swap-on-input": SWAP_ON_INPUT_PAGE,
  "/frame-password": `<!doctype html><meta charset="utf-8"><title>Frame password</title><iframe title="Inner" src="/frame-password-inner" style="width:320px;height:80px"></iframe>`,
  "/frame-password-inner": `<!doctype html><meta charset="utf-8"><title>Inner password</title><label for="field">Password</label><input id="field" data-testid="${TEST_ID}" type="password"><label for="note">Note</label><input id="note" data-testid="${FRAME_TEXT_ID}" type="text">`,
  "/ready-made": `<!doctype html><meta charset="utf-8"><title>Ready made</title><label for="note">Note</label><input id="note" type="text" value="{{secrets.API_KEY}}">`,
  "/upload": `<!doctype html><meta charset="utf-8"><title>Upload</title><label for="file">Choose File</label><input id="file" type="file"><label for="note">Note</label><input id="note" type="text">`,
  "/fields": `<!doctype html><meta charset="utf-8"><title>Fields</title><label for="file">Choose File</label><input id="file" type="file"><label for="note">Note</label><input id="note" type="text"><label for="pw">Password</label><input id="pw" type="password">`,
  "/nested-frame": `<!doctype html><meta charset="utf-8"><title>Nested frame</title><iframe name="outer" src="/nested-frame-outer" style="width:400px;height:200px"></iframe>`,
  "/nested-frame-outer": `<!doctype html><meta charset="utf-8"><title>Outer</title><iframe name="inner" src="/nested-frame-inner" style="width:300px;height:100px"></iframe>`,
  "/nested-frame-inner": `<!doctype html><meta charset="utf-8"><title>Inner</title><button type="button" onclick="busy()">Go</button>
<script>
// Slow to answer after the click, as on a loaded machine: Playwright asks the page several questions before it reports a click in a nested frame.
function busy() {
  const until = performance.now() + 800
  const timer = setInterval(() => {
    const end = performance.now() + 60
    while (performance.now() < end);
    if (end > until) clearInterval(timer)
  }, 0)
}</script>`,
  "/private-locators": `<!doctype html><meta charset="utf-8"><title>Private locators</title>
<table><thead><tr><th>Order</th><th>Action</th></tr></thead><tbody>
  <tr><td>A01</td><td><a href="javascript:void(edit('tok9f8e7d6c5b4a'))">Delete</a></td></tr>
  <tr><td>A02</td><td><a href="/items;jsessionid=ABC123DEF456" onclick="return false"><img src="/img/open.gif" width="16" height="16"></a></td></tr>
  <tr><td>A03</td><td><div contenteditable="true" data-testid="notes">RICH-TEXT-PRIVATE</div></td></tr>
</tbody></table>
<script>function edit() {}</script>`,
}

const SCENARIOS = [
  { name: "the field is replaced under the same test id", path: "/stage-replace", navigates: false, attach: false },
  // One password case records on a page already open, as re-recording does.
  { name: "the same node changes type", path: "/stage-mask", navigates: false, attach: true },
  { name: "a second page reuses the selector", path: "/stage-navigate", navigates: true, attach: false },
] as const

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

function fillValues(steps: readonly RecordedBrowserStep[]): string[] {
  return steps.flatMap((step) => (step.config.action === "fill" ? [step.config.value] : []))
}

function finalFillValues(steps: readonly RecordedBrowserStep[]): string[] {
  const values = new Map<string, string>()
  for (const step of steps) if (step.config.action === "fill") values.set(step.stepId, step.config.value)
  return [...values.values()]
}

function expectNoUploadLeak(steps: readonly RecordedBrowserStep[], warnings: readonly string[]): void {
  const transcript = JSON.stringify({ steps, warnings })
  expect(transcript).not.toContain(UPLOAD_NAME)
  expect(transcript.toLowerCase()).not.toContain("fakepath")
  expect(warnings).toEqual([UPLOAD_WARNING])
  const uploadGaps = new Map<string, RecordedBrowserStep["config"]>()
  for (const step of steps) {
    if (step.config.action === "needs-review" && step.config.reason === "upload") uploadGaps.set(step.stepId, step.config)
  }
  expect(uploadGaps.size).toBe(1)
  const [gap] = [...uploadGaps.values()]
  expect(gap).toMatchObject({ action: "needs-review", reason: "upload" })
  expect(Object.keys(gap ?? {}).every((key) => key === "action" || key === "reason" || key === "locator")).toBe(true)
  expect(JSON.stringify(gap)).not.toContain(UPLOAD_NAME)
}

function expectSafePassword(steps: readonly RecordedBrowserStep[], warnings: readonly string[], literal?: string): void {
  const transcript = JSON.stringify({ steps, warnings })
  for (let index = 0; index <= MARKER.length - 4; index++) {
    expect(transcript).not.toContain(MARKER.slice(index, index + 4))
  }
  const finalFills = new Map<string, string>()
  for (const step of steps) if (step.config.action === "fill") finalFills.set(step.stepId, step.config.value)
  const values = [...finalFills.values()]
  if (literal !== undefined) expect(values).toContain(literal)
  expect(values.length).toBeGreaterThan(0)
  expect(values.every((value) => value === literal || PASSWORD_PLACEHOLDER.test(value))).toBe(true)
  expect(values.some((value) => PASSWORD_PLACEHOLDER.test(value))).toBe(true)
  expect(warnings).toEqual([])
}

async function capture(
  path: string,
  drive: (page: Page, steps: RecordedBrowserStep[], warnings: string[]) => Promise<void>,
  attach = false,
): Promise<{ steps: RecordedBrowserStep[]; warnings: string[] }> {
  const steps: RecordedBrowserStep[] = []
  const warnings: string[] = []
  let next = 0
  const options = {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `m01-${++next}`,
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
  if (channel === undefined) throw new Error("A browser is required")
  let recording: BrowserRecording
  let page: Page
  if (attach) {
    const browser = await launchChannel(channel, { headless: true })
    try {
      page = await browser.newPage()
      await page.goto(`${base}${path}`, { waitUntil: "load" })
      recording = await BrowserRecording.attach(page, options)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  } else {
    recording = await BrowserRecording.start({ launch: { headless: true, channel }, startUrl: `${base}${path}`, ...options })
    const opened = recording.page
    if (opened === null) throw new Error("BrowserRecording started without a page")
    page = opened
  }
  try {
    // Wait until the recorder's input mode is applied; input sent earlier may be missed.
    await waitForRecordingMode(page, WAIT_MS)
    await drive(page, steps, warnings)
  } finally {
    await recording.stop()
  }
  return { steps, warnings }
}

describe("BrowserRecording leaks", () => {
  beforeEach(({ skip }) => { if (channel === undefined) skip() })

  it.each(SCENARIOS)(
    "keeps the password as a secret placeholder when $name",
    async ({ path, navigates, attach }) => {
      const { steps, warnings } = await capture(path, async (page, steps) => {
        const field = page.getByTestId(TEST_ID)
        await field.click()
        await page.keyboard.type(USERNAME, { delay: 15 })
        expect(await field.inputValue()).toBe(USERNAME)
        await expect.poll(() => fillValues(steps).includes(USERNAME), { timeout: WAIT_MS }).toBe(true)
        await page.getByRole("button", { name: "Next" }).click()
        if (navigates) {
          await page.waitForURL(`${base}/stage-second`, { timeout: WAIT_MS })
          await waitForRecordingMode(page, WAIT_MS)
        }
        const passwordField = page.getByTestId(TEST_ID)
        expect(await passwordField.getAttribute("type")).toBe("password")
        await passwordField.click()
        const secondStart = steps.length
        await page.keyboard.type(MARKER, { delay: 15 })
        expect(await passwordField.inputValue()).toBe(MARKER)
        await expect.poll(() => steps.slice(secondStart).some((step) => step.config.action === "fill"), { timeout: WAIT_MS }).toBe(true)
      }, attach)
      expectSafePassword(steps, warnings, USERNAME)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "asks for review of recorded text with braces that a field already held",
    async () => {
      const { steps } = await capture("/ready-made", async (page, steps) => {
        const field = page.getByLabel("Note")
        await field.click()
        await page.keyboard.press("End")
        await page.keyboard.type("x", { delay: 15 })
        expect(await field.inputValue()).toBe("{{secrets.API_KEY}}x")
        await expect.poll(() => steps.some((step) => step.config.action === "needs-review"), { timeout: WAIT_MS }).toBe(true)
      })
      expect(fillValues(steps)).toEqual([])
      expect(JSON.stringify(steps)).not.toContain("{{")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the fast submit password as a secret placeholder",
    async () => {
      const { steps, warnings } = await capture("/fast-submit", async (page) => {
        const field = page.getByLabel("Password")
        await field.click()
        await page.keyboard.type(MARKER, { delay: 15 })
        expect(await field.inputValue()).toBe(MARKER)
        await page.keyboard.press("Enter")
        await page.waitForURL(`${base}/after`, { timeout: WAIT_MS })
      })
      expectSafePassword(steps, warnings)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the password sensitive when Show is clicked mid-typing",
    async () => {
      const split = Math.ceil(MARKER.length / 2)
      const { steps, warnings } = await capture("/show", async (page) => {
        const field = page.getByTestId(TEST_ID)
        await field.click()
        await page.keyboard.type(MARKER.slice(0, split), { delay: 15 })
        expect(await field.inputValue()).toBe(MARKER.slice(0, split))
        await page.getByRole("button", { name: "Show" }).click()
        expect(await field.getAttribute("type")).toBe("text")
        await field.click()
        await page.keyboard.type(MARKER.slice(split), { delay: 15 })
        expect(await field.inputValue()).toBe(MARKER)
      })
      expectSafePassword(steps, warnings)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the password sensitive when Show is clicked before typing",
    async () => {
      const { steps, warnings } = await capture("/show", async (page) => {
        await page.getByRole("button", { name: "Show" }).click()
        const field = page.getByTestId(TEST_ID)
        expect(await field.getAttribute("type")).toBe("text")
        await field.click()
        await page.keyboard.type(MARKER, { delay: 15 })
        expect(await field.inputValue()).toBe(MARKER)
      })
      expectSafePassword(steps, warnings)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the secret placeholder when a password field becomes a text input under the same test id",
    async () => {
      const { steps, warnings } = await capture("/password-to-text", async (page) => {
        const password = page.getByTestId(TEST_ID)
        await password.click()
        await page.keyboard.type(MARKER, { delay: 15 })
        expect(await password.inputValue()).toBe(MARKER)
        await page.getByRole("button", { name: "Replace" }).click()
        const field = page.getByTestId(TEST_ID)
        expect(await field.getAttribute("type")).toBe("text")
        await field.click()
        await page.keyboard.type(USERNAME, { delay: 15 })
        expect(await field.inputValue()).toBe(USERNAME)
      })
      expectSafePassword(steps, warnings)
      expect(JSON.stringify(steps)).not.toContain(USERNAME)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a password inside an iframe as a secret placeholder and ordinary text literal",
    async () => {
      const { steps, warnings } = await capture("/frame-password", async (page) => {
        const frame = page.frameLocator("iframe")
        const passwordField = frame.getByTestId(TEST_ID)
        const textField = frame.getByTestId(FRAME_TEXT_ID)
        await passwordField.click()
        await page.keyboard.type(MARKER, { delay: 15 })
        expect(await passwordField.inputValue()).toBe(MARKER)
        await textField.click()
        await page.keyboard.type(USERNAME, { delay: 15 })
        expect(await textField.inputValue()).toBe(USERNAME)
      })
      expectSafePassword(steps, warnings, USERNAME)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a password sensitive when it is swapped for a text input on the first input",
    async () => {
      let received: string[] = []
      const { steps, warnings } = await capture("/swap-on-input", async (page, steps) => {
        const field = page.getByTestId(TEST_ID)
        await field.click()
        await page.keyboard.insertText(MARKER)
        expect(await field.getAttribute("type")).toBe("text")
        expect(await field.inputValue()).toBe(MARKER)
        await expect.poll(() => fillValues(steps).length, { timeout: WAIT_MS }).toBeGreaterThan(0)
        received = fillValues(steps)
      })
      expectSafePassword(steps, warnings)
      expect(received.length).toBeGreaterThan(0)
      expect(received.every((value) => PASSWORD_PLACEHOLDER.test(value))).toBe(true)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "warns once and records a needs-review upload step without its file name from a real file chooser, while recording an ordinary neighbor",
    async () => {
      const { steps, warnings } = await capture("/upload", async (page, steps, warnings) => {
        const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: WAIT_MS }), page.getByRole("button", { name: "Choose File" }).click()])
        await chooser.setFiles({ name: UPLOAD_NAME, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") })
        const selected = await page.getByLabel("Choose File").evaluate((input) => (input instanceof HTMLInputElement ? (input.files?.[0]?.name ?? null) : null))
        expect(selected).toBe(UPLOAD_NAME)
        await expect.poll(() => warnings.length, { timeout: WAIT_MS }).toBe(1)
        await expect.poll(
          () => steps.some((step) => step.config.action === "needs-review" && step.config.reason === "upload"),
          { timeout: WAIT_MS },
        ).toBe(true)
        expect(fillValues(steps)).toEqual([])
        expectNoUploadLeak(steps, warnings)
        await page.getByLabel("Note").click()
        await page.keyboard.type(UPLOAD_NOTE, { delay: 15 })
        expect(await page.getByLabel("Note").inputValue()).toBe(UPLOAD_NOTE)
        await expect.poll(() => fillValues(steps).includes(UPLOAD_NOTE), { timeout: WAIT_MS }).toBe(true)
        expect(finalFillValues(steps)).toEqual([UPLOAD_NOTE])
        expectNoUploadLeak(steps, warnings)
      })
      expect(finalFillValues(steps)).toEqual([UPLOAD_NOTE])
      expectNoUploadLeak(steps, warnings)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stores no javascript token, session id or rich-text content as an identity",
    async () => {
      const { steps, warnings } = await capture("/private-locators", async (page) => {
        await page.getByRole("link", { name: "Delete" }).click()
        await page
          .getByRole("row")
          .filter({ has: page.getByText("A02", { exact: true }) })
          .locator("a")
          .click()
        await page.getByTestId("notes").click()
      })
      const transcript = JSON.stringify({ steps, warnings })
      for (const forbidden of ["javascript", "tok9f8e7d6c5b4a", "jsessionid", "ABC123DEF456", "RICH-TEXT-PRIVATE"]) {
        expect(transcript).not.toContain(forbidden)
      }
      expect(steps.filter((step) => step.config.action === "click").length).toBeGreaterThanOrEqual(3)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a gap for a click in a nested frame, even when Stop follows it on a slow page",
    async () => {
      const { steps, warnings } = await capture("/nested-frame", async (page) => {
        const inner = page.frame({ name: "inner" })
        if (inner === null) throw new Error("no inner frame")
        await inner.getByRole("button", { name: "Go" }).click()
      })
      const action = steps.find((step) => step.config.action !== "navigate" && !step.config.action.startsWith("expect"))
      expect(action?.config).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
      expect(warnings).toEqual([
        "APIWeave could not tell an element apart from others on the page, so that action was saved as a Needs review step. Re-pick the element before running.",
      ])
      expect(steps.some((step) => step.config.action === "click")).toBe(false)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "detects a file input from the DOM even when a stale ref looks sensitive, and fails closed on lookup errors",
    async () => {
      const { steps, warnings } = await capture("/fields", async (page) => {
        expect(await isSensitiveField(page, "#file", undefined)).toEqual({ isPassword: false, isFile: true })
        expect(await isSensitiveField(page, "#file", "stale-ref")).toEqual({ isPassword: false, isFile: true })
        expect(await isSensitiveField(page, "#pw", undefined)).toEqual({ isPassword: true, isFile: false })
        expect(await isSensitiveField(page, "#note", undefined)).toEqual({ isPassword: false, isFile: false })
        expect(await isSensitiveField(page, "#missing", undefined)).toEqual({ isPassword: true, isFile: false })
      })
      expect(fillValues(steps)).toEqual([])
      expect(warnings).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
