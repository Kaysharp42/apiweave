import { EventEmitter } from "node:events"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { launchChannel } from "../launch_channel"
import { PageTracker, PageCrashedError, WindowStillOpenError } from "../page_tracker"

interface FakeWindow {
  readonly delegate: { closePage(runBeforeUnload: boolean): Promise<void> }
}

/** A server half whose windows the test opens; each needs `asks` close commands before it goes. */
function setUp(evaluate: () => Promise<boolean> = () => Promise.resolve(true)): {
  readonly tracker: PageTracker
  readonly context: EventEmitter
  readonly open: (asks?: number) => FakeWindow
  readonly sent: () => number
  readonly closePage: () => void
  readonly disconnect: () => void
  readonly crash: () => void
} {
  const main: FakeWindow = { delegate: { closePage: async () => undefined } }
  let windows: readonly FakeWindow[] = [main]
  let closed = false
  let connected = true
  let sent = 0
  let page: unknown
  let onCrash: (() => void) | undefined
  let context: EventEmitter & { readonly _connection: { toImpl(object: unknown): unknown }; possiblyUninitializedPages(): readonly FakeWindow[]; browser(): { isConnected(): boolean } }
  const connection = { toImpl: (object: unknown): unknown => (object === page ? main : context) }
  context = Object.assign(new EventEmitter(), {
    _connection: connection,
    possiblyUninitializedPages: (): readonly FakeWindow[] => windows,
    browser: () => ({ isConnected: () => connected }),
  })
  page = {
    _connection: connection,
    context: () => context,
    isClosed: () => closed,
    on: (event: string, listener: () => void) => {
      if (event === "crash") onCrash = listener
    },
    evaluate,
  }
  const open = (asks = 1): FakeWindow => {
    let left = asks
    const window: FakeWindow = {
      delegate: {
        closePage: async () => {
          sent += 1
          left -= 1
          if (left === 0) windows = windows.filter((other) => other !== window)
        },
      },
    }
    windows = [...windows, window]
    return window
  }
  return {
    tracker: new PageTracker(page as Page),
    context,
    open,
    sent: () => sent,
    closePage: () => {
      closed = true
    },
    disconnect: () => {
      connected = false
    },
    crash: () => {
      onCrash?.()
    },
  }
}

describe("PageTracker", () => {
  it("reports a listed window once, even when it is announced after it closed", async () => {
    const { tracker, context, open } = setUp()
    const window = open()
    expect(await tracker.closeOpened(500)).toBe(true)
    context.emit("page", window)
    expect(await tracker.closeOpened(500)).toBe(false)
  })

  it("reports a window that opened and closed between two looks", async () => {
    const { tracker, context } = setUp()
    context.emit("page", {})
    expect(await tracker.closeOpened(100)).toBe(true)
    expect(await tracker.closeOpened(100)).toBe(false)
  })

  it("asks again when the first close is ignored", async () => {
    const { tracker, open, sent } = setUp()
    open(2)
    expect(await tracker.closeOpened(2_000)).toBe(true)
    expect(sent()).toBe(2)
  })

  it("waits for a closed popup's own popup", async () => {
    const { tracker, open, sent } = setUp()
    open()
    setTimeout(() => open(), 150)
    expect(await tracker.closeOpened(3_000)).toBe(true)
    expect(sent()).toBe(2)
  })

  it("throws while a window stays open, and is quiet once it has closed", async () => {
    const { tracker, open } = setUp()
    open(3)
    await expect(tracker.closeOpened(100)).rejects.toThrow(WindowStillOpenError)
    await expect(tracker.closeOpened(100)).rejects.toThrow(WindowStillOpenError)
    expect(await tracker.closeOpened(1_000)).toBe(false)
  })

  it("stops at once when the page closes under it", async () => {
    const { tracker, open, closePage } = setUp()
    open(Infinity)
    setTimeout(closePage, 20)
    const started = Date.now()
    await expect(tracker.closeOpened(5_000)).rejects.toThrow("the browser was closed")
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it("fails when the browser disconnects shortly after the page closes", async () => {
    const { tracker, closePage, disconnect } = setUp()
    closePage()
    setTimeout(disconnect, 50)
    const started = Date.now()
    await expect(tracker.closeOpened(5_000)).rejects.toThrow("the browser was closed")
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it("asks a crashed page again when its answer is lost to a navigation", async () => {
    let attempts = 0
    const { tracker, crash } = setUp(() => {
      attempts += 1
      if (attempts === 1) return Promise.reject(new Error("Execution context was destroyed, most likely because of a navigation"))
      return Promise.resolve(true)
    })
    crash()
    expect(await tracker.closeOpened(500)).toBe(false)
    expect(attempts).toBe(2)

    let deadAttempts = 0
    const dead = setUp(() => {
      deadAttempts += 1
      return Promise.reject(new Error("Target page, context or browser has been closed"))
    })
    dead.crash()
    await expect(dead.tracker.closeOpened(500)).rejects.toThrow(PageCrashedError)
    expect(deadAttempts).toBe(1)
  })
})

/** Reads Playwright's private server half: a `playwright-core` upgrade that changes it fails here. */
const FORCED_FIREFOX = process.env["APIWEAVE_TEST_BROWSER"] === "firefox"
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
const ENGINES = FORCED_FIREFOX ? (["firefox"] as const) : FIREFOX ? (["chromium", "firefox"] as const) : (["chromium"] as const)

describe.each(ENGINES)("PageTracker in %s", (engine) => {
  let channel: BrowserChannel | undefined
  let server: Server
  let base: string

  beforeAll(async () => {
    let port = 0
    server = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
      if (path === "/frame") {
        response
          .writeHead(200, { "content-type": "text/html" })
          .end(`<title>frame</title><button>Go</button><iframe src="http://localhost:${port}/child"></iframe>`)
      } else if (path === "/child") {
        response.writeHead(200, { "content-type": "text/html" }).end("<title>child</title>")
      } else {
        response.writeHead(200, { "content-type": "text/html" }).end("main")
      }
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    port = (server.address() as AddressInfo).port
    base = `http://127.0.0.1:${port}`
    channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })

  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it.skipIf(engine === "firefox")(
    "reports a crashed page after a cross-site iframe crashes",
    async () => {
      const selected = channel
      if (selected === undefined) throw new Error("Chromium is required")
      const browser = await chromium.launch({ headless: true, channel: selected, args: ["--site-per-process"] })
      try {
        const page = await (await browser.newContext()).newPage()
        let crashes = 0
        page.on("crash", () => {
          crashes += 1
        })
        const tracker = new PageTracker(page)
        await page.goto(`${base}/frame`)
        const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
        if (frame === undefined) throw new Error("cross-site frame was not created")
        const cdp = await page.context().newCDPSession(frame)
        void cdp.send("Page.crash").catch(() => undefined)
        await vi.waitFor(() => expect(crashes).toBeGreaterThan(0), { timeout: 5_000 })
        // Since Playwright 1.66 the page runs nothing more, though it stays open.
        await expect(tracker.closeOpened(5_000)).rejects.toThrow(PageCrashedError)
        expect(page.isClosed()).toBe(false)
        await expect(page.evaluate(() => true)).rejects.toThrow(/crashed/i)
      } finally {
        await browser.close()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "finds and closes a window Playwright has not announced",
    async () => {
      if (engine === "chromium" && channel === undefined) throw new Error("Chromium is required")
      const browser = await launchChannel(engine === "firefox" ? "firefox" : channel!, { headless: true })
      try {
        const page = await (await browser.newContext()).newPage()
        const tracker = new PageTracker(page)
        await page.goto(base)
        await page.evaluate(() => void window.open("/never"))
        expect(page.context().pages()).toHaveLength(1)
        expect(await tracker.closeOpened(5_000)).toBe(true)
        await page.waitForTimeout(300)
        expect(await tracker.closeOpened(5_000)).toBe(false)
        expect(page.isClosed()).toBe(false)
      } finally {
        await browser.close()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
