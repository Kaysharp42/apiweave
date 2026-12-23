import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { detectInstalledBrowsers, invalidateInstalledBrowsers } from "../detect"
import { launchBrowser } from "../session"

/** What the mocked Playwright saw, reset before each test. */
const harness = vi.hoisted(() => ({
  launched: [] as Array<{ channel?: string; timeout?: number; headless?: boolean }>,
  closed: [] as string[],
  launchFails: new Set<string>(),
  closeFails: new Set<string>(),
  reset(): void {
    harness.launched = []
    harness.closed = []
    harness.launchFails.clear()
    harness.closeFails.clear()
  },
}))

vi.mock("playwright-core", () => ({
  selectors: { register: async (): Promise<void> => undefined },
  chromium: {
    launch: async (options: { channel?: string; timeout?: number; headless?: boolean }): Promise<{ close(): Promise<void> }> => {
      const channel = options.channel ?? "chromium"
      harness.launched.push(options)
      if (harness.launchFails.has(channel)) throw new Error(`${channel} failed to start`)
      return {
        close: async (): Promise<void> => {
          harness.closed.push(channel)
          if (harness.closeFails.has(channel)) throw new Error("close failed")
        },
      }
    },
  },
}))

beforeEach(() => {
  harness.reset()
  invalidateInstalledBrowsers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("detectInstalledBrowsers", () => {
  it("launches each candidate with a short timeout and closes every browser that started", async () => {
    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "msedge", "chromium"])
    expect(harness.launched).toEqual([
      { headless: true, timeout: 15_000, channel: "chrome" },
      { headless: true, timeout: 15_000, channel: "msedge" },
      { headless: true, timeout: 15_000 },
    ])
    expect(harness.closed).toEqual(["chrome", "msedge", "chromium"])
  })

  it("reports only the browsers that start", async () => {
    harness.launchFails.add("msedge")

    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "chromium"])
    expect(harness.closed).toEqual(["chrome", "chromium"])
  })

  it("still reports a browser whose close fails", async () => {
    harness.closeFails.add("chrome")

    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "msedge", "chromium"])
    expect(harness.closed).toEqual(["chrome", "msedge", "chromium"])
  })

  it("launches each candidate once for four calls in a row", async () => {
    for (let call = 0; call < 4; call += 1) await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(3)
  })

  it("shares one detection between overlapping calls", async () => {
    const [a, b] = await Promise.all([detectInstalledBrowsers(), detectInstalledBrowsers()])

    expect(harness.launched.length).toBe(3)
    expect(a).toEqual(b)
  })

  it("force detects again and replaces the cache", async () => {
    await detectInstalledBrowsers()
    harness.launchFails.add("msedge")

    expect(await detectInstalledBrowsers({ force: true })).toEqual(["chrome", "chromium"])
    expect(harness.launched.length).toBe(6)

    expect(await detectInstalledBrowsers()).toEqual(["chrome", "chromium"])
    expect(harness.launched.length).toBe(6)
  })

  it("forgets the result after the TTL", async () => {
    vi.useFakeTimers()
    const start = Date.now()
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(3)

    vi.setSystemTime(start + 59_000)
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(3)

    vi.setSystemTime(start + 61_000)
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(6)
  })

  it("does not keep an empty result", async () => {
    harness.launchFails.add("chrome")
    harness.launchFails.add("msedge")
    harness.launchFails.add("chromium")
    expect(await detectInstalledBrowsers()).toEqual([])

    harness.launchFails.clear()
    expect(await detectInstalledBrowsers()).toEqual(["chrome", "msedge", "chromium"])
  })

  it("invalidate drops the cache", async () => {
    await detectInstalledBrowsers()
    invalidateInstalledBrowsers()
    await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(6)
  })

  it("ignores a detection that was invalidated while running", async () => {
    const pending = detectInstalledBrowsers()
    invalidateInstalledBrowsers()
    await pending
    expect(harness.launched.length).toBe(3)

    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(6)
  })

  it("forgets the cache when a run's browser fails to start", async () => {
    await detectInstalledBrowsers()
    harness.launchFails.add("chrome")

    await expect(launchBrowser({ channel: "chrome", headless: true })).rejects.toThrow()
    await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(7)
  })
})
