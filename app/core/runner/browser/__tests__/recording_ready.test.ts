import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, firefox, type Browser, type BrowserContext, type BrowserServer, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording, type RecordingListener, type RecordingOptions } from "../recording"
import { PAGE_VIEWPORT } from "../session"
import { waitForRecordingMode } from "./support/recording_mode"

const WAIT_MS = 5_000
const MARKER = "M0PWLEAK73xzq"
const PRIVATE_TEXT = "private-outcome-abc"
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
const SLOW_WARNING =
  "The recorder took a long time to start; actions made before the Recording bar appeared may not be recorded."
const INPUT_WARNING = "You acted before the recorder was ready, so that action may be missing. A Needs review step marks where."
const BUSY_BLOCK_MS = 600
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function trustedMouseClick(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox()
  if (box === null) throw new Error("element has no bounding box")
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

const FORM_PAGE = `<!doctype html><meta charset="utf-8"><title>Ready form</title>
<button id="action" type="button">Action</button>
<label for="note">Note</label><input id="note" type="text">
<a id="next" href="/second">Next</a>`
const SECOND_PAGE = `<!doctype html><meta charset="utf-8"><title>Ready second</title>
<button id="early" type="button">Early</button>
<button id="action" type="button">Second Action</button>`
const FRAME_PAGE = `<!doctype html><meta charset="utf-8"><title>Ready frame</title>
<button id="action" type="button">Action</button>
<iframe id="frame" srcdoc="<button id='inner' type='button'>Inner</button>" style="width:240px;height:100px"></iframe>`
const OUTCOME_PAGE = `<!doctype html><meta charset="utf-8"><title>Outcome</title>
<button id="start" type="button" onclick="setTimeout(() => { location.href = '/outcome?phase=2' }, 600)">Start</button>`
const OUTCOME_SECOND_PAGE = `<!doctype html><meta charset="utf-8"><title>Outcome two</title>
<h2 id="out"></h2>
<script>
window.addEventListener("keydown", (event) => {
  if (event.key === "Shift") document.getElementById("out").textContent = "Private ${PRIVATE_TEXT}"
})
</script>`
const BUSY_FIRST_PAGE = `<!doctype html><meta charset="utf-8"><title>Busy first</title>
<a id="next" href="/busy">Next</a>`
const BUSY_SECOND_PAGE = `<!doctype html><meta charset="utf-8"><title>Busy second</title>
<style>body { margin: 0; } #late { display: block; width: 120px; height: 40px; }</style>
<button id="late" type="button" onclick="window.__clicked = (window.__clicked || 0) + 1">Late</button>
<button id="action" type="button">Busy Action</button>
<script>
const busy = () => {
  window.__busy = true
  const end = Date.now() + ${BUSY_BLOCK_MS}
  while (Date.now() < end) {}
  window.__busy = false
}
const interval = setInterval(() => {
  if (typeof window.__pw_refreshOverlay === "function") {
    clearInterval(interval)
    busy()
  }
}, 0)
</script>`

const PAGES: Readonly<Record<string, string>> = {
  "/form": FORM_PAGE,
  "/second": SECOND_PAGE,
  "/frame": FRAME_PAGE,
  "/outcome": OUTCOME_PAGE,
  "/busy-first": BUSY_FIRST_PAGE,
  "/busy": BUSY_SECOND_PAGE,
}

let channel: BrowserChannel | undefined
let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    const page =
      url.pathname === "/outcome" && url.searchParams.get("phase") === "2"
        ? OUTCOME_SECOND_PAGE
        : PAGES[url.pathname]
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

/**
 * In a page: hold Playwright's `__pw_recorderState` binding results while
 * this gate is held. The controller's `deliverBindingResult` sees the name
 * and queues only recorder-state replies, in arrival order. The controller
 * may be installed before or after this script runs, so the property is
 * trapped until the instance appears.
 */
function installHoldRecorderStateInPage(key: string): void {
  if (window.top !== window) return
  const stateSymbol = Symbol.for(`apiweave.test.holdRecorderState:${key}`)
  if (Object.getOwnPropertyDescriptor(globalThis, stateSymbol) !== undefined) return
  let held = true
  try {
    held = window.localStorage.getItem(key) !== "released"
  } catch {
    held = true
  }
  const queue: Array<() => void> = []
  let patchedController: unknown = null

  const patchController = (controller: unknown): void => {
    if (
      controller === null ||
      controller === patchedController ||
      (typeof controller !== "object" && typeof controller !== "function")
    ) {
      return
    }
    try {
      const target = controller as { deliverBindingResult?: unknown }
      const original = target.deliverBindingResult
      if (typeof original !== "function") return
      patchedController = controller
      const deliver = original as (this: unknown, arg: unknown) => unknown
      target.deliverBindingResult = function (this: unknown, arg: unknown): unknown {
        let name: unknown
        try {
          name = (arg as { readonly name?: unknown } | null)?.name
        } catch {
          name = undefined
        }
        if (held && name === "__pw_recorderState") {
          const receiver = this
          queue.push(() => {
            deliver.call(receiver, arg)
          })
          return undefined
        }
        return deliver.call(this, arg)
      }
    } catch {
      // An unpatched controller passes replies straight through.
    }
  }

  const release = (): void => {
    try {
      window.localStorage.setItem(key, "released")
    } catch {
      // Storage can be unavailable; this document still releases its queue.
    }
    held = false
    while (queue.length > 0) {
      const deliver = queue.shift()
      try {
        deliver?.()
      } catch {
        // Keep draining the rest in order.
      }
    }
  }

  try {
    const property = "__playwright__binding__controller__"
    const descriptor = Object.getOwnPropertyDescriptor(window, property)
    const existing = (descriptor as { readonly value?: unknown } | undefined)?.value
    if (existing !== undefined && existing !== null) {
      patchController(existing)
    } else {
      let current: unknown = existing
      Object.defineProperty(window, property, {
        configurable: true,
        enumerable: true,
        get() {
          return current
        },
        set(value: unknown) {
          current = value
          patchController(value)
        },
      })
    }
  } catch {
    // Without the controller trap, replies pass through.
  }

  try {
    Object.defineProperty(globalThis, stateSymbol, {
      value: {
        pending: () => queue.length,
        release,
      },
      configurable: false,
      writable: false,
      enumerable: false,
    })
  } catch {
    // Nothing else to do.
  }
}

interface RecorderStateGate {
  readonly context: BrowserContext
  readonly key: string
  readonly symbolKey: string
  pending(page?: Page): Promise<number>
  release(): Promise<void>
}

/** Hold `__pw_recorderState` binding results on an explicit context, and on an already-open page. */
async function holdRecorderState(context: BrowserContext, page?: Page): Promise<RecorderStateGate> {
  const key = `apiweave_hold_state_${Math.random().toString(36).slice(2)}`
  const symbolKey = `apiweave.test.holdRecorderState:${key}`
  await context.addInitScript(installHoldRecorderStateInPage, key)
  if (page !== undefined) await page.evaluate(installHoldRecorderStateInPage, key)
  let released = false
  return {
    context,
    key,
    symbolKey,
    pending: async (target?: Page): Promise<number> => {
      const candidate = target ?? context.pages().find((openPage) => !openPage.isClosed())
      if (candidate === undefined || candidate.isClosed()) return 0
      try {
        return await candidate.evaluate((name: string): number => {
          const symbol = Symbol.for(name)
          const descriptor = Object.getOwnPropertyDescriptor(globalThis, symbol)
          const state = descriptor?.value as { readonly pending?: () => unknown } | undefined
          if (state === undefined || typeof state.pending !== "function") return 0
          const count = state.pending()
          return typeof count === "number" ? count : 0
        }, symbolKey)
      } catch {
        return 0
      }
    },
    release: async (): Promise<void> => {
      if (released) return
      released = true
      for (const openPage of context.pages()) {
        if (openPage.isClosed()) continue
        for (const frame of openPage.frames()) {
          try {
            await frame.evaluate(
              (options: { readonly key: string; readonly symbolKey: string }): void => {
                try {
                  window.localStorage.setItem(options.key, "released")
                } catch {
                  // Match the install-side fallback.
                }
                const symbol = Symbol.for(options.symbolKey)
                const descriptor = Object.getOwnPropertyDescriptor(globalThis, symbol)
                const state = descriptor?.value as { readonly release?: () => void } | undefined
                if (state !== undefined && typeof state.release === "function") state.release()
              },
              { key, symbolKey },
            )
          } catch {
            // Closed, crashed or navigating frames carry no queue to drain.
          }
        }
      }
    },
  }
}

interface LaunchIntercept {
  readonly restore: () => void
}

/** Test-only: install a gate on every context that `chromium.launch` creates before a page exists. */
function interceptChromiumLaunch(onContext: (context: BrowserContext) => Promise<void>): LaunchIntercept {
  const target = chromium as unknown as Record<string, unknown>
  const original = chromium.launch as unknown as (this: unknown, options?: unknown) => Promise<Browser>
  const hadOwn = Object.prototype.hasOwnProperty.call(chromium, "launch")
  const ownDescriptor = Object.getOwnPropertyDescriptor(chromium, "launch")
  const patched = async function (this: unknown, options?: unknown): Promise<Browser> {
    const browser = await original.call(this, options)
    const originalNewContext = browser.newContext.bind(browser) as unknown as (
      ...args: readonly unknown[]
    ) => Promise<BrowserContext>
    const writableBrowser = browser as unknown as {
      newContext: (...args: readonly unknown[]) => Promise<BrowserContext>
    }
    writableBrowser.newContext = async (...args: readonly unknown[]): Promise<BrowserContext> => {
      const context = await originalNewContext(...args)
      await onContext(context)
      return context
    }
    return browser
  }
  Object.defineProperty(chromium, "launch", {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: false,
  })
  return {
    restore: () => {
      if (hadOwn && ownDescriptor !== undefined) Object.defineProperty(chromium, "launch", ownDescriptor)
      else delete target["launch"]
    },
  }
}

interface SignalGate {
  readonly arrived: Promise<void>
  readonly release: () => void
}

/** Hold the input observer binding's delivery to the recording until the test releases it. */
function delayInputSignalDelivery(context: BrowserContext): SignalGate {
  const scope = context as unknown as { exposeBinding: (...args: unknown[]) => Promise<void> }
  const original = scope.exposeBinding.bind(context)
  let arrivedResolve: (() => void) | null = null
  const arrived = new Promise<void>((resolve) => {
    arrivedResolve = resolve
  })
  let releaseResolve: (() => void) | null = null
  const gate = new Promise<void>((resolve) => {
    releaseResolve = resolve
  })
  scope.exposeBinding = async (name: unknown, ...args: unknown[]) => {
    if (typeof name !== "string" || name.startsWith("__pw_")) return original(name, ...args)
    const [callback, ...rest] = args
    if (typeof callback !== "function") return original(name, ...args)
    const handler = callback as (source: unknown, ...values: unknown[]) => unknown
    return original(
      name,
      async (source: unknown, ...values: unknown[]) => {
        arrivedResolve?.()
        arrivedResolve = null
        await gate
        return handler(source, ...values)
      },
      ...rest,
    )
  }
  return {
    arrived,
    release: () => {
      releaseResolve?.()
      releaseResolve = null
    },
  }
}

function hasInputObserver(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    Object.getOwnPropertySymbols(window).some((symbol) =>
      String(symbol).startsWith("Symbol(apiweave.recording.inputObserver:"),
    ),
  )
}

async function waitForObserver(page: Page): Promise<void> {
  await expect.poll(() => hasInputObserver(page), { timeout: WAIT_MS }).toBe(true)
}

interface StartGate {
  readonly release: () => void
}

/** Hold the recorder's private start call so input happens before its script is injected. */
function holdRecorderStart(context: BrowserContext): StartGate {
  const scope = context as unknown as { _startRecording: (...args: unknown[]) => Promise<void> }
  const original = scope._startRecording.bind(context)
  let release: (() => void) | null = null
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  scope._startRecording = async (...args: unknown[]) => {
    await gate
    return original(...args)
  }
  return {
    release: () => {
      release?.()
      release = null
    },
  }
}

interface OpenHooks {
  readonly step?: (step: RecordedBrowserStep) => void
  readonly warning?: (warning: string) => void
  readonly ended?: () => void
  readonly throttleMs?: number
}

interface Capture {
  readonly recording: BrowserRecording
  readonly page: Page
  readonly browser: Browser
  readonly attachMs?: number
  readonly steps: RecordedBrowserStep[]
  readonly warnings: string[]
  readonly events: string[]
  readonly endedCount: () => number
  readonly cleanup: () => Promise<void>
}

interface CaptureBuffers {
  readonly steps: RecordedBrowserStep[]
  readonly warnings: string[]
  readonly events: string[]
  ended: number
}

function captureListener(hooks: OpenHooks, buffers: CaptureBuffers): RecordingListener {
  return {
    step: (step) => {
      hooks.step?.(step)
      buffers.steps.push(step)
      buffers.events.push("step")
    },
    warning: (warning) => {
      hooks.warning?.(warning)
      buffers.warnings.push(warning)
      buffers.events.push("warning")
    },
    ended: () => {
      buffers.ended += 1
      hooks.ended?.()
      buffers.events.push("ended")
    },
  }
}

function recordingOptions(engine: Engine, hooks: OpenHooks, buffers: CaptureBuffers): RecordingOptions {
  let next = 0
  return {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `ready-${engine}-${++next}`,
    listener: captureListener(hooks, buffers),
    throttleMs: hooks.throttleMs ?? 20,
  }
}

async function launchExplicit(
  engine: Engine,
  useServer = false,
): Promise<{ browser: Browser; firefoxServer?: BrowserServer }> {
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    return { browser: await chromium.launch({ headless: true, channel }) }
  }
  if (!useServer) return { browser: await firefox.launch({ headless: true }) }
  const firefoxServer = await firefox.launchServer({ headless: true })
  return { browser: await firefox.connect(firefoxServer.wsEndpoint()), firefoxServer }
}

interface ExplicitFixture {
  readonly browser: Browser
  readonly context: BrowserContext
  readonly page: Page
  readonly firefoxServer?: BrowserServer
  readonly cleanup: () => Promise<void>
}

async function setupExplicitPage(engine: Engine, path: string, useServer = false): Promise<ExplicitFixture> {
  const { browser, firefoxServer } = await launchExplicit(engine, useServer)
  try {
    const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
    const page = await context.newPage()
    await page.goto(`${base}${path}`, { waitUntil: "load" })
    return {
      browser,
      context,
      page,
      ...(firefoxServer === undefined ? {} : { firefoxServer }),
      cleanup: async () => {
        if (firefoxServer !== undefined) await firefoxServer.kill().catch(() => undefined)
        await browser.close().catch(() => undefined)
      },
    }
  } catch (error) {
    await browser.close().catch(() => undefined)
    if (firefoxServer !== undefined) await firefoxServer.kill().catch(() => undefined)
    throw error
  }
}

async function openExplicitAttach(engine: Engine, path: string, hooks: OpenHooks = {}): Promise<Capture> {
  const fixture = await setupExplicitPage(engine, path)
  const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
  try {
    const attachStarted = Date.now()
    const recording = await BrowserRecording.attach(fixture.page, recordingOptions(engine, hooks, buffers))
    const attachMs = Date.now() - attachStarted
    const cleanup = async (): Promise<void> => {
      await Promise.race([recording.stop().catch(() => undefined), wait(4_000)])
      await fixture.cleanup()
    }
    return {
      recording,
      page: fixture.page,
      browser: fixture.browser,
      attachMs,
      steps: buffers.steps,
      warnings: buffers.warnings,
      events: buffers.events,
      endedCount: () => buffers.ended,
      cleanup,
    }
  } catch (error) {
    await fixture.cleanup()
    throw error
  }
}

async function openStartedChromium(path: string, hooks: OpenHooks = {}): Promise<Capture> {
  if (channel === undefined) throw new Error("Chromium is required")
  const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
  const recording = await BrowserRecording.start({
    launch: { headless: true, channel },
    startUrl: `${base}${path}`,
    ...recordingOptions("chromium", hooks, buffers),
  })
  const page = recording.page
  if (page === null) throw new Error("BrowserRecording started without a page")
  const browser = page.context().browser()
  if (browser === null) throw new Error("Recording page has no browser")
  const cleanup = async (): Promise<void> => {
    await Promise.race([recording.stop().catch(() => undefined), wait(4_000)])
    await browser.close().catch(() => undefined)
  }
  return {
    recording,
    page,
    browser,
    steps: buffers.steps,
    warnings: buffers.warnings,
    events: buffers.events,
    endedCount: () => buffers.ended,
    cleanup,
  }
}

async function openByEngine(engine: Engine, path: string, hooks: OpenHooks = {}): Promise<Capture> {
  if (engine === "chromium") return openStartedChromium(path, hooks)
  return openExplicitAttach(engine, path, hooks)
}

function configsFromSteps(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of steps) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

function inputGapsFromSteps(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  return configsFromSteps(steps).filter((config) => config.action === "needs-review" && config.reason === "input-before-recorder")
}

function deliveryGapsFromSteps(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  return configsFromSteps(steps).filter((config) => config.action === "needs-review" && config.reason === "delivery-unproven")
}

function configs(capture: Capture): BrowserNodeData[] {
  return configsFromSteps(capture.steps)
}

function inputGaps(capture: Capture): BrowserNodeData[] {
  return inputGapsFromSteps(capture.steps)
}

async function expectEndedOnce(capture: Capture, timeout = WAIT_MS): Promise<void> {
  await expect.poll(() => capture.endedCount(), { timeout }).toBe(1)
  expect(capture.events.filter((event) => event === "ended")).toHaveLength(1)
}

function spyConsole(): { calls: string[]; restore: () => void } {
  const calls: string[] = []
  const methods = ["debug", "info", "warn", "error", "log"] as const
  const spies = methods.map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      try {
        calls.push(JSON.stringify(args) ?? String(args))
      } catch {
        calls.push(String(args))
      }
    }),
  )
  return {
    calls,
    restore: () => {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

async function settleHeldAttach(
  recording: BrowserRecording | null,
  attaching: Promise<BrowserRecording> | null,
  gate: RecorderStateGate,
): Promise<void> {
  await gate.release().catch(() => undefined)
  let resolved = recording
  if (resolved === null && attaching !== null) {
    resolved = await Promise.race([attaching.catch(() => null), wait(2_000).then(() => null)])
  }
  if (resolved !== null) await Promise.race([resolved.stop().catch(() => undefined), wait(4_000)])
}

describe.each(ENGINES)("%s recording readiness", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "negative control: normal recording waits for the mode, records the click, and emits no gap or slow warning",
    async () => {
      const capture = await openByEngine(engine, "/form")
      try {
        await waitForRecordingMode(capture.page, WAIT_MS)
        expect(capture.warnings).toEqual([])
        await capture.page.locator("#action").click()
        await expect.poll(() => configs(capture).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(inputGaps(capture)).toHaveLength(0)
        expect(capture.warnings).not.toContain(SLOW_WARNING)
        expect(capture.warnings).not.toContain(INPUT_WARNING)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "hold gate control: a held recorder state records no mouse click, and release allows a recorded click",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        await trustedMouseClick(fixture.page, "#action")
        await wait(150)
        expect(configsFromSteps(buffers.steps).some((config) => config.action === "click")).toBe(false)
        await gate.release()
        recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await trustedMouseClick(fixture.page, "#action")
        await expect.poll(
          () =>
            configsFromSteps(buffers.steps).filter(
              (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Action",
            ).length,
          { timeout: WAIT_MS },
        ).toBe(1)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "attach keeps waiting while held recorder state is pending for at least 800 ms, then resolves without a warning",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        let settled = false
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        void attaching.then(
          () => {
            settled = true
          },
          () => {
            settled = true
          },
        )
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        await wait(800)
        expect(settled).toBe(false)
        expect(buffers.warnings).toEqual([])
        await gate.release()
        recording = await attaching
        expect(buffers.warnings).toEqual([])
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await trustedMouseClick(fixture.page, "#action")
        await expect.poll(
          () =>
            configsFromSteps(buffers.steps).some(
              (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Action",
            ),
          { timeout: WAIT_MS },
        ).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "early trusted input before the delayed recorder yields one locator-free input-before-recorder gap in order and leaks nothing",
    async () => {
      const logs = spyConsole()
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      try {
        await fixture.page.evaluate((marker) => {
          document.getElementById("note")?.setAttribute("aria-label", marker)
        }, MARKER)
        const startGate = holdRecorderStart(fixture.context)
        const attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await waitForObserver(fixture.page)
        await fixture.page.keyboard.press("Shift")
        await expect.poll(() => inputGapsFromSteps(buffers.steps).length, { timeout: WAIT_MS }).toBe(1)
        startGate.release()
        const recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        const delivered = configsFromSteps(buffers.steps)
        const gaps = inputGapsFromSteps(buffers.steps)
        expect(gaps).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        const gapIndex = delivered.findIndex((config) => config.action === "needs-review" && config.reason === "input-before-recorder")
        const clickIndex = delivered.findIndex(
          (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Action",
        )
        expect(gapIndex).toBeGreaterThanOrEqual(0)
        expect(clickIndex).toBeGreaterThan(gapIndex)
        expect(buffers.warnings).toEqual([INPUT_WARNING])
        const transcript = JSON.stringify({ steps: buffers.steps, warnings: buffers.warnings })
        expect(transcript).not.toContain(MARKER)
        expect(transcript).not.toContain("Shift")
        expect(Object.keys(gaps[0] ?? {}).sort()).toEqual(["action", "reason"])
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
      } finally {
        logs.restore()
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "synthetic input and real trusted input inside an iframe before readiness add no input-before-recorder gap",
    async () => {
      const fixture = await setupExplicitPage(engine, "/frame")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      try {
        const startGate = holdRecorderStart(fixture.context)
        const attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await waitForObserver(fixture.page)
        await fixture.page.frameLocator("iframe").locator("#inner").click()
        await fixture.page.evaluate(() => {
          const button = document.getElementById("action")
          button?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
          button?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }))
        })
        await wait(50)
        startGate.release()
        const recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(0)
        expect(buffers.warnings).not.toContain(INPUT_WARNING)
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "early input in a held subsequent document queues one targetless gap, then release records a click with no more gap",
    async () => {
      const capture = await openExplicitAttach(engine, "/form")
      let gate: RecorderStateGate | null = null
      try {
        await waitForRecordingMode(capture.page, WAIT_MS)
        gate = await holdRecorderState(capture.page.context(), capture.page)
        await capture.page.goto(`${base}/second`, { waitUntil: "load" })
        await expect.poll(() => gate?.pending(capture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        await expect.poll(() => capture.page.evaluate("typeof window.__pw_refreshOverlay"), { timeout: WAIT_MS }).toBe("function")
        await capture.page.locator("#early").click()
        await expect.poll(() => inputGaps(capture).length, { timeout: WAIT_MS }).toBe(1)
        expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        await gate.release()
        await waitForRecordingMode(capture.page, WAIT_MS)
        await capture.page.locator("#action").click()
        await expect.poll(
          () =>
            configs(capture).some(
              (config) =>
                config.action === "click" && config.locator.kind === "role" && config.locator.name === "Second Action",
            ),
          { timeout: WAIT_MS },
        ).toBe(true)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const delivered = configs(capture)
        const gapIndex = delivered.findIndex((config) => config.action === "needs-review" && config.reason === "input-before-recorder")
        const actionIndex = delivered.findIndex(
          (config) =>
            config.action === "click" && config.locator.kind === "role" && config.locator.name === "Second Action",
        )
        expect(gapIndex).toBeGreaterThanOrEqual(0)
        expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        expect(Object.keys(inputGaps(capture)[0] ?? {}).sort()).toEqual(["action", "reason"])
        expect(actionIndex).toBeGreaterThan(gapIndex)
        expect(capture.warnings).toEqual([INPUT_WARNING])
      } finally {
        await gate?.release().catch(() => undefined)
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "early input whose signal reaches the recording after the hook attaches still yields one gap",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const startGate = holdRecorderStart(fixture.context)
      const signalGate = delayInputSignalDelivery(fixture.context)
      try {
        const attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await waitForObserver(fixture.page)
        expect(await fixture.page.evaluate("typeof window.__pw_refreshOverlay")).toBe("undefined")
        expect(await fixture.page.evaluate(() => document.querySelector("x-pw-glass") === null)).toBe(true)
        await fixture.page.keyboard.press("Shift")
        const arrived = await Promise.race([
          signalGate.arrived.then(() => true),
          wait(WAIT_MS).then(() => false),
        ])
        expect(arrived).toBe(true)
        startGate.release()
        await expect.poll(() => fixture.page.evaluate("typeof window.__pw_refreshOverlay"), { timeout: WAIT_MS }).toBe("function")
        signalGate.release()
        const recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        const delivered = configsFromSteps(buffers.steps)
        const gapIndex = delivered.findIndex((config) => config.action === "needs-review" && config.reason === "input-before-recorder")
        const actionIndex = delivered.findIndex(
          (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Action",
        )
        expect(inputGapsFromSteps(buffers.steps)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        expect(gapIndex).toBeGreaterThanOrEqual(0)
        expect(actionIndex).toBeGreaterThan(gapIndex)
        expect(buffers.warnings).toEqual([INPUT_WARNING])
      } finally {
        startGate.release()
        signalGate.release()
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "forged glass and __pw_refreshOverlay cannot suppress the early gap while the recorder state is held",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        await fixture.page.evaluate(() => {
          document.body.appendChild(document.createElement("x-pw-glass"))
          ;(window as unknown as Record<string, unknown>)["__pw_refreshOverlay"] = () => undefined
        })
        await fixture.page.locator("#action").click()
        await expect.poll(() => inputGapsFromSteps(buffers.steps).length, { timeout: WAIT_MS }).toBe(1)
        expect(inputGapsFromSteps(buffers.steps)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        expect(Object.keys(inputGapsFromSteps(buffers.steps)[0] ?? {}).sort()).toEqual(["action", "reason"])
        await gate.release()
        recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "early input suppresses an in-flight automatic outcome check so private typed text is not recorded",
    async () => {
      const fixture = await setupExplicitPage(engine, "/outcome")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      let gate: RecorderStateGate | null = null
      let recording: BrowserRecording | null = null
      try {
        recording = await BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        await waitForRecordingMode(fixture.page, WAIT_MS)
        gate = await holdRecorderState(fixture.context, fixture.page)
        await fixture.page.locator("#start").click()
        await fixture.page.waitForURL(/\/outcome\?phase=2$/, { timeout: WAIT_MS })
        await expect.poll(() => gate?.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        await fixture.page.keyboard.press("Shift")
        await expect.poll(() => fixture.page.locator("#out").textContent(), { timeout: WAIT_MS }).toContain(PRIVATE_TEXT)
        await expect.poll(() => inputGapsFromSteps(buffers.steps).length, { timeout: WAIT_MS * 2 }).toBe(1)
        await gate.release()
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        const transcript = JSON.stringify({ steps: buffers.steps, warnings: buffers.warnings })
        expect(transcript).not.toContain(PRIVATE_TEXT)
        expect(buffers.warnings).toEqual([INPUT_WARNING])
      } finally {
        await gate?.release().catch(() => undefined)
        await recording?.stop().catch(() => undefined)
        await fixture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "timeout after 5 s still starts once with the fixed safe warning and continues after release",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        const started = Date.now()
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        recording = await Promise.race([
          attaching,
          wait(7_500).then(() => {
            throw new Error("attach did not resolve after the readiness timeout")
          }),
        ])
        expect(Date.now() - started).toBeGreaterThanOrEqual(4_000)
        expect(buffers.warnings).toEqual([SLOW_WARNING])
        expect(buffers.warnings).not.toContain(INPUT_WARNING)
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(0)
        await gate.release()
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(buffers.warnings.filter((warning) => warning === SLOW_WARNING)).toHaveLength(1)
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(0)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "Stop right after an early gap resolves once with the gap last and no delivery-unproven gap",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      try {
        const startGate = holdRecorderStart(fixture.context)
        const attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await waitForObserver(fixture.page)
        await fixture.page.keyboard.press("Shift")
        await expect.poll(() => inputGapsFromSteps(buffers.steps).length, { timeout: WAIT_MS }).toBe(1)
        startGate.release()
        const recording = await attaching
        await expect(recording.stop()).resolves.toBeUndefined()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        const delivered = configsFromSteps(buffers.steps)
        expect(delivered).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
        expect(buffers.warnings).toEqual([INPUT_WARNING])
      } finally {
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "immediate close after recording a step following an early gap ends once and keeps exactly the early gap",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      try {
        const startGate = holdRecorderStart(fixture.context)
        const attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await waitForObserver(fixture.page)
        await fixture.page.keyboard.press("Shift")
        await expect.poll(() => inputGapsFromSteps(buffers.steps).length, { timeout: WAIT_MS }).toBe(1)
        startGate.release()
        const recording = await attaching
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await fixture.page.close()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        await recording.stop()
        const delivered = configsFromSteps(buffers.steps)
        const gapIndex = delivered.findIndex((config) => config.action === "needs-review" && config.reason === "input-before-recorder")
        const actionIndex = delivered.findIndex(
          (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Action",
        )
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(1)
        expect(deliveryGapsFromSteps(buffers.steps)).toHaveLength(0)
        expect(gapIndex).toBeGreaterThanOrEqual(0)
        expect(actionIndex).toBeGreaterThan(gapIndex)
      } finally {
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "ordering guard: Playwright's click listener is installed before the input observer's and __pw_refreshOverlay stays callable",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      try {
        await fixture.page.evaluate(() => {
          const entries: string[] = []
          ;(window as unknown as Record<string, unknown>)["apiweaveClickListeners"] = entries
          const original = EventTarget.prototype.addEventListener
          EventTarget.prototype.addEventListener = function (
            this: EventTarget,
            type: string,
            listener: EventListenerOrEventListenerObject | null,
            options?: boolean | AddEventListenerOptions,
          ) {
            if (this === document && type === "click" && listener !== null) {
              const name =
                typeof listener === "function" && listener.name !== ""
                  ? listener.name
                  : typeof listener === "object" && "handleEvent" in listener
                    ? "handleEvent"
                    : "anonymous"
              entries.push(name)
            }
            return original.call(this, type, listener, options)
          }
        })
        const recording = await BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        await waitForRecordingMode(fixture.page, WAIT_MS)
        expect(await fixture.page.evaluate("typeof window.__pw_refreshOverlay")).toBe("function")
        const entries = await fixture.page.evaluate(
          () => (window as unknown as Record<string, unknown>)["apiweaveClickListeners"] as string[],
        )
        const recorderIndex = entries.indexOf("anonymous")
        const observerIndex = entries.indexOf("recordedClick")
        expect(recorderIndex).toBeGreaterThanOrEqual(0)
        expect(observerIndex).toBeGreaterThan(recorderIndex)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(0)
        expect(buffers.warnings).toEqual([])
      } finally {
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "page close during held readiness settles promptly and emits no slow warning",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        const closed = fixture.page.close().catch(() => undefined)
        const settled = await Promise.race([
          attaching.then(
            (opened) => {
              recording = opened
              return "resolved" as const
            },
            () => "rejected" as const,
          ),
          wait(2_500).then(() => "timeout" as const),
        ])
        expect(settled).not.toBe("timeout")
        await closed
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "browser crash during held readiness settles promptly and emits no slow warning",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form", true)
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        const disconnected = new Promise<void>((resolve) => fixture.browser.once("disconnected", () => resolve()))
        if (engine === "chromium") {
          const cdp = await fixture.browser.newBrowserCDPSession()
          void cdp.send("Browser.crash").catch(() => undefined)
        } else {
          fixture.firefoxServer?.process().kill("SIGKILL")
        }
        // Browser.crash takes time to kill the browser; settle only after the disconnect, not while it dies.
        await disconnected
        const settled = await Promise.race([
          attaching.then(
            (opened) => {
              recording = opened
              return "resolved" as const
            },
            () => "rejected" as const,
          ),
          wait(2_500).then(() => "timeout" as const),
        ])
        expect(settled).not.toBe("timeout")
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "browser disconnect during held readiness settles promptly and emits no slow warning",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const gate = await holdRecorderState(fixture.context, fixture.page)
      let attaching: Promise<BrowserRecording> | null = null
      let recording: BrowserRecording | null = null
      try {
        attaching = BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        attaching.catch(() => undefined)
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        const disconnected = fixture.browser.close().catch(() => undefined)
        const settled = await Promise.race([
          attaching.then(
            (opened) => {
              recording = opened
              return "resolved" as const
            },
            () => "rejected" as const,
          ),
          wait(2_500).then(() => "timeout" as const),
        ])
        expect(settled).not.toBe("timeout")
        await disconnected
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await settleHeldAttach(recording, attaching, gate)
        await fixture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "real recorder mode reply readies the observer within the readiness budget without a slow warning",
    async () => {
      const capture = await openByEngine(engine, "/form")
      try {
        // Firefox attach measures only the readiness wait; Chromium start also launches the browser.
        if (engine === "firefox") {
          expect(capture.attachMs).toBeDefined()
          expect(capture.attachMs ?? Number.POSITIVE_INFINITY).toBeLessThan(4_500)
        }
        expect(capture.warnings).toEqual([])
        await waitForRecordingMode(capture.page, 1_000)
        await capture.page.locator("#action").click()
        await expect.poll(() => configs(capture).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(capture.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "input during _stopRecording after a none state reply adds no early gap",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      const scope = fixture.context as unknown as { _stopRecording: () => Promise<void> }
      const originalStop = scope._stopRecording.bind(fixture.context)
      let releaseStopReply: (() => void) | null = null
      const stopReplyGate = new Promise<void>((resolve) => {
        releaseStopReply = resolve
      })
      let signalStopCalled: (() => void) | null = null
      const stopCalled = new Promise<void>((resolve) => {
        signalStopCalled = resolve
      })
      scope._stopRecording = (): Promise<void> => {
        signalStopCalled?.()
        signalStopCalled = null
        const real = originalStop()
        real.catch(() => undefined)
        return stopReplyGate.then(() => real)
      }
      let recording: BrowserRecording | null = null
      try {
        recording = await BrowserRecording.attach(fixture.page, recordingOptions(engine, {}, buffers))
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.evaluate(() => {
          const scope = window as unknown as Record<string, unknown>
          const observed = scope["__pw_recorderState"] as (...args: unknown[]) => unknown
          const originalThen = Promise.prototype.then
          scope["__pw_recorderState"] = (...args: unknown[]): unknown => {
            const result = observed(...args)
            try {
              if (result !== null && typeof result === "object" && typeof (result as { then?: unknown }).then === "function") {
                originalThen.call(
                  result,
                  (state: unknown) => {
                    let mode: unknown
                    try {
                      if (state !== null && typeof state === "object") mode = (state as { readonly mode?: unknown }).mode
                    } catch {
                      mode = undefined
                    }
                    if (mode === "none") setTimeout(() => (scope["__testStoppedModeApplied"] = true), 0)
                  },
                  () => undefined,
                )
              }
            } catch {
              // The test probe never blocks the page.
            }
            return result
          }
        })
        const stopping = recording.stop()
        stopping.catch(() => undefined)
        await Promise.race([
          stopCalled,
          wait(WAIT_MS).then(() => {
            throw new Error("_stopRecording was not requested")
          }),
        ])
        await expect.poll(
          () => fixture.page.evaluate(() => (window as unknown as Record<string, unknown>)["__testStoppedModeApplied"] === true),
          { timeout: WAIT_MS },
        ).toBe(true)
        await fixture.page.keyboard.press("Shift")
        await wait(100)
        releaseStopReply?.()
        releaseStopReply = null
        await stopping
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(inputGapsFromSteps(buffers.steps)).toHaveLength(0)
        expect(buffers.warnings).not.toContain(INPUT_WARNING)
      } finally {
        releaseStopReply?.()
        scope._stopRecording = originalStop
        await recording?.stop().catch(() => undefined)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "held busy-on-hook next page at delays 0/250/800 ms settles the site click, gap and later click",
    async () => {
      for (const delayMs of [0, 250, 800]) {
        const capture = await openByEngine(engine, "/busy-first")
        let gate: RecorderStateGate | null = null
        try {
          await waitForRecordingMode(capture.page, WAIT_MS)
          gate = await holdRecorderState(capture.page.context(), capture.page)
          await capture.page.locator("#next").click()
          await capture.page.waitForURL(/\/busy$/, { waitUntil: "commit" })
          await wait(100)
          await capture.page.mouse.click(30, 20)
          await expect.poll(() => capture.page.evaluate("window.__clicked ?? 0"), { timeout: WAIT_MS }).toBe(1)
          await expect.poll(() => inputGaps(capture).length, { timeout: WAIT_MS }).toBe(1)
          expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
          await wait(delayMs)
          await gate.release()
          await waitForRecordingMode(capture.page, WAIT_MS)
          await capture.page.locator("#action").click()
          await expect.poll(
            () =>
              configs(capture).some(
                (config) =>
                  config.action === "click" && config.locator.kind === "role" && config.locator.name === "Busy Action",
              ),
            { timeout: WAIT_MS },
          ).toBe(true)
          await capture.recording.stop()
          await expectEndedOnce(capture)
          expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
          expect(capture.warnings).toEqual([INPUT_WARNING])
        } finally {
          await gate?.release().catch(() => undefined)
          await capture.cleanup()
        }
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )
})

describe("chromium recording readiness", () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it(
    "start waits for the recorder mode after the initial navigation and resolves on release without a slow warning",
    async () => {
      let gate: RecorderStateGate | null = null
      const intercept = interceptChromiumLaunch(async (context) => {
        gate = await holdRecorderState(context)
      })
      let starting: Promise<Capture> | null = null
      let capture: Capture | null = null
      try {
        starting = openStartedChromium("/form")
        starting.catch(() => undefined)
        await expect.poll(() => gate !== null, { timeout: WAIT_MS }).toBe(true)
        const activeGate = gate
        if (activeGate === null) throw new Error("gate was not installed before the start page")
        await expect.poll(() => activeGate.pending(), { timeout: WAIT_MS }).toBeGreaterThan(0)
        let settled = false
        void starting.then(
          () => {
            settled = true
          },
          () => {
            settled = true
          },
        )
        await wait(200)
        expect(settled).toBe(false)
        await activeGate.release()
        capture = await starting
        expect(capture.warnings).toEqual([])
        await waitForRecordingMode(capture.page, WAIT_MS)
        await capture.page.locator("#action").click()
        await expect.poll(() => configs(capture).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(capture.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await gate?.release().catch(() => undefined)
        if (capture !== null) await capture.cleanup()
        else if (starting !== null) {
          const resolved = await Promise.race([starting.catch(() => null), wait(3_000).then(() => null)])
          if (resolved !== null) await resolved.cleanup()
        }
        intercept.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "explicit-context attach with a real mode reply is ready within budget and records normally",
    async () => {
      const fixture = await setupExplicitPage("chromium", "/form")
      const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
      let recording: BrowserRecording | null = null
      try {
        const started = Date.now()
        recording = await BrowserRecording.attach(fixture.page, recordingOptions("chromium", {}, buffers))
        expect(Date.now() - started).toBeLessThan(4_500)
        expect(buffers.warnings).toEqual([])
        await waitForRecordingMode(fixture.page, 1_000)
        await fixture.page.locator("#action").click()
        await expect.poll(() => configsFromSteps(buffers.steps).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await recording.stop()
        await expect.poll(() => buffers.ended, { timeout: WAIT_MS }).toBe(1)
        expect(buffers.warnings).not.toContain(SLOW_WARNING)
      } finally {
        await recording?.stop().catch(() => undefined)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "attach busy-on-hook next page at delays 0/250/800 ms settles the site click, gap and later click",
    async () => {
      for (const delayMs of [0, 250, 800]) {
        const capture = await openExplicitAttach("chromium", "/busy-first")
        let gate: RecorderStateGate | null = null
        try {
          await waitForRecordingMode(capture.page, WAIT_MS)
          gate = await holdRecorderState(capture.page.context(), capture.page)
          await capture.page.locator("#next").click()
          await capture.page.waitForURL(/\/busy$/, { waitUntil: "commit" })
          await wait(100)
          await capture.page.mouse.click(30, 20)
          await expect.poll(() => capture.page.evaluate("window.__clicked ?? 0"), { timeout: WAIT_MS }).toBe(1)
          await expect.poll(() => inputGaps(capture).length, { timeout: WAIT_MS }).toBe(1)
          expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
          await wait(delayMs)
          await gate.release()
          await waitForRecordingMode(capture.page, WAIT_MS)
          await capture.page.locator("#action").click()
          await expect.poll(
            () =>
              configs(capture).some(
                (config) =>
                  config.action === "click" && config.locator.kind === "role" && config.locator.name === "Busy Action",
              ),
            { timeout: WAIT_MS },
          ).toBe(true)
          await capture.recording.stop()
          await expectEndedOnce(capture)
          expect(inputGaps(capture)).toEqual([{ action: "needs-review", reason: "input-before-recorder" }])
          expect(capture.warnings).toEqual([INPUT_WARNING])
        } finally {
          await gate?.release().catch(() => undefined)
          await capture.cleanup()
        }
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )
})
