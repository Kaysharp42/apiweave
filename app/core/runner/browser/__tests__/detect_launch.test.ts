import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { chromium, firefox, type Browser, type LaunchOptions } from "playwright-core"
import { detectInstalledBrowsers, invalidateInstalledBrowsers } from "../detect"
import { launchBrowser } from "../session"

/** What the mocked Playwright saw, reset before each test. */
const harness = vi.hoisted(() => ({
  launched: [] as Array<{ engine: string; options: LaunchOptions }>,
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

function launchFor(engine: "chromium" | "firefox") {
  return async (options: LaunchOptions = {}): Promise<Browser> => {
    const channel = engine === "firefox" ? "firefox" : ((options as { channel?: string }).channel ?? "chromium")
    harness.launched.push({ engine, options })
    if (harness.launchFails.has(channel)) throw new Error(`${channel} failed to start`)
    return {
      close: async (): Promise<void> => {
        harness.closed.push(channel)
        if (harness.closeFails.has(channel)) throw new Error("close failed")
      },
    } as unknown as Browser
  }
}

let chromiumSpy: ReturnType<typeof vi.spyOn>
let firefoxSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  harness.reset()
  invalidateInstalledBrowsers()
  chromiumSpy = vi.spyOn(chromium, "launch").mockImplementation(launchFor("chromium") as never)
  firefoxSpy = vi.spyOn(firefox, "launch").mockImplementation(launchFor("firefox") as never)
})
afterEach(() => {
  chromiumSpy.mockRestore()
  firefoxSpy.mockRestore()
  vi.useRealTimers()
})

describe("detectInstalledBrowsers", () => {
  it("launches each candidate with a short timeout and closes every browser that started", async () => {
    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "msedge", "chromium", "firefox"])
    expect(harness.launched).toEqual([
      { engine: "chromium", options: { headless: true, timeout: 15_000, channel: "chrome" } },
      { engine: "chromium", options: { headless: true, timeout: 15_000, channel: "msedge" } },
      { engine: "chromium", options: { headless: true, timeout: 15_000 } },
      { engine: "firefox", options: { headless: true, timeout: 15_000 } },
    ])
    expect(harness.closed).toEqual(["chrome", "msedge", "chromium", "firefox"])
  })

  it("probes Firefox from the app's installed copy when given its path", async () => {
    const firefoxPath = "/data/browsers/firefox-1555/firefox/firefox"
    await detectInstalledBrowsers({ firefoxPath })

    expect(harness.launched.find((entry) => entry.engine === "firefox")?.options).toEqual({
      headless: true,
      timeout: 15_000,
      executablePath: firefoxPath,
    })
  })

  it("reports only the browsers that start", async () => {
    harness.launchFails.add("msedge")

    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "chromium", "firefox"])
    expect(harness.closed).toEqual(["chrome", "chromium", "firefox"])
  })

  it("still reports a browser whose close fails", async () => {
    harness.closeFails.add("chrome")

    const installed = await detectInstalledBrowsers()

    expect(installed).toEqual(["chrome", "msedge", "chromium", "firefox"])
    expect(harness.closed).toEqual(["chrome", "msedge", "chromium", "firefox"])
  })

  it("launches each candidate once for four calls in a row", async () => {
    for (let call = 0; call < 4; call += 1) await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(4)
  })

  it("shares one detection between overlapping calls", async () => {
    const [a, b] = await Promise.all([detectInstalledBrowsers(), detectInstalledBrowsers()])

    expect(harness.launched.length).toBe(4)
    expect(a).toEqual(b)
  })

  it("force detects again and replaces the cache", async () => {
    await detectInstalledBrowsers()
    harness.launchFails.add("msedge")

    expect(await detectInstalledBrowsers({ force: true })).toEqual(["chrome", "chromium", "firefox"])
    expect(harness.launched.length).toBe(8)

    expect(await detectInstalledBrowsers()).toEqual(["chrome", "chromium", "firefox"])
    expect(harness.launched.length).toBe(8)
  })

  it("forgets the result after the TTL", async () => {
    vi.useFakeTimers()
    const start = Date.now()
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(4)

    vi.setSystemTime(start + 59_000)
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(4)

    vi.setSystemTime(start + 61_000)
    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(8)
  })

  it("does not keep an empty result", async () => {
    harness.launchFails.add("chrome")
    harness.launchFails.add("msedge")
    harness.launchFails.add("chromium")
    harness.launchFails.add("firefox")
    expect(await detectInstalledBrowsers()).toEqual([])

    harness.launchFails.clear()
    expect(await detectInstalledBrowsers()).toEqual(["chrome", "msedge", "chromium", "firefox"])
  })

  it("invalidate drops the cache", async () => {
    await detectInstalledBrowsers()
    invalidateInstalledBrowsers()
    await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(8)
  })

  it("ignores a detection that was invalidated while running", async () => {
    const pending = detectInstalledBrowsers()
    invalidateInstalledBrowsers()
    await pending
    expect(harness.launched.length).toBe(4)

    await detectInstalledBrowsers()
    expect(harness.launched.length).toBe(8)
  })

  it("forgets the cache when a run's browser fails to start", async () => {
    await detectInstalledBrowsers()
    harness.launchFails.add("chrome")

    await expect(launchBrowser({ channel: "chrome", headless: true })).rejects.toThrow()
    await detectInstalledBrowsers()

    expect(harness.launched.length).toBe(9)
  })
})
