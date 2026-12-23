import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, firefox, type Browser, type BrowserContext, type Page } from "playwright-core"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { installInputObserver, waitForRecorder, type InputSignal } from "../input_observer"
import { PAGE_VIEWPORT } from "../session"

const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
const MARKER = "M0PWLEAK73xzq"
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const BUTTON_PAGE = `<!doctype html><meta charset="utf-8"><title>Observer</title>
<button id="btn" type="button">Button</button>`
const SECOND_PAGE = `<!doctype html><meta charset="utf-8"><title>Second</title>
<button id="btn" type="button">Second</button>`
const FRAME_PAGE = `<!doctype html><meta charset="utf-8"><title>Frame</title>
<button id="btn" type="button">Main</button>
<iframe id="frame" srcdoc="<button id='inner' type='button'>Inner</button>" style="width:200px;height:80px"></iframe>`

let channel: BrowserChannel | undefined

beforeAll(async () => {
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

interface ObserverHarness {
  readonly browser: Browser
  readonly context: BrowserContext
  readonly page: Page
  readonly signals: InputSignal[]
  readonly name: string
  readonly cleanup: () => Promise<void>
}

async function launchObserverPage(engine: Engine): Promise<{ browser: Browser; context: BrowserContext; page: Page }> {
  if (engine === "chromium" && channel === undefined) throw new Error("Chromium is required")
  const browser =
    engine === "chromium"
      ? await chromium.launch({ headless: true, channel: channel! })
      : await firefox.launch({ headless: true })
  try {
    const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
    const page = await context.newPage()
    return { browser, context, page }
  } catch (error) {
    await browser.close().catch(() => undefined)
    throw error
  }
}

async function openObserver(engine: Engine, html = BUTTON_PAGE): Promise<ObserverHarness> {
  const { browser, context, page } = await launchObserverPage(engine)
  try {
    const name = `apiweave_observer_${Math.random().toString(36).slice(2)}`
    const signals: InputSignal[] = []
    await installInputObserver(context, name, (_page, signal) => {
      signals.push(signal)
    })
    await gotoHtml(page, html)
    return {
      browser,
      context,
      page,
      signals,
      name,
      cleanup: async () => {
        await browser.close().catch(() => undefined)
      },
    }
  } catch (error) {
    await browser.close().catch(() => undefined)
    throw error
  }
}

async function openSeededObserver(
  engine: Engine,
  prepare: (page: Page) => Promise<void>,
): Promise<ObserverHarness> {
  const { browser, context, page } = await launchObserverPage(engine)
  try {
    await gotoHtml(page, BUTTON_PAGE)
    await prepare(page)
    const name = `apiweave_seeded_observer_${Math.random().toString(36).slice(2)}`
    const signals: InputSignal[] = []
    await installInputObserver(
      context,
      name,
      (_sourcePage, signal) => {
        signals.push(signal)
      },
      page,
    )
    return {
      browser,
      context,
      page,
      signals,
      name,
      cleanup: async () => {
        await browser.close().catch(() => undefined)
      },
    }
  } catch (error) {
    await browser.close().catch(() => undefined)
    throw error
  }
}

async function gotoHtml(page: Page, html: string): Promise<void> {
  await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { waitUntil: "load" })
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

describe.each(ENGINES)("%s input observer", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "click fires once per trusted left click, not for synthetic, right-click or Enter activation",
    async () => {
      const harness = await openObserver(engine)
      try {
        const clicks = (): number => harness.signals.filter((signal) => signal === "click").length
        await harness.page.locator("#btn").click()
        await expect.poll(clicks, { timeout: 5_000 }).toBe(1)

        await harness.page.evaluate("document.getElementById('btn').click()")
        await wait(150)
        expect(clicks()).toBe(1)

        await harness.page.locator("#btn").click({ button: "right" })
        await wait(150)
        expect(clicks()).toBe(1)

        await harness.page.locator("#btn").focus()
        await harness.page.keyboard.press("Enter")
        await wait(150)
        expect(clicks()).toBe(1)
      } finally {
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "early fires once per top-level document and forged glass or hook without a recording reply does not suppress it",
    async () => {
      const harness = await openObserver(engine)
      try {
        const early = (): number => harness.signals.filter((signal) => signal === "early").length
        await harness.page.locator("#btn").click()
        await expect.poll(early, { timeout: 5_000 }).toBe(1)
        await harness.page.keyboard.press("KeyA")
        await wait(150)
        expect(early()).toBe(1)

        await gotoHtml(harness.page, SECOND_PAGE)
        await harness.page.evaluate(() => {
          document.body.appendChild(document.createElement("x-pw-glass"))
        })
        await harness.page.locator("#btn").click()
        await expect.poll(early, { timeout: 5_000 }).toBe(2)
        await harness.page.keyboard.press("KeyB")
        await wait(150)
        expect(early()).toBe(2)

        await gotoHtml(harness.page, BUTTON_PAGE)
        await harness.page.evaluate(() => {
          ;(window as unknown as Record<string, unknown>)["__pw_refreshOverlay"] = () => undefined
        })
        await harness.page.locator("#btn").click()
        await expect.poll(early, { timeout: 5_000 }).toBe(3)
        await harness.page.keyboard.press("KeyC")
        await wait(150)
        expect(early()).toBe(3)
      } finally {
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "the binding ignores arguments outside the closed set and never logs the marker",
    async () => {
      const logs = spyConsole()
      const harness = await openObserver(engine)
      try {
        await harness.page.evaluate(
          async ([name, marker]) => {
            const scope = window as unknown as Record<string, (...args: unknown[]) => unknown>
            const binding = scope[name]
            if (typeof binding !== "function") return
            const secret = { secret: marker }
            await Promise.all([
              Promise.resolve(binding.call(scope, "x", secret)).catch(() => undefined),
              Promise.resolve(binding.call(scope, "click", secret)).catch(() => undefined),
              Promise.resolve(binding.call(scope, marker)).catch(() => undefined),
              Promise.resolve(binding.call(scope, secret)).catch(() => undefined),
              Promise.resolve(binding.call(scope)).catch(() => undefined),
            ])
          },
          [harness.name, MARKER] as const,
        )
        await wait(200)
        expect(harness.signals).toEqual([])

        await harness.page.locator("#btn").click()
        await expect.poll(() => harness.signals.filter((signal) => signal === "click").length, { timeout: 5_000 }).toBe(1)
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
      } finally {
        logs.restore()
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "seeds into an already-open page and its existing frames (the attach path)",
    async () => {
      if (engine === "chromium" && channel === undefined) throw new Error("Chromium is required")
      const browser =
        engine === "chromium"
          ? await chromium.launch({ headless: true, channel: channel! })
          : await firefox.launch({ headless: true })
      const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
      try {
        const page = await context.newPage()
        await page.setContent(FRAME_PAGE, { waitUntil: "load" })
        const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
        if (frame === undefined) throw new Error("frame was not created")
        await frame.waitForSelector("#inner")
        const name = `apiweave_seed_${Math.random().toString(36).slice(2)}`
        const signals: InputSignal[] = []
        await installInputObserver(
          context,
          name,
          (_sourcePage, signal) => {
            signals.push(signal)
          },
          page,
        )
        await page.locator("#btn").click()
        await page.frameLocator("iframe").locator("#inner").click()
        await expect.poll(() => signals.filter((signal) => signal === "click").length, { timeout: 5_000 }).toBe(2)
      } finally {
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "recording reply suppresses early through an existing __pw_recorderState and preserves its contract",
    async () => {
      const harness = await openSeededObserver(engine, async (page) => {
        await page.evaluate(() => {
          const scope = window as unknown as Record<string, unknown>
          scope["__statePromise"] = Promise.resolve({ mode: "recording" })
          scope["__stateCalls"] = []
          scope["__pw_recorderState"] = function (this: unknown, ...args: unknown[]) {
            const calls = scope["__stateCalls"] as unknown[]
            calls.push(this, ...args)
            return scope["__statePromise"]
          }
        })
      })
      try {
        const result = await harness.page.evaluate(async () => {
          const scope = window as unknown as Record<string, unknown>
          const expected = scope["__statePromise"] as Promise<unknown>
          const wrapped = scope["__pw_recorderState"] as (...args: unknown[]) => unknown
          const marker = { probe: 1 }
          const returned = wrapped.call(marker, "arg-one", 2)
          await (returned as Promise<unknown>)
          const calls = scope["__stateCalls"] as unknown[]
          const descriptor = Object.getOwnPropertyDescriptor(window, "__pw_recorderState")
          return {
            same: returned === expected,
            sameThis: calls[0] === marker,
            args: calls.slice(1),
            configurable: descriptor?.configurable,
            writable: descriptor?.writable,
            enumerable: descriptor?.enumerable,
            isFunction: typeof descriptor?.value === "function",
          }
        })
        expect(result).toEqual({
          same: true,
          sameThis: true,
          args: ["arg-one", 2],
          configurable: true,
          writable: true,
          enumerable: true,
          isFunction: true,
        })
        await harness.page.locator("#btn").click()
        await wait(150)
        expect(harness.signals.filter((signal) => signal === "early")).toHaveLength(0)
      } finally {
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "recording reply suppresses early through the setter trap and preserves the exact promise",
    async () => {
      const harness = await openSeededObserver(engine, async () => undefined)
      try {
        const result = await harness.page.evaluate(async () => {
          const scope = window as unknown as Record<string, unknown>
          const expected = Promise.resolve({ mode: "recording" })
          scope["__statePromise"] = expected
          const calls: unknown[] = []
          scope["__stateCalls"] = calls
          scope["__pw_recorderState"] = function (this: unknown, ...args: unknown[]) {
            calls.push(this, ...args)
            return expected
          }
          const descriptor = Object.getOwnPropertyDescriptor(window, "__pw_recorderState")
          const wrapped = scope["__pw_recorderState"] as (...args: unknown[]) => unknown
          const marker = { probe: 2 }
          const returned = wrapped.call(marker, "arg-two", 3)
          await (returned as Promise<unknown>)
          return {
            same: returned === expected,
            sameThis: calls[0] === marker,
            args: calls.slice(1),
            configurable: descriptor?.configurable,
            writable: descriptor?.writable,
            enumerable: descriptor?.enumerable,
            isFunction: typeof descriptor?.value === "function",
          }
        })
        expect(result).toEqual({
          same: true,
          sameThis: true,
          args: ["arg-two", 3],
          configurable: true,
          writable: true,
          enumerable: true,
          isFunction: true,
        })
        await harness.page.locator("#btn").click()
        await wait(150)
        expect(harness.signals.filter((signal) => signal === "early")).toHaveLength(0)
      } finally {
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "none, null and rejected replies do not count, recording stays sticky, and the exact promise stays catchable",
    async () => {
      const harness = await openObserver(engine)
      try {
        const earlyCount = (): number => harness.signals.filter((signal) => signal === "early").length
        const expectEarlyOnClick = async (expected: number): Promise<void> => {
          const before = earlyCount()
          await harness.page.locator("#btn").click()
          await wait(150)
          expect(earlyCount() - before).toBe(expected)
        }

        await gotoHtml(harness.page, BUTTON_PAGE)
        expect(
          await harness.page.evaluate(async () => {
            const scope = window as unknown as Record<string, unknown>
            const expected = Promise.resolve({ mode: "none" })
            scope["__pw_recorderState"] = () => expected
            const wrapped = scope["__pw_recorderState"] as () => unknown
            const returned = wrapped()
            await (returned as Promise<unknown>)
            return returned === expected
          }),
        ).toBe(true)
        await expectEarlyOnClick(1)

        await gotoHtml(harness.page, BUTTON_PAGE)
        expect(
          await harness.page.evaluate(async () => {
            const scope = window as unknown as Record<string, unknown>
            const expected = Promise.resolve(null)
            scope["__pw_recorderState"] = () => expected
            const wrapped = scope["__pw_recorderState"] as () => unknown
            const returned = wrapped()
            await (returned as Promise<unknown>)
            return returned === expected
          }),
        ).toBe(true)
        await expectEarlyOnClick(1)

        await gotoHtml(harness.page, BUTTON_PAGE)
        expect(
          await harness.page.evaluate(async () => {
            const scope = window as unknown as Record<string, unknown>
            const expected = Promise.reject(new Error("state-rejected"))
            expected.catch(() => undefined)
            scope["__pw_recorderState"] = () => expected
            const wrapped = scope["__pw_recorderState"] as () => unknown
            const returned = wrapped()
            let caught = false
            try {
              await (returned as Promise<unknown>)
            } catch (error) {
              caught = error instanceof Error && error.message === "state-rejected"
            }
            return { same: returned === expected, caught }
          }),
        ).toEqual({ same: true, caught: true })
        await expectEarlyOnClick(1)

        await gotoHtml(harness.page, BUTTON_PAGE)
        const sticky = await harness.page.evaluate(async () => {
          const scope = window as unknown as Record<string, unknown>
          const recording = Promise.resolve({ mode: "recording" })
          const none = Promise.resolve({ mode: "none" })
          const nil = Promise.resolve(null)
          const rejecting = Promise.reject(new Error("state-rejected"))
          rejecting.catch(() => undefined)
          const replies: Array<Promise<unknown>> = [recording, none, nil, rejecting]
          scope["__pw_recorderState"] = () => replies.shift() as Promise<unknown>
          const wrapped = scope["__pw_recorderState"] as () => unknown
          const first = wrapped()
          const sameFirst = first === recording
          await (first as Promise<unknown>)
          const second = wrapped()
          const sameSecond = second === none
          await (second as Promise<unknown>)
          const third = wrapped()
          const sameThird = third === nil
          await (third as Promise<unknown>)
          const fourth = wrapped()
          const sameFourth = fourth === rejecting
          let caught = false
          try {
            await (fourth as Promise<unknown>)
          } catch (error) {
            caught = error instanceof Error && error.message === "state-rejected"
          }
          return { sameFirst, sameSecond, sameThird, sameFourth, caught }
        })
        expect(sticky).toEqual({
          sameFirst: true,
          sameSecond: true,
          sameThird: true,
          sameFourth: true,
          caught: true,
        })
        await expectEarlyOnClick(0)
      } finally {
        await harness.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "waitForRecorder returns false within its budget when the probe itself hangs",
    async () => {
      const hanging = {
        evaluate: (probe: unknown) => {
          if (typeof probe === "string") return Promise.resolve(true)
          return new Promise<never>(() => undefined)
        },
        once: () => hanging,
        off: () => hanging,
        isClosed: () => false,
        context: () => ({ browser: () => null }),
      }
      const started = Date.now()
      expect(await waitForRecorder(hanging as unknown as Page, "probe_binding", 80)).toBe(false)
      expect(Date.now() - started).toBeLessThan(1_000)
    },
    2_000,
  )

  it(
    "waitForRecorder requires its own recorded mode, ignoring forged glass, hook and unrelated symbols",
    async () => {
      const { browser, context, page } = await launchObserverPage(engine)
      try {
        await page.setContent(BUTTON_PAGE, { waitUntil: "load" })
        const name = `apiweave_wait_${Math.random().toString(36).slice(2)}`
        await page.evaluate((unrelated) => {
          document.body.appendChild(document.createElement("x-pw-glass"))
          const scope = window as unknown as Record<string, unknown>
          scope["__pw_refreshOverlay"] = () => undefined
          Object.defineProperty(globalThis, Symbol.for(unrelated), {
            value: () => true,
            configurable: false,
            writable: false,
          })
        }, "apiweave.recording.inputObserver:unrelated")
        expect(await waitForRecorder(page, name, 80)).toBe(false)

        await installInputObserver(context, name, () => undefined, page)
        expect(await waitForRecorder(page, name, 80)).toBe(false)

        await page.evaluate(async () => {
          const scope = window as unknown as Record<string, unknown>
          scope["__pw_recorderState"] = () => Promise.resolve({ mode: "recording" })
          const wrapped = scope["__pw_recorderState"] as () => unknown
          await (wrapped() as Promise<unknown>)
        })
        expect(await waitForRecorder(page, name, 1_000)).toBe(true)

        await page.close()
        expect(await waitForRecorder(page, name, 80)).toBe(false)
      } finally {
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})

interface SerializedObserverCheck {
  readonly cleanContext: boolean
  readonly listeners: number
  readonly clickListeners: number
  readonly pointerDownListeners: number
  readonly keyDownListeners: number
  readonly captureListeners: number
  readonly readyBefore: boolean
  readonly readyAfterRecording: boolean
  readonly readyAfterNone: boolean
}

it(
  "serialized page callbacks install listeners and observe recording mode without tsx helper globals",
  () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url))
    const appRoot = path.resolve(testDir, "../../../..")
    const modulePath = path.join(appRoot, "core", "runner", "browser", "input_observer.ts")
    const childSource = `
const { installInputObserver, waitForRecorder } = require(${JSON.stringify(modulePath)})
const vm = require("node:vm")
const run = async () => {
  let initializer = null
  let bindingName = ""
  const contextStub = {
    async exposeBinding() {},
    async addInitScript(script, arg) { initializer = script; bindingName = arg },
  }
  await installInputObserver(contextStub, "__probe_binding__", () => undefined)
  if (typeof initializer !== "function") throw new Error("initializer not captured")
  let readinessCallback = null
  const pageStub = {
    once() {},
    off() {},
    isClosed() { return false },
    context() { return { browser() { return null } } },
    evaluate(callback) { readinessCallback = callback; return Promise.resolve(false) },
  }
  await waitForRecorder(pageStub, bindingName, 5)
  if (typeof readinessCallback !== "function") throw new Error("readiness callback not captured")
  const initializerSource = Function.prototype.toString.call(initializer)
  const readinessSource = Function.prototype.toString.call(readinessCallback)
  const context = vm.createContext({})
  vm.runInContext("globalThis.window = globalThis; globalThis.window.top = globalThis.window; globalThis.__listeners = []; globalThis.document = { addEventListener(type, listener, capture) { globalThis.__listeners.push({ type: type, capture: capture === true }) } };", context)
  const cleanContext = vm.runInContext("typeof __name === 'undefined'", context)
  vm.runInContext("(" + initializerSource + ")(" + JSON.stringify(bindingName) + ")", context)
  const counts = vm.runInContext("(function () { const all = globalThis.__listeners; const count = function (type) { return all.filter(function (entry) { return entry.type === type; }).length; }; return { listeners: all.length, clickListeners: count('click'), pointerDownListeners: count('pointerdown'), keyDownListeners: count('keydown'), captureListeners: all.filter(function (entry) { return entry.capture; }).length }; })()", context)
  const readReady = function () { return vm.runInContext("(" + readinessSource + ")(" + JSON.stringify(bindingName) + ")", context) }
  const readyBefore = readReady()
  vm.runInContext("globalThis.__replies = [Promise.resolve({ mode: 'recording' }), Promise.resolve({ mode: 'none' })]; globalThis.__pw_recorderState = function () { return globalThis.__replies.shift(); };", context)
  await vm.runInContext("globalThis.__pw_recorderState()", context)
  const readyAfterRecording = readReady()
  await vm.runInContext("globalThis.__pw_recorderState()", context)
  const readyAfterNone = readReady()
  process.stdout.write(JSON.stringify({
    cleanContext: cleanContext === true,
    listeners: counts.listeners,
    clickListeners: counts.clickListeners,
    pointerDownListeners: counts.pointerDownListeners,
    keyDownListeners: counts.keyDownListeners,
    captureListeners: counts.captureListeners,
    readyBefore: readyBefore === true,
    readyAfterRecording: readyAfterRecording === true,
    readyAfterNone: readyAfterNone === true,
  }))
}
run().catch(function () { process.exitCode = 1 })
`
    const outcome = spawnSync(process.execPath, ["--require", "tsx/cjs", "--eval", childSource], {
      cwd: appRoot,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: "tsconfig.desktop.json",
        TSX_DISABLE_CACHE: "1",
      },
      encoding: "utf8",
      windowsHide: true,
    })
    expect(outcome.status).toBe(0)
    const parsed = JSON.parse(outcome.stdout.trim()) as SerializedObserverCheck
    expect(parsed).toEqual({
      cleanContext: true,
      listeners: 3,
      clickListeners: 1,
      pointerDownListeners: 1,
      keyDownListeners: 1,
      captureListeners: 3,
      readyBefore: false,
      readyAfterRecording: true,
      readyAfterNone: true,
    })
  },
  BROWSER_TEST_TIMEOUT_MS,
)
