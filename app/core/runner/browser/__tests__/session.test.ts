import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { chromium, firefox, type Browser } from "playwright-core"
import { AUTO_CHANNELS } from "@shared/browser/auto_channels"
import { PLAYWRIGHT_VERSION } from "@shared/browser/playwright_version"
import { browserProxy } from "../proxy"

const relay = vi.hoisted(() => ({
  startProxyRelay: vi.fn(async () => ({
    server: "http://127.0.0.1:1",
    close: vi.fn(),
    loginRefused: () => false,
    proxyUnreachable: () => false,
    state: () => ({ refused: 0, unreachable: 0 }),
  })),
}))

vi.mock("../proxy_relay", () => ({ startProxyRelay: relay.startProxyRelay }))

import {
  contextOptions,
  launchBrowser,
  PAGE_VIEWPORT,
  PROXY_LOGIN_REFUSED_MESSAGE,
  PROXY_UNREACHABLE_MESSAGE,
  proxyFailureExplanation,
} from "../session"

const fakeBrowser = { close: async () => undefined, isConnected: () => true, once: () => undefined } as unknown as Browser

beforeEach(() => {
  relay.startProxyRelay.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("contextOptions", () => {
  it("uses the shared viewport and verifies every certificate by default", () => {
    expect(contextOptions({ headless: true })).toEqual({ viewport: PAGE_VIEWPORT })
  })

  it("accepts any certificate only when the run asks for it", () => {
    expect(contextOptions({ headless: true, ignoreHttpsErrors: true })).toEqual({ viewport: PAGE_VIEWPORT, ignoreHTTPSErrors: true })
  })

  it("hands the client certificates to the context, so a page presents them", () => {
    const cert = Buffer.from("cert")
    const key = Buffer.from("key")
    expect(
      contextOptions({
        headless: true,
        clientCertificates: [
          { origin: "https://api.example.com", cert, key },
          { origin: "https://other.example.com", pfx: Buffer.from("pfx"), passphrase: "s3cret" },
        ],
      }),
    ).toEqual({
      viewport: PAGE_VIEWPORT,
      clientCertificates: [
        { origin: "https://api.example.com", cert, key },
        { origin: "https://other.example.com", pfx: Buffer.from("pfx"), passphrase: "s3cret" },
      ],
    })
  })
})

describe("proxyFailureExplanation", () => {
  it("chooses the message by the counter that rose during this navigation, not a stale refusal", () => {
    const error = new Error("page.goto: NS_ERROR_NET_RESET")
    expect(
      proxyFailureExplanation(error, false, { refused: 3, unreachable: 0 }, { refused: 3, unreachable: 1 }),
    ).toBe(PROXY_UNREACHABLE_MESSAGE)
    expect(
      proxyFailureExplanation(error, false, { refused: 1, unreachable: 2 }, { refused: 2, unreachable: 2 }),
    ).toBe(PROXY_LOGIN_REFUSED_MESSAGE)
    expect(
      proxyFailureExplanation(error, false, { refused: 2, unreachable: 1 }, { refused: 2, unreachable: 1 }),
    ).toBeUndefined()
  })
})

describe("launchBrowser", () => {
  it("names the Firefox install command when Firefox is missing and starts no other browser", async () => {
    const chromiumLaunch = vi.spyOn(chromium, "launch")
    const firefoxLaunch = vi
      .spyOn(firefox, "launch")
      .mockRejectedValue(new Error("browserType.launch: Executable doesn't exist at /tmp/firefox-1555/firefox/firefox"))

    await expect(launchBrowser({ channel: "firefox", headless: true })).rejects.toThrow(
      `Browser step: Playwright Firefox was not found on this machine. Install it with "npx playwright@${PLAYWRIGHT_VERSION} install firefox", or choose another browser in Settings → Browser, or pass --browser to apiweave run.`,
    )
    expect(firefoxLaunch).toHaveBeenCalledWith({ headless: true })
    expect(chromiumLaunch).not.toHaveBeenCalled()
  })

  it("never tries Firefox for Automatic, and keeps its order", async () => {
    const chromiumLaunch = vi
      .spyOn(chromium, "launch")
      .mockRejectedValue(new Error("browserType.launch: Executable doesn't exist"))
    const firefoxLaunch = vi.spyOn(firefox, "launch")

    await expect(launchBrowser({ headless: true })).rejects.toThrow(
      "Browser step: no supported browser was found on this machine. Install Google Chrome or Microsoft Edge.",
    )
    expect(AUTO_CHANNELS).toEqual(["chrome", "msedge", "chromium"])
    expect(chromiumLaunch.mock.calls.map(([options]) => options?.channel)).toEqual(["chrome", "msedge", undefined])
    expect(firefoxLaunch).not.toHaveBeenCalled()
  })

  it("launches Firefox with no proxy and its no-proxy preference when NO_PROXY bypasses everything", async () => {
    const firefoxLaunch = vi.spyOn(firefox, "launch").mockResolvedValue(fakeBrowser)
    const chromiumLaunch = vi.spyOn(chromium, "launch")
    const proxy = browserProxy({ proxy: "http://user:secret@proxy.test:3128", noProxy: "*" })
    expect(proxy?.bypass).toBe("*")

    const launched = await launchBrowser({ channel: "firefox", headless: true, proxy })

    expect(launched.browser).toBe(fakeBrowser)
    expect(firefoxLaunch).toHaveBeenCalledWith({ headless: true, firefoxUserPrefs: { "network.proxy.type": 0 } })
    expect(relay.startProxyRelay).not.toHaveBeenCalled()
    expect(chromiumLaunch).not.toHaveBeenCalled()
  })

  it("passes an explicit launch timeout to Playwright and sets none otherwise", async () => {
    const firefoxLaunch = vi.spyOn(firefox, "launch").mockResolvedValue(fakeBrowser)

    await launchBrowser({ channel: "firefox", headless: true, timeout: 60_000 })
    expect(firefoxLaunch).toHaveBeenLastCalledWith({ headless: true, timeout: 60_000 })

    await launchBrowser({ channel: "firefox", headless: true })
    expect(firefoxLaunch).toHaveBeenLastCalledWith({ headless: true })
  })

  it("keeps Playwright off Ctrl+C and SIGTERM for a process that handles them itself", async () => {
    const firefoxLaunch = vi.spyOn(firefox, "launch").mockResolvedValue(fakeBrowser)

    await launchBrowser({ channel: "firefox", headless: true, ownSignals: true })
    expect(firefoxLaunch).toHaveBeenLastCalledWith({ headless: true, handleSIGINT: false, handleSIGTERM: false })
  })

  it("launches Firefox from the installed copy in the app's folder and never another browser", async () => {
    const firefoxLaunch = vi.spyOn(firefox, "launch").mockResolvedValue(fakeBrowser)
    const chromiumLaunch = vi.spyOn(chromium, "launch")
    const firefoxPath = "/data/browsers/firefox-1555/firefox/firefox"

    const launched = await launchBrowser({ channel: "firefox", headless: true, firefoxPath })

    expect(launched.browser).toBe(fakeBrowser)
    expect(firefoxLaunch).toHaveBeenCalledWith({ headless: true, executablePath: firefoxPath })
    expect(chromiumLaunch).not.toHaveBeenCalled()
  })

  it("names the missing system libraries and their install command", async () => {
    for (const [channel, name, install] of [
      ["firefox", "Playwright Firefox", "firefox"],
      ["chromium", "Playwright Chromium", "chromium"],
    ] as const) {
      const launch = vi
        .spyOn(channel === "firefox" ? firefox : chromium, "launch")
        .mockRejectedValue(new Error("╔══════════════╗\n║ Host system is missing dependencies to run browsers.\n║ /usr/bin/chrome: error while loading shared libraries: libnss3.so: cannot open shared object file\n╚══════════════╝"))
      await expect(launchBrowser({ channel, headless: true })).rejects.toThrow(
        `Browser step: ${name} could not be started: this machine is missing system libraries it needs. Install them with "npx playwright@${PLAYWRIGHT_VERSION} install-deps ${install}".`,
      )
      launch.mockRestore()
    }
  })

  it("does not blame system libraries when the browser lost one of its own files", async () => {
    const launch = vi
      .spyOn(firefox, "launch")
      .mockRejectedValue(new Error("XPCOMGlueLoad error for file /data/browsers/firefox-1555/firefox/libxul.so:\n/data/browsers/firefox-1555/firefox/libxul.so: cannot open shared object file: No such file or directory"))
    await expect(launchBrowser({ channel: "firefox", headless: true })).rejects.toMatchObject({ missingLibraries: false })
    launch.mockRestore()
  })
})
