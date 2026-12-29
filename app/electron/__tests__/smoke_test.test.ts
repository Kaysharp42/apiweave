import { describe, expect, it, vi } from "vitest"
import { runSmokeTest, storeOrReadSecret } from "../smoke_test"

const loadBrowserDriver = async (): Promise<string> => "chromium"
const installAndLaunchFirefox = async (): Promise<string> => "157.0"
const storedSecret = async (): Promise<string> => "stored"

describe("runSmokeTest", () => {
  it("passes once the window loaded, a PTY started, the browser driver loaded and Firefox installed and launched", async () => {
    const spawnPty = vi.fn(async () => 4242)
    const log = vi.fn()

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty, loadBrowserDriver, storedSecret, installAndLaunchFirefox }, log),
    ).resolves.toBe(0)
    expect(log).toHaveBeenCalledWith("PTY host started pid 4242")
    expect(log).toHaveBeenCalledWith("browser driver loaded (chromium)")
    expect(log).toHaveBeenCalledWith("Playwright Firefox installed and launched (157.0)")
  })

  it("fails without trying the PTY host when the window did not load", async () => {
    const spawnPty = vi.fn(async () => 1)

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(false), spawnPty, loadBrowserDriver, storedSecret, installAndLaunchFirefox }, () => {}),
    ).resolves.toBe(1)
    expect(spawnPty).not.toHaveBeenCalled()
  })

  it("fails when the PTY host cannot start a process", async () => {
    const log = vi.fn()
    const spawnPty = async (): Promise<number> => {
      throw new Error("The terminal backend did not start.")
    }

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty, loadBrowserDriver, storedSecret, installAndLaunchFirefox }, log),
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
        { windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver: missing, storedSecret, installAndLaunchFirefox },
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
        { windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver, storedSecret, installAndLaunchFirefox: failing },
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
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver, storedSecret }, log),
    ).resolves.toBe(0)
    expect(log).toHaveBeenCalledWith("Playwright Firefox check skipped: --user-data-dir was not passed")
  })

  it("writes no secret into a profile that was not passed, and says so", async () => {
    const log = vi.fn()

    await expect(
      runSmokeTest({ windowLoaded: Promise.resolve(true), spawnPty: async () => 1, loadBrowserDriver }, log),
    ).resolves.toBe(0)
    expect(log).toHaveBeenCalledWith("Stored secret check skipped: --user-data-dir was not passed")
  })

  it("fails instead of hanging when a check never settles", async () => {
    const never = new Promise<boolean>(() => {})

    await expect(
      runSmokeTest({ windowLoaded: never, spawnPty: async () => 1, loadBrowserDriver, storedSecret, installAndLaunchFirefox }, () => {}, 10),
    ).resolves.toBe(1)
  })
})

describe("storeOrReadSecret", () => {
  it("stores on the first start over a profile and reads it back on the next", async () => {
    const workspaces = new Set<string>()
    let stored: string | null = null
    const repository = {
      getById: (id: string) => (workspaces.has(id) ? ({} as never) : undefined),
      create: (input: { workspaceId?: string }) => void workspaces.add(input.workspaceId!) as never,
    }
    const secrets = {
      storePlaintext: async (_workspaceId: string, input: { value: string }) => void (stored = input.value) as never,
      resolvePlaintext: async () => ({ plaintext: stored, scopeType: "workspace" as const }),
    }

    await expect(storeOrReadSecret(repository, secrets)).resolves.toBe("stored")
    await expect(storeOrReadSecret(repository, secrets)).resolves.toBe("read")
    stored = null
    await expect(storeOrReadSecret(repository, secrets)).rejects.toThrow("did not read back")
  })
})
