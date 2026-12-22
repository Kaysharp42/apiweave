import { getEventListeners } from "node:events"
import { createServer, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, firefox, type Browser, type BrowserContext, type Page } from "playwright-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording, type RecordingListener, type RecordingOptions } from "../recording"
import { navigationFailure } from "../step"
import { PAGE_VIEWPORT } from "../session"
import { waitForRecordingMode } from "./support/recording_mode"

const WAIT_MS = 5_000
const CANCEL_WAIT_MS = 4_000
const START_FAILURE_WAIT_MS = 15_000
const MARKER = "M0PWACQUIRE73xzq"
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const FORM_PAGE = `<!doctype html><meta charset="utf-8"><title>Acquire</title>
<button id="action" type="button">Acquire Action</button>`
const HELD_PAGE = `<!doctype html><meta charset="utf-8"><title>Held</title>
<button id="action" type="button">${MARKER}</button>`

const PAGES: Readonly<Record<string, string>> = {
  "/form": FORM_PAGE,
  "/held": HELD_PAGE,
}

let channel: BrowserChannel | undefined
let server: Server
let base: string
let heldResponses: ServerResponse[] = []
const heldWaiters: Array<() => void> = []

function nextHeldRequest(): Promise<void> {
  return new Promise((resolve) => heldWaiters.push(resolve))
}

function releaseHeldNavigation(): void {
  const pages = heldResponses
  heldResponses = []
  for (const response of pages) {
    try {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(HELD_PAGE)
    } catch {
      // The cancelled browser closed the connection first.
    }
  }
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    if (path === "/held") {
      heldResponses.push(response)
      const notify = heldWaiters.shift()
      notify?.()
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

afterEach(() => {
  releaseHeldNavigation()
})

afterAll(async () => {
  releaseHeldNavigation()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

interface CaptureBuffers {
  readonly steps: RecordedBrowserStep[]
  readonly warnings: string[]
  readonly events: string[]
  ended: number
}

function buffers(): CaptureBuffers {
  return { steps: [], warnings: [], events: [], ended: 0 }
}

function captureListener(target: CaptureBuffers): RecordingListener {
  return {
    step: (step) => {
      target.steps.push(step)
      target.events.push("step")
    },
    warning: (warning) => {
      target.warnings.push(warning)
      target.events.push("warning")
    },
    ended: () => {
      target.ended += 1
      target.events.push("ended")
    },
  }
}

function recordingOptions(signal: AbortSignal | undefined, target: CaptureBuffers, tag: string): RecordingOptions {
  let next = 0
  return {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `acquire-${tag}-${++next}`,
    listener: captureListener(target),
    throttleMs: 20,
    ...(signal === undefined ? {} : { signal }),
  }
}

type Settled<T> =
  | { readonly status: "fulfilled"; readonly value: T }
  | { readonly status: "rejected"; readonly reason: unknown }
  | { readonly status: "pending" }

function settleWithin<T>(promise: Promise<T>, ms: number): Promise<Settled<T>> {
  return Promise.race([
    promise.then(
      (value): Settled<T> => ({ status: "fulfilled", value }),
      (reason: unknown): Settled<T> => ({ status: "rejected", reason }),
    ),
    wait(ms).then((): Settled<T> => ({ status: "pending" })),
  ])
}

async function rejectionWithin<T>(promise: Promise<T>, ms: number): Promise<Error> {
  const settled = await settleWithin(promise, ms)
  if (settled.status !== "rejected") throw new Error(`expected a cancellation rejection, got ${settled.status}`)
  if (!(settled.reason instanceof Error)) throw new Error("expected an Error rejection")
  return settled.reason
}

async function disposeStartup(promise: Promise<BrowserRecording>, ms = 4_000): Promise<void> {
  const settled = await settleWithin(promise, ms)
  if (settled.status === "fulfilled") await settled.value.stop().catch(() => undefined)
}

function configsFromSteps(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of steps) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

function expectNoMarker(texts: readonly string[]): void {
  for (const text of texts) expect(text).not.toContain(MARKER)
}

function spyConsole(): { readonly calls: string[]; readonly restore: () => void } {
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

interface LaunchProbe {
  readonly browser: Promise<Browser>
  readonly contexts: BrowserContext[]
  readonly current: () => Browser | null
  readonly restore: () => void
}

/** Test-only: observe the browser and context that `chromium.launch` creates, optionally holding or wrapping them. */
function interceptChromiumLaunch(
  hooks: {
    readonly afterLaunch?: (browser: Browser) => Promise<void> | void
    readonly onContext?: (context: BrowserContext) => Promise<void> | void
  } = {},
): LaunchProbe {
  let resolveBrowser: (browser: Browser) => void = () => undefined
  const browserPromise = new Promise<Browser>((resolve) => {
    resolveBrowser = resolve
  })
  let captured: Browser | null = null
  const contexts: BrowserContext[] = []
  const target = chromium as unknown as Record<string, unknown>
  const original = chromium.launch as unknown as (this: unknown, options?: unknown) => Promise<Browser>
  const hadOwn = Object.prototype.hasOwnProperty.call(chromium, "launch")
  const ownDescriptor = Object.getOwnPropertyDescriptor(chromium, "launch")
  const patched = async function (this: unknown, options?: unknown): Promise<Browser> {
    const browser = await original.call(this, options)
    captured = browser
    resolveBrowser(browser)
    const originalNewContext = browser.newContext.bind(browser) as unknown as (
      ...args: readonly unknown[]
    ) => Promise<BrowserContext>
    const writableBrowser = browser as unknown as {
      newContext: (...args: readonly unknown[]) => Promise<BrowserContext>
    }
    writableBrowser.newContext = async (...args: readonly unknown[]): Promise<BrowserContext> => {
      const context = await originalNewContext(...args)
      contexts.push(context)
      if (hooks.onContext !== undefined) await hooks.onContext(context)
      return context
    }
    if (hooks.afterLaunch !== undefined) await hooks.afterLaunch(browser)
    return browser
  }
  Object.defineProperty(chromium, "launch", {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: false,
  })
  return {
    browser: browserPromise,
    contexts,
    current: () => captured,
    restore: () => {
      if (hadOwn && ownDescriptor !== undefined) Object.defineProperty(chromium, "launch", ownDescriptor)
      else delete target["launch"]
    },
  }
}

function patchChromiumLaunch(patched: (this: unknown, options?: unknown) => Promise<Browser>): LaunchProbe {
  const target = chromium as unknown as Record<string, unknown>
  const hadOwn = Object.prototype.hasOwnProperty.call(chromium, "launch")
  const ownDescriptor = Object.getOwnPropertyDescriptor(chromium, "launch")
  Object.defineProperty(chromium, "launch", {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: false,
  })
  return {
    browser: new Promise<Browser>(() => undefined),
    contexts: [],
    current: () => null,
    restore: () => {
      if (hadOwn && ownDescriptor !== undefined) Object.defineProperty(chromium, "launch", ownDescriptor)
      else delete target["launch"]
    },
  }
}

function trackClose(browser: Browser): () => number {
  const original = browser.close.bind(browser)
  let calls = 0
  const writable = browser as unknown as { close: () => Promise<void> }
  writable.close = async (): Promise<void> => {
    calls += 1
    return original()
  }
  return () => calls
}

/** In a page: hold Playwright's `__pw_recorderState` binding results until this gate is released. */
function installHoldRecorderStateInPage(key: string): void {
  if (window.top !== window) return
  const stateSymbol = Symbol.for(`apiweave.test.holdRecorderState:${key}`)
  if (Object.getOwnPropertyDescriptor(globalThis, stateSymbol) !== undefined) return
  let held = true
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
  const release = (): void => {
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
  pending(page?: Page): Promise<number>
  release(): Promise<void>
}

async function holdRecorderState(context: BrowserContext, page?: Page): Promise<RecorderStateGate> {
  const key = `apiweave_acquire_state_${Math.random().toString(36).slice(2)}`
  const symbolKey = `apiweave.test.holdRecorderState:${key}`
  await context.addInitScript(installHoldRecorderStateInPage, key)
  if (page !== undefined) await page.evaluate(installHoldRecorderStateInPage, key)
  let released = false
  return {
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
            await frame.evaluate((name: string): void => {
              const symbol = Symbol.for(name)
              const descriptor = Object.getOwnPropertyDescriptor(globalThis, symbol)
              const state = descriptor?.value as { readonly release?: () => void } | undefined
              if (state !== undefined && typeof state.release === "function") state.release()
            }, symbolKey)
          } catch {
            // Closed, crashed or navigating frames carry no queue to drain.
          }
        }
      }
    },
  }
}

interface BindingGate {
  readonly arrived: Promise<void>
  readonly release: () => void
}

/** Hold the input observer's `exposeBinding` call so startup waits in observer installation. */
function holdExposeBinding(context: BrowserContext): BindingGate {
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
    arrivedResolve?.()
    arrivedResolve = null
    await gate
    return original(name, ...args)
  }
  return {
    arrived,
    release: () => {
      releaseResolve?.()
      releaseResolve = null
    },
  }
}

async function launchExplicit(engine: Engine): Promise<Browser> {
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    return chromium.launch({ headless: true, channel })
  }
  return firefox.launch({ headless: true })
}

interface ExplicitFixture {
  readonly browser: Browser
  readonly context: BrowserContext
  readonly page: Page
  readonly cleanup: () => Promise<void>
}

async function setupExplicitPage(engine: Engine, path: string): Promise<ExplicitFixture> {
  const browser = await launchExplicit(engine)
  try {
    const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
    const page = await context.newPage()
    await page.goto(`${base}${path}`, { waitUntil: "load" })
    return {
      browser,
      context,
      page,
      cleanup: async () => {
        await browser.close().catch(() => undefined)
      },
    }
  } catch (error) {
    await browser.close().catch(() => undefined)
    throw error
  }
}

function startOptions(engine: Engine, path: string, signal: AbortSignal | undefined, target: CaptureBuffers): RecordingOptions & {
  readonly launch: { readonly headless: boolean; readonly channel?: BrowserChannel }
  readonly startUrl: string
} {
  if (channel === undefined) throw new Error("Chromium is required")
  return {
    ...recordingOptions(signal, target, `start-${engine}`),
    launch: { headless: true, channel },
    startUrl: `${base}${path}`,
  }
}

/** A loopback address whose ephemeral port is closed immediately, refused before any page loads. */
async function refusedAddress(marker: string): Promise<string> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return `http://user:${marker}@127.0.0.1:${port}/?token=${marker}`
}

async function waitForStartGate(gate: RecorderStateGate, probe: LaunchProbe): Promise<void> {
  await expect
    .poll(
      async () => {
        const page = probe.current()?.contexts()[0]?.pages()[0]
        return page === undefined ? 0 : gate.pending(page)
      },
      { timeout: WAIT_MS },
    )
    .toBeGreaterThan(0)
}

describe.each(ENGINES)("%s recording acquisition on attach", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "cancellation while observer installation is held closes the browser promptly and silently",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      const gate = holdExposeBinding(fixture.context)
      const attaching = BrowserRecording.attach(
        fixture.page,
        recordingOptions(controller.signal, target, `attach-observer-${engine}`),
      )
      void attaching.catch(() => undefined)
      try {
        const arrived = await Promise.race([gate.arrived.then(() => true), wait(WAIT_MS).then(() => false)])
        expect(arrived).toBe(true)
        controller.abort(new Error(MARKER))
        const error = await rejectionWithin(attaching, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(fixture.browser.isConnected()).toBe(false)
        expect(fixture.page.isClosed()).toBe(true)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
        expectNoMarker([JSON.stringify({ steps: target.steps, warnings: target.warnings })])
      } finally {
        gate.release()
        logs.restore()
        await disposeStartup(attaching)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "cancellation while recorder readiness is held rejects before the readiness budget and closes the browser",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      const gate = await holdRecorderState(fixture.context, fixture.page)
      const attaching = BrowserRecording.attach(
        fixture.page,
        recordingOptions(controller.signal, target, `attach-ready-${engine}`),
      )
      void attaching.catch(() => undefined)
      try {
        await expect.poll(() => gate.pending(fixture.page), { timeout: WAIT_MS }).toBeGreaterThan(0)
        const abortedAt = Date.now()
        controller.abort(new Error(MARKER))
        const error = await rejectionWithin(attaching, CANCEL_WAIT_MS)
        expect(Date.now() - abortedAt).toBeLessThan(CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(fixture.browser.isConnected()).toBe(false)
        expect(fixture.page.isClosed()).toBe(true)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.warnings).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
      } finally {
        await gate.release().catch(() => undefined)
        logs.restore()
        await disposeStartup(attaching)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "pre-aborted attach rejects without changing the page or browser and installs no observer",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const controller = new AbortController()
      controller.abort(new Error(MARKER))
      const target = buffers()
      const logs = spyConsole()
      const attaching = BrowserRecording.attach(
        fixture.page,
        recordingOptions(controller.signal, target, `attach-pre-${engine}`),
      )
      void attaching.catch(() => undefined)
      try {
        const error = await rejectionWithin(attaching, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(fixture.browser.isConnected()).toBe(true)
        expect(fixture.page.isClosed()).toBe(false)
        expect(await fixture.page.title()).toBe("Acquire")
        expect(
          await fixture.page.evaluate(() =>
            Object.getOwnPropertySymbols(window).some((symbol) =>
              String(symbol).startsWith("Symbol(apiweave.recording.inputObserver:"),
            ),
          ),
        ).toBe(false)
        expect(await fixture.page.evaluate("typeof window.__pw_refreshOverlay")).toBe("undefined")
        expectNoMarker(logs.calls)
      } finally {
        logs.restore()
        await disposeStartup(attaching)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "successful attach transfers ownership: a later abort does nothing and normal Stop ends once",
    async () => {
      const fixture = await setupExplicitPage(engine, "/form")
      const controller = new AbortController()
      const target = buffers()
      let recording: BrowserRecording | null = null
      try {
        recording = await BrowserRecording.attach(
          fixture.page,
          recordingOptions(controller.signal, target, `attach-ok-${engine}`),
        )
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        controller.abort(new Error(MARKER))
        await wait(150)
        expect(fixture.browser.isConnected()).toBe(true)
        expect(fixture.page.isClosed()).toBe(false)
        await waitForRecordingMode(fixture.page, WAIT_MS)
        await fixture.page.locator("#action").click()
        await expect
          .poll(
            () =>
              configsFromSteps(target.steps).some(
                (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Acquire Action",
              ),
            { timeout: WAIT_MS },
          )
          .toBe(true)
        await recording.stop()
        await expect.poll(() => target.ended, { timeout: WAIT_MS }).toBe(1)
        expect(target.events.filter((event) => event === "ended")).toHaveLength(1)
        expect(fixture.browser.isConnected()).toBe(false)
        expectNoMarker([JSON.stringify({ steps: target.steps, warnings: target.warnings })])
      } finally {
        await recording?.stop().catch(() => undefined)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})

describe("chromium recording acquisition on start and failures", () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it(
    "pre-aborted start rejects before launching a browser and adds no listener",
    async () => {
      const controller = new AbortController()
      controller.abort(new Error(MARKER))
      const target = buffers()
      const logs = spyConsole()
      let launches = 0
      const probe = patchChromiumLaunch(async () => {
        launches += 1
        throw new Error("unexpected browser launch")
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      try {
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(launches).toBe(0)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expectNoMarker(logs.calls)
      } finally {
        logs.restore()
        probe.restore()
        await disposeStartup(starting)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "abort while launch is pending closes the late-acquired browser once with a sanitized rejection",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      let releaseLaunch: () => void = () => undefined
      const launchGate = new Promise<void>((resolve) => {
        releaseLaunch = resolve
      })
      let closeCount = (): number => 0
      const probe = interceptChromiumLaunch({
        afterLaunch: async (browser) => {
          closeCount = trackClose(browser)
          await launchGate
        },
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      try {
        const browser = await probe.browser
        controller.abort(new Error(MARKER))
        releaseLaunch()
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(browser.isConnected()).toBe(false)
        expect(closeCount()).toBe(1)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
        await probe.browser
      } finally {
        releaseLaunch()
        logs.restore()
        await disposeStartup(starting)
        const browser = probe.current()
        if (browser !== null) await browser.close().catch(() => undefined)
        probe.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "launch rejection after abort yields cancellation, not the raw rejection or its marker",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      let releaseLaunch: () => void = () => undefined
      const launchGate = new Promise<void>((resolve) => {
        releaseLaunch = resolve
      })
      let signalLaunchStarted: () => void = () => undefined
      const launchStarted = new Promise<void>((resolve) => {
        signalLaunchStarted = resolve
      })
      const probe = patchChromiumLaunch(async () => {
        signalLaunchStarted()
        await launchGate
        throw new Error(`${MARKER} launch failed`)
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      try {
        await launchStarted
        controller.abort(new Error("cancel"))
        releaseLaunch()
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
      } finally {
        releaseLaunch()
        logs.restore()
        probe.restore()
        await disposeStartup(starting)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "cancellation while start observer installation is held rejects promptly, closes once and silences the listener",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      let closeCount = (): number => 0
      let resolveGate: (gate: BindingGate) => void = () => undefined
      const gateReady = new Promise<BindingGate>((resolve) => {
        resolveGate = resolve
      })
      const probe = interceptChromiumLaunch({
        afterLaunch: (browser) => {
          closeCount = trackClose(browser)
        },
        onContext: (context) => {
          resolveGate(holdExposeBinding(context))
        },
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      let gate: BindingGate | null = null
      try {
        gate = await gateReady
        const arrived = await Promise.race([gate.arrived.then(() => true), wait(WAIT_MS).then(() => false)])
        expect(arrived).toBe(true)
        const browser = await probe.browser
        controller.abort(new Error(MARKER))
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(browser.isConnected()).toBe(false)
        expect(closeCount()).toBe(1)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
      } finally {
        gate?.release()
        logs.restore()
        await disposeStartup(starting)
        const browser = probe.current()
        if (browser !== null) await browser.close().catch(() => undefined)
        probe.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "cancellation during a held start navigation closes the browser before the navigation timeout",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      let closeCount = (): number => 0
      const held = nextHeldRequest()
      const probe = interceptChromiumLaunch({
        afterLaunch: (browser) => {
          closeCount = trackClose(browser)
        },
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/held", controller.signal, target))
      void starting.catch(() => undefined)
      try {
        const [browser] = await Promise.all([probe.browser, held])
        controller.abort(new Error(MARKER))
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(browser.isConnected()).toBe(false)
        expect(closeCount()).toBe(1)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
        expectNoMarker([JSON.stringify({ steps: target.steps, warnings: target.warnings })])
      } finally {
        releaseHeldNavigation()
        logs.restore()
        await disposeStartup(starting)
        const browser = probe.current()
        if (browser !== null) await browser.close().catch(() => undefined)
        probe.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "cancellation during held start readiness rejects before the readiness budget, closes once and emits no slow warning",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      const logs = spyConsole()
      let closeCount = (): number => 0
      let resolveGate: (gate: RecorderStateGate) => void = () => undefined
      const gateReady = new Promise<RecorderStateGate>((resolve) => {
        resolveGate = resolve
      })
      const probe = interceptChromiumLaunch({
        afterLaunch: (browser) => {
          closeCount = trackClose(browser)
        },
        onContext: async (context) => {
          resolveGate(await holdRecorderState(context))
        },
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      let gate: RecorderStateGate | null = null
      try {
        gate = await gateReady
        await waitForStartGate(gate, probe)
        const browser = await probe.browser
        const abortedAt = Date.now()
        controller.abort(new Error(MARKER))
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(Date.now() - abortedAt).toBeLessThan(CANCEL_WAIT_MS)
        expect(error.message).toMatch(/cancel/i)
        expect(error.message).not.toContain(MARKER)
        expect(browser.isConnected()).toBe(false)
        expect(closeCount()).toBe(1)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.warnings).toEqual([])
        expect(target.ended).toBe(0)
        expectNoMarker(logs.calls)
      } finally {
        await gate?.release().catch(() => undefined)
        logs.restore()
        await disposeStartup(starting)
        const browser = probe.current()
        if (browser !== null) await browser.close().catch(() => undefined)
        probe.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "start failure after acquisition closes the browser once and removes the abort listener",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      let closeCount = (): number => 0
      const probe = interceptChromiumLaunch({
        afterLaunch: (browser) => {
          closeCount = trackClose(browser)
        },
        onContext: async () => {
          throw new Error("context setup failed")
        },
      })
      const starting = BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
      void starting.catch(() => undefined)
      try {
        const error = await rejectionWithin(starting, CANCEL_WAIT_MS)
        expect(error).toBeInstanceOf(Error)
        const browser = await probe.browser
        expect(browser.isConnected()).toBe(false)
        expect(closeCount()).toBe(1)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
      } finally {
        await disposeStartup(starting)
        const browser = probe.current()
        if (browser !== null) await browser.close().catch(() => undefined)
        probe.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "attach failure after acquisition closes the browser and removes the abort listener",
    async () => {
      const fixture = await setupExplicitPage("chromium", "/form")
      const controller = new AbortController()
      const target = buffers()
      const scope = fixture.context as unknown as { exposeBinding: (...args: unknown[]) => Promise<void> }
      const original = scope.exposeBinding.bind(fixture.context)
      scope.exposeBinding = async (): Promise<void> => {
        throw new Error("observer install failed")
      }
      const attaching = BrowserRecording.attach(
        fixture.page,
        recordingOptions(controller.signal, target, "attach-failure"),
      )
      void attaching.catch(() => undefined)
      try {
        const error = await rejectionWithin(attaching, CANCEL_WAIT_MS)
        expect(error).toBeInstanceOf(Error)
        expect(fixture.browser.isConnected()).toBe(false)
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        expect(target.events).toEqual([])
        expect(target.ended).toBe(0)
      } finally {
        scope.exposeBinding = original
        await disposeStartup(attaching)
        await fixture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "successful start transfers ownership: a later abort does nothing and normal Stop ends once",
    async () => {
      const controller = new AbortController()
      const target = buffers()
      let recording: BrowserRecording | null = null
      try {
        recording = await BrowserRecording.start(startOptions("chromium", "/form", controller.signal, target))
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
        const page = recording.page
        if (page === null) throw new Error("BrowserRecording started without a page")
        const browser = page.context().browser()
        if (browser === null) throw new Error("Recording page has no browser")
        controller.abort(new Error(MARKER))
        await wait(150)
        expect(browser.isConnected()).toBe(true)
        expect(page.isClosed()).toBe(false)
        await waitForRecordingMode(page, WAIT_MS)
        await page.locator("#action").click()
        await expect
          .poll(
            () =>
              configsFromSteps(target.steps).some(
                (config) => config.action === "click" && config.locator.kind === "role" && config.locator.name === "Acquire Action",
              ),
            { timeout: WAIT_MS },
          )
          .toBe(true)
        await recording.stop()
        await expect.poll(() => target.ended, { timeout: WAIT_MS }).toBe(1)
        expect(target.events.filter((event) => event === "ended")).toHaveLength(1)
        expect(browser.isConnected()).toBe(false)
        expectNoMarker([JSON.stringify({ steps: target.steps, warnings: target.warnings })])
      } finally {
        await recording?.stop().catch(() => undefined)
        const page = recording?.page ?? null
        const browser = page?.context().browser() ?? null
        await browser?.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})

describe("chromium start page failure safety", () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it(
    "a refused start page names the network code and never its address",
    async () => {
      const marker = "M0PWSTARTURL73xzq"
      const target = buffers()
      const logs = spyConsole()
      const startUrl = await refusedAddress(marker)
      const starting = BrowserRecording.start({
        ...startOptions("chromium", "/form", undefined, target),
        startUrl,
      })
      void starting.catch(() => undefined)
      try {
        const error = await rejectionWithin(starting, START_FAILURE_WAIT_MS)
        expect(error.message).toBe("Browser step: the start page could not be opened: net::ERR_CONNECTION_REFUSED")
        expect(error.message).not.toContain(marker)
        expectNoMarker(logs.calls)
        expect(target.events).toEqual([])
        expect(target.steps).toEqual([])
        expect(target.warnings).toEqual([])
        expect(target.ended).toBe(0)
      } finally {
        logs.restore()
        await disposeStartup(starting)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it("navigationFailure never quotes Playwright's message", () => {
    const marker = "m25-fake-playwright-73xzq"
    const timeout = new Error(
      `page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "https://user:${marker}@example.test/?token=${marker}"`,
    )
    timeout.name = "TimeoutError"
    const cases: ReadonlyArray<{ readonly label: string; readonly error: unknown; readonly expected: string }> = [
      {
        label: "network code",
        error: new Error(
          `page.goto: net::ERR_CONNECTION_REFUSED at http://user:${marker}@example.test/?token=${marker}\nCall log:\n  - navigating to "http://example.test/?token=${marker}"`,
        ),
        expected: "net::ERR_CONNECTION_REFUSED",
      },
      {
        label: "firefox unknown host",
        error: new Error(
          `page.goto: NS_ERROR_UNKNOWN_HOST\nCall log:\n  - navigating to "https://user:${marker}@example.test/?token=${marker}"`,
        ),
        expected: "NS_ERROR_UNKNOWN_HOST",
      },
      {
        label: "firefox aborted frame",
        error: new Error(
          `page.goto: NS_BINDING_ABORTED; maybe frame was detached?\nCall log:\n  - navigating to "https://user:${marker}@example.test/?token=${marker}"`,
        ),
        expected: "NS_BINDING_ABORTED",
      },
      {
        label: "firefox certificate",
        error: new Error(
          `page.goto: SSL_ERROR_UNKNOWN\nCall log:\n  - navigating to "https://user:${marker}@example.test/?token=${marker}"`,
        ),
        expected: "SSL_ERROR_UNKNOWN",
      },
      { label: "timeout", error: timeout, expected: "it did not finish loading within 30s" },
      {
        label: "download",
        error: new Error(`page.goto: Download is starting\nCall log:\n  - ${marker}`),
        expected: "the address starts a download instead of opening a page",
      },
      {
        label: "closed",
        error: new Error(`page.goto: Target page, context or browser has been closed (${marker})`),
        expected: "the browser was closed",
      },
      {
        label: "generic",
        error: new Error(`page.goto: something else at http://example.test/?token=${marker}`),
        expected: "the browser could not load it",
      },
      {
        label: "interrupted navigation",
        error: new Error(
          `page.goto: Navigation to "https://user:${marker}@example.test/" is interrupted by another navigation to "https://example.test/next?token=${marker}"`,
        ),
        expected: "the browser could not load it",
      },
      {
        label: "non-error",
        error: { message: `page.goto: net::ERR_FAILED at http://example.test/?token=${marker}` },
        expected: "the browser could not load it",
      },
      {
        label: "ERR marker in a URL only",
        error: new Error(`page.goto: failed at http://example.test/?q=net::ERR_MARKER at ${marker}`),
        expected: "the browser could not load it",
      },
    ]
    for (const row of cases) {
      const reason = navigationFailure(row.error, 30_000)
      expect(reason, row.label).toBe(row.expected)
      expect(reason, row.label).not.toContain(marker)
      expect(reason, row.label).not.toContain("net::ERR_MARKER")
    }
  })
})
