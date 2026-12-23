import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SCRIPT_WORKER_IDLE_MS, idleScriptWorkers, runScript, type ScriptRun } from "../script_sandbox"

function run(source: string, overrides: Partial<ScriptRun> = {}, signal?: AbortSignal): ReturnType<typeof runScript> {
  return runScript({
    phase: "postResponse",
    source,
    timeoutMs: 1000,
    variables: {},
    env: {},
    data: {},
    secrets: {},
    uuid: () => "00000000-0000-4000-8000-000000000000",
    maskedValues: [],
    ...overrides,
  }, signal)
}

const burst = (n: number) => Promise.all(Array.from({ length: n }, () => run("console.log(1)")))

describe("script sandbox — idle worker expiry", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  })

  afterEach(async () => {
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    vi.useRealTimers()
    vi.restoreAllMocks()
    await Promise.all(idleScriptWorkers().map((worker) => worker.terminate()))
  })

  it("keeps one worker after the quiet period, and it still works", async () => {
    await burst(4)
    expect(idleScriptWorkers().length).toBe(4)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS - 1)
    expect(idleScriptWorkers().length).toBe(4)
    vi.advanceTimersByTime(1)
    expect(idleScriptWorkers().length).toBe(1)
    const { outcome } = await run("console.log(2)")
    expect(outcome.logs).toEqual(["2"])
  }, 10_000)

  it("terminated workers really exit", async () => {
    await burst(4)
    const before = [...idleScriptWorkers()]
    const dropped = before.slice(0, 3)
    const exited = dropped.map((worker) => new Promise<void>((resolve) => worker.once("exit", () => resolve())))
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    await Promise.all(exited)
    for (const worker of dropped) expect(worker.threadId).toBe(-1)
    expect(idleScriptWorkers()).toEqual([before[3]])
  }, 10_000)

  it("acquisition cancels expiry and release restarts the quiet period", async () => {
    await burst(3)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS - 1)
    const pending = run("console.log(3)")
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS * 2)
    expect(idleScriptWorkers().length).toBe(2)
    await pending
    expect(idleScriptWorkers().length).toBe(3)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    expect(idleScriptWorkers().length).toBe(1)
  }, 10_000)

  it("a running script postpones expiry", async () => {
    await burst(3)
    const slow = run("const end = Date.now() + 300\nwhile (Date.now() < end) {}\nconsole.log('done')", { timeoutMs: 5000 })
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS * 2)
    expect(idleScriptWorkers().every((worker) => worker.threadId !== -1)).toBe(true)
    const { outcome } = await slow
    expect(outcome.error).toBeUndefined()
    expect(outcome.logs).toEqual(["done"])
    expect(idleScriptWorkers().every((worker) => worker.threadId !== -1)).toBe(true)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    expect(idleScriptWorkers().length).toBe(1)
  }, 10_000)

  it("handles a worker that dies on its own while idle", async () => {
    await burst(3)
    await idleScriptWorkers()[0]!.terminate()
    expect(idleScriptWorkers().length).toBe(2)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    expect(idleScriptWorkers().length).toBe(1)
    const { outcome } = await run("console.log('still alive')")
    expect(outcome.error).toBeUndefined()
    expect(outcome.logs).toEqual(["still alive"])
  }, 10_000)

  it("unrefs the expiry timer", async () => {
    const spy = vi.spyOn(globalThis, "setTimeout")
    await burst(2)
    const index = spy.mock.calls.findIndex((call) => call[1] === SCRIPT_WORKER_IDLE_MS)
    expect(index).toBeGreaterThanOrEqual(0)
    const timer = spy.mock.results[index]!.value as { hasRef(): boolean }
    expect(timer.hasRef()).toBe(false)
    spy.mockRestore()
  }, 10_000)

  it("keeps repeated bursts correct and bounded", async () => {
    for (let i = 0; i < 3; i += 1) {
      const results = await burst(5)
      for (const result of results) expect(result.outcome.logs).toEqual(["1"])
      expect(idleScriptWorkers().length).toBe(5)
      vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
      expect(idleScriptWorkers().length).toBe(1)
    }
  }, 10_000)

  it("does not pool a cancelled script's worker", async () => {
    await run("console.log('warm')")
    expect(idleScriptWorkers().length).toBe(1)
    const controller = new AbortController()
    const pending = run("while (true) {}", { timeoutMs: 5000 }, controller.signal)
    queueMicrotask(() => controller.abort())
    const { outcome } = await pending
    expect(outcome.error).toBe("Script cancelled")
    expect(idleScriptWorkers().length).toBe(0)
  }, 10_000)

  it("restarts expiry after a cancelled script finishes", async () => {
    await burst(3)
    expect(idleScriptWorkers().length).toBe(3)
    const controller = new AbortController()
    const pending = run("while (true) {}", { timeoutMs: 5000 }, controller.signal)
    queueMicrotask(() => controller.abort())
    const { outcome } = await pending
    expect(outcome.error).toBe("Script cancelled")
    expect(idleScriptWorkers().length).toBe(2)
    vi.advanceTimersByTime(SCRIPT_WORKER_IDLE_MS)
    expect(idleScriptWorkers().length).toBe(1)
  }, 10_000)
})
