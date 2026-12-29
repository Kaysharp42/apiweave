import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  askRendererToClose,
  askTabsThenWindow,
  createQuitCoordinator,
  createQuitGate,
  type CloseRequestTarget,
} from "../close_handshake"

type Handlers = Parameters<CloseRequestTarget["listen"]>[0]

function makeTarget(alive = true) {
  let handlers: Handlers | null = null
  const unsubscribe = vi.fn()
  const target: CloseRequestTarget = {
    alive: () => alive,
    request: vi.fn(),
    listen: (h) => {
      handlers = h
      return unsubscribe
    },
  }
  const renderer = (): Handlers => {
    if (handlers === null) throw new Error("not listening")
    return handlers
  }
  return { target, renderer, unsubscribe }
}

describe("askRendererToClose", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("does not wait on a dead renderer", async () => {
    const { target } = makeTarget(false)
    await expect(askRendererToClose(target)).resolves.toBe(true)
    expect(target.request).not.toHaveBeenCalled()
  })

  it("resolves with the renderer's reply", async () => {
    const { target, renderer, unsubscribe } = makeTarget()
    const result = askRendererToClose(target, 5000)
    expect(target.request).toHaveBeenCalledTimes(1)
    renderer().ack()
    renderer().reply(false)
    await expect(result).resolves.toBe(false)
    expect(unsubscribe).toHaveBeenCalled()
  })

  it("closes anyway when the renderer never acknowledges", async () => {
    const { target } = makeTarget()
    const result = askRendererToClose(target, 5000)
    vi.advanceTimersByTime(5000)
    await expect(result).resolves.toBe(true)
  })

  it("waits past the timeout once acknowledged — the user may be answering a prompt", async () => {
    const { target, renderer } = makeTarget()
    let settled: boolean | null = null
    void askRendererToClose(target, 5000).then((v) => (settled = v))
    renderer().ack()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBeNull()
    renderer().reply(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
  })

  it("closes when the renderer goes away mid-handshake", async () => {
    const { target, renderer } = makeTarget()
    const result = askRendererToClose(target, 5000)
    renderer().ack()
    renderer().gone()
    await expect(result).resolves.toBe(true)
  })
})

describe("createQuitGate", () => {
  it("asks once, refuses meanwhile, then quits and lets the second pass through", async () => {
    let resolveAsk: (proceed: boolean) => void = () => undefined
    const ask = vi.fn(() => new Promise<boolean>((resolve) => (resolveAsk = resolve)))
    const quit = vi.fn()
    const mayQuit = createQuitGate(ask, quit)

    expect(mayQuit()).toBe(false)
    expect(mayQuit()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)

    resolveAsk(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(mayQuit()).toBe(true)
  })

  it("stays shut on cancel and asks again next time", async () => {
    const ask = vi.fn(() => Promise.resolve(false))
    const quit = vi.fn()
    const mayQuit = createQuitGate(ask, quit)

    expect(mayQuit()).toBe(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(quit).not.toHaveBeenCalled()

    expect(mayQuit()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it("runs the caller's own quit instead once the renderer agrees", async () => {
    const quit = vi.fn()
    const install = vi.fn()
    const mayQuit = createQuitGate(() => Promise.resolve(true), quit)

    expect(mayQuit(install)).toBe(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(install).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()
    expect(mayQuit()).toBe(true)
  })
})

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

function makeQuitHarness() {
  const events: string[] = []
  let answer: ((proceed: boolean) => void) | null = null
  const ask = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve
      }),
  )
  let finishShutdown: (() => void) | null = null
  const shutdown = vi.fn((): Promise<void>[] => {
    events.push("shutdown")
    return [
      new Promise<void>((resolve) => {
        finishShutdown = resolve
      }),
    ]
  })
  const close = vi.fn(() => {
    events.push("close")
  })
  let permit: (() => boolean) | null = null
  const finalPasses: boolean[] = []
  const quit = vi.fn(() => {
    events.push("quit")
    const allowed = requestBeforeQuit()
    finalPasses.push(allowed)
    if (allowed) events.push("final-allowed")
  })
  const mayQuit = createQuitGate(ask, () => {
    events.push("gate-quit")
    requestBeforeQuit()
  })
  function requestBeforeQuit(): boolean {
    if (!mayQuit()) {
      events.push("prevented")
      return false
    }
    if (permit === null) throw new Error("coordinator not ready")
    if (!permit()) {
      events.push("prevented")
      return false
    }
    return true
  }
  permit = createQuitCoordinator({ shutdown, close, quit })
  return {
    events,
    ask,
    shutdown,
    close,
    quit,
    finalPasses,
    requestBeforeQuit,
    reply: (proceed: boolean): void => {
      if (answer === null) throw new Error("no pending prompt")
      const resolve = answer
      answer = null
      resolve(proceed)
    },
    finishShutdown: (): void => {
      if (finishShutdown === null) throw new Error("no pending shutdown")
      const resolve = finishShutdown
      finishShutdown = null
      resolve()
    },
  }
}

describe("quit handshake with shutdown", () => {
  it("prevents repeated quit requests during the prompt and shutdown, then allows a later attempt after cancel", async () => {
    const harness = makeQuitHarness()

    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.ask).toHaveBeenCalledTimes(1)
    expect(harness.shutdown).not.toHaveBeenCalled()

    harness.reply(false)
    await flushMicrotasks()
    expect(harness.quit).not.toHaveBeenCalled()
    expect(harness.close).not.toHaveBeenCalled()

    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.ask).toHaveBeenCalledTimes(2)
    harness.reply(true)
    await flushMicrotasks()
    expect(harness.shutdown).toHaveBeenCalledTimes(1)
    expect(harness.close).not.toHaveBeenCalled()
    expect(harness.quit).not.toHaveBeenCalled()

    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.requestBeforeQuit()).toBe(false)
    expect(harness.shutdown).toHaveBeenCalledTimes(1)
    expect(harness.close).not.toHaveBeenCalled()
    expect(harness.quit).not.toHaveBeenCalled()
    expect(harness.finalPasses).toEqual([])

    harness.finishShutdown()
    await flushMicrotasks()

    expect(harness.shutdown).toHaveBeenCalledTimes(1)
    expect(harness.close).toHaveBeenCalledTimes(1)
    expect(harness.quit).toHaveBeenCalledTimes(1)
    expect(harness.finalPasses).toEqual([true])
    expect(harness.events.filter((event) => event === "close")).toHaveLength(1)
    expect(harness.events.filter((event) => event === "quit")).toHaveLength(1)
    expect(harness.events.indexOf("close")).toBeLessThan(harness.events.indexOf("quit"))
    expect(harness.events.indexOf("quit")).toBeLessThan(harness.events.indexOf("final-allowed"))
  })

  it("closes and lets the original quit through when no shutdown needs waiting", () => {
    const shutdown = vi.fn((): Promise<unknown>[] => [])
    const close = vi.fn()
    const quit = vi.fn()
    const permit = createQuitCoordinator({ shutdown, close, quit })

    expect(permit()).toBe(true)
    expect(permit()).toBe(true)
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()
  })

  it("waits for every shutdown promise to settle before closing", async () => {
    const events: string[] = []
    let resolveFirst: (() => void) | null = null
    let rejectSecond: ((error: Error) => void) | null = null
    const close = vi.fn(() => events.push("close"))
    const quit = vi.fn(() => events.push("quit"))
    const permit = createQuitCoordinator({
      shutdown: () => {
        events.push("shutdown")
        return [
          new Promise<void>((resolve) => {
            resolveFirst = resolve
          }),
          new Promise<void>((_resolve, reject) => {
            rejectSecond = reject
          }),
        ]
      },
      close,
      quit,
    })

    expect(permit()).toBe(false)
    expect(permit()).toBe(false)
    expect(permit()).toBe(false)
    expect(events).toEqual(["shutdown"])

    if (resolveFirst === null || rejectSecond === null) throw new Error("shutdown not started")
    resolveFirst()
    await flushMicrotasks()
    expect(events).toEqual(["shutdown"])

    rejectSecond(new Error("shutdown failed"))
    await flushMicrotasks()
    expect(events).toEqual(["shutdown", "close", "quit"])
    expect(close).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(1)

    expect(permit()).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })
})

describe("askTabsThenWindow", () => {
  it.each([
    ["asks the window alone where no tab has unsaved work", false, false, true, 0],
    ["goes on to the window when the user gives up the tabs' work", true, true, true, 1],
    ["stays when the user keeps the tabs' work", true, false, false, 1],
  ])("%s", async (_what, tabsUnsaved, goOn, quits, asked) => {
    const goOnWithout = vi.fn(async () => goOn)
    const askWindow = vi.fn(async () => true)

    await expect(askTabsThenWindow(tabsUnsaved, goOnWithout, askWindow)).resolves.toBe(quits)
    expect(goOnWithout).toHaveBeenCalledTimes(asked)
    expect(askWindow).toHaveBeenCalledTimes(quits ? 1 : 0)
  })
})
