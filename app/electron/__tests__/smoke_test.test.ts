import { describe, expect, it, vi } from "vitest"
import { runSmokeTest } from "../smoke_test"

const loadBrowserDriver = async (): Promise<string> => "chromium"
const installAndLaunchFirefox = async (): Promise<string> => "157.0"

describe("runSmokeTest", () => {
  it("passes once the window loaded, a PTY started, the browser driver loaded and Firefox installed and launched", async () => {
    const spawnPty = vi.fn(async () => 4242)
    const log = vi.fn()

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty, loadBrowserDriver, installAndLaunchFirefox }, log),
    ).resolves.toBe(0)
    expect(log).toHaveBeenCalledWith("PTY host started pid 4242")
    expect(log).toHaveBeenCalledWith("browser driver loaded (chromium)")
    expect(log).toHaveBeenCalledWith("Playwright Firefox installed and launched (157.0)")
  })

  it("fails without trying the PTY host when the window did not load", async () => {
    const spawnPty = vi.fn(async () => 1)

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(false), spawnPty, loadBrowserDriver, installAndLaunchFirefox }, () => {}),
    ).resolves.toBe(1)
    expect(spawnPty).not.toHaveBeenCalled()
  })

  it("fails when the PTY host cannot start a process", async () => {
    const log = vi.fn()
    const spawnPty = async (): Promise<number> => {
      throw new Error("The terminal backend did not start.")
    }

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty, loadBrowserDriver, installAndLaunchFirefox }, log),
    ).resolves.toBe(1)
    expect(log).toHaveBeenCalledWith("smoke test failed: The terminal backend did not start.")
  })

  it("fails when the browser driver is missing from the package", async () => {
    const log = vi.fn()
    const missing = async (): Promise<string> => {
      throw new Error("Cannot find module 'playwright-core'")
    }

    await expect(
      runSmokeTest(
        { windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver: missing, installAndLaunchFirefox },
        log,
      ),
    ).resolves.toBe(1)
    expect(log).toHaveBeenCalledWith("smoke test failed: Cannot find module 'playwright-core'")
  })

  it("fails when Playwright Firefox cannot be installed or launched", async () => {
    const log = vi.fn()
    const failing = async (): Promise<string> => {
      throw new Error("The download server could not be reached. Check your connection, or the proxy in Settings → Network.")
    }

    await expect(
      runSmokeTest(
        { windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver, installAndLaunchFirefox: failing },
        log,
      ),
    ).resolves.toBe(1)
    expect(log).toHaveBeenCalledWith(
      "smoke test failed: The download server could not be reached. Check your connection, or the proxy in Settings → Network.",
    )
  })

  it("skips the Firefox check plainly when no throwaway profile was passed", async () => {
    const log = vi.fn()

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver }, log),
    ).resolves.toBe(0)
    expect(log).toHaveBeenCalledWith("Playwright Firefox check skipped: --user-data-dir was not passed")
  })

  it("fails instead of hanging when a check never settles", async () => {
    const never = new Promise<boolean>(() => {})

    await expect(
      runSmokeTest({ windowLoaded: never, spawnPty: async () => 1, loadBrowserDriver, installAndLaunchFirefox }, () => {}, 10),
    ).resolves.toBe(1)
  })
})
