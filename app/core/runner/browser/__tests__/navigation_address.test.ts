// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, firefox, type Browser } from "playwright-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { PageTracker } from "../page_tracker"
import { runBrowserStep, type BrowserStepContext } from "../step"

const USER = "m25-fake-user-7Qa"
const PASS = "m25-fake-pass-3Zb"
const PATH = "m25-fake-path-9Kc"
const QUERY = "m25-fake-query-4Ld"
const FRAG = "m25-fake-frag-6Me"
const MARKERS = [USER, PASS, PATH, QUERY, FRAG] as const

const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]

let channel: BrowserChannel | undefined
let server: Server
let baseHost: string
let closedHost: string
let heldResponses: ServerResponse[] = []
const heldWaiters: Array<() => void> = []

function nextHeldRequest(): Promise<void> {
  return new Promise((resolve) => heldWaiters.push(resolve))
}

function releaseHeld(): void {
  const pending = heldResponses
  heldResponses = []
  for (const response of pending) {
    try {
      response.destroy()
    } catch {
      // The browser may already have closed the connection.
    }
  }
}

async function refusedHost(): Promise<string> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return `127.0.0.1:${port}`
}

function address(host: string, route: string): string {
  return `http://${USER}:${PASS}@${host}/${PATH}/${route}?token=${QUERY}#${FRAG}`
}

function stepContext(overrides: Partial<BrowserStepContext> = {}): BrowserStepContext {
  return {
    resolve: (text) => text,
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async () => true,
    setVariable: () => undefined,
    ...overrides,
  }
}

function expectNoMarkers(text: string, markers: readonly string[] = MARKERS): void {
  for (const marker of markers) expect(text, "outcome leaks a fake marker").not.toContain(marker)
}

const FIXED_PAGES: Readonly<Record<string, { readonly type: string; readonly body: string }>> = {
  "/page": {
    type: "text/html; charset=utf-8",
    body: '<!doctype html><title>M25 Page</title><h1>M25 Page</h1><button id="hover-target">Hover me</button>',
  },
  "/form-title": {
    type: "text/html; charset=utf-8",
    body: '<!doctype html><html><head><title>Form Shadow Title</title></head><body><form name="title"></form></body></html>',
  },
  "/svg-title": {
    type: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg"><title>SVG Title</title><text>hi</text></svg>',
  },
  "/xhtml-title": {
    type: "application/xhtml+xml",
    body: '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>XHTML Title</title></head><body><p>hi</p></body></html>',
  },
}

const PENDING_ROUTES: Readonly<Record<string, { readonly responses: () => ServerResponse[]; readonly waiters: () => Array<() => void> }>> = {
  held: { responses: () => heldResponses, waiters: () => heldWaiters },
}

function serveNavigationRequest(request: IncomingMessage, response: ServerResponse): void {
  const raw = request.url ?? "/"
  const path = raw.split("?")[0] ?? "/"
  const pending = PENDING_ROUTES[path.split("/").pop() ?? ""]
  if (pending !== undefined) {
    pending.responses().push(response)
    pending.waiters().shift()?.()
    return
  }
  const fixed = FIXED_PAGES[path]
  if (fixed !== undefined) {
    response.writeHead(200, { "content-type": fixed.type }).end(fixed.body)
    return
  }
  response.writeHead(404).end()
}

async function launch(engine: Engine): Promise<Browser> {
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    return chromium.launch({ headless: true, channel })
  }
  return firefox.launch({ headless: true })
}

beforeAll(async () => {
  server = createServer(serveNavigationRequest)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseHost = `127.0.0.1:${(server.address() as AddressInfo).port}`
  closedHost = await refusedHost()
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterEach(() => {
  releaseHeld()
})

afterAll(async () => {
  releaseHeld()
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe.each(ENGINES)("%s navigation addresses", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "a refused navigation keeps the network code and no part of its address",
    async () => {
      const browser = await launch(engine)
      const context = await browser.newContext()
      const page = await context.newPage()
      const pages = new PageTracker(page)
      try {
        const outcome = await runBrowserStep(
          pages,
          { action: "navigate", url: address(closedHost, "x"), timeoutMs: 5_000 },
          stepContext(),
        )
        const code = engine === "chromium" ? "net::ERR_CONNECTION_REFUSED" : "NS_ERROR_CONNECTION_REFUSED"
        expect(outcome.passed).toBe(false)
        expect(outcome.error).toBe(`Browser step: the page could not be loaded: ${code}`)
        expect(outcome.result.detail).toBeUndefined()
        const json = JSON.stringify(outcome)
        if (engine === "chromium") {
          expectNoMarkers(json)
        } else {
          // Firefox keeps the visited path, query and fragment in `url` once
          // its error page commits; immediately after the failure it is still
          // about:blank. Either way no marker may appear outside `url`.
          expect(json).not.toContain(USER)
          expect(json).not.toContain(PASS)
          const { url, ...rest } = outcome.result
          expectNoMarkers(JSON.stringify({ ...outcome, result: rest }))
          expect(url).not.toContain(USER)
          expect(url).not.toContain(PASS)
        }
      } finally {
        await context.close().catch(() => undefined)
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "a navigation that times out stores neither its address nor Playwright's stand-in title",
    async () => {
      const browser = await launch(engine)
      const context = await browser.newContext()
      const page = await context.newPage()
      const pages = new PageTracker(page)
      try {
        const outcome = await runBrowserStep(
          pages,
          { action: "navigate", url: address(baseHost, "held"), timeoutMs: 1_200 },
          stepContext(),
        )
        expect(outcome.passed).toBe(false)
        expect(outcome.error).toBe("Browser step: the page could not be loaded: it did not finish loading within 1.2s")
        expect(outcome.result).not.toHaveProperty("title")
        expectNoMarkers(JSON.stringify(outcome))
      } finally {
        await context.close().catch(() => undefined)
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "a step waiting on another navigation does not quote where the page is going",
    async () => {
      const browser = await launch(engine)
      const context = await browser.newContext()
      const page = await context.newPage()
      const pages = new PageTracker(page)
      try {
        await page.goto(`http://${USER}:${PASS}@${baseHost}/page`, { waitUntil: "load" })
        const held = nextHeldRequest()
        const requestSeen = page.waitForRequest((request) => request.url().includes("/held"))
        await page.evaluate((path) => {
          location.href = path
        }, `/${PATH}/held?token=${QUERY}#${FRAG}`)
        await Promise.all([held, requestSeen])
        const outcome = await runBrowserStep(
          pages,
          { action: "hover", locator: { kind: "css", value: "#hover-target" }, timeoutMs: 800 },
          stepContext(),
        )
        expect(outcome.passed).toBe(false)
        expect(outcome.error).toMatch(/^Browser step: hover on locator\('#hover-target'\) timed out after 0\.8s/)
        expect(outcome.result.detail).toContain("waiting for <address> navigation to finish...")
        expectNoMarkers(JSON.stringify(outcome))
      } finally {
        await context.close().catch(() => undefined)
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "extracting the title of a page that is still loading fails instead of storing its address",
    async () => {
      const browser = await launch(engine)
      const context = await browser.newContext()
      const page = await context.newPage()
      const pages = new PageTracker(page)
      try {
        await page.goto(`http://${USER}:${PASS}@${baseHost}/page`, { waitUntil: "load" })
        const held = nextHeldRequest()
        await page.evaluate((path) => {
          location.href = path
        }, `/${PATH}/held?token=${QUERY}#${FRAG}`)
        await held
        const setValues: Array<readonly [string, string]> = []
        const outcome = await runBrowserStep(
          pages,
          { action: "extract", from: "title", variable: "pageTitle", timeoutMs: 1_200 },
          stepContext({
            setVariable: (name, value) => {
              setValues.push([name, value])
            },
          }),
        )
        expect(outcome.passed).toBe(false)
        expect(outcome.error).toBe("Browser step: the page title could not be read within 1.2s: the page was still loading or could not be opened")
        expect(setValues).toEqual([])
        expectNoMarkers(JSON.stringify(outcome))
        expectNoMarkers(JSON.stringify(setValues))
      } finally {
        await context.close().catch(() => undefined)
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "extract from title reads the document title getter on HTML, SVG and XHTML pages",
    async () => {
      const browser = await launch(engine)
      const context = await browser.newContext()
      const page = await context.newPage()
      const pages = new PageTracker(page)
      try {
        for (const [route, expected] of [
          ["/form-title", "Form Shadow Title"],
          ["/svg-title", "SVG Title"],
          ["/xhtml-title", "XHTML Title"],
        ] as const) {
          await page.goto(`http://${baseHost}${route}`, { waitUntil: "load" })
          let variable: string | undefined
          const outcome = await runBrowserStep(
            pages,
            { action: "extract", from: "title", variable: "pageTitle", timeoutMs: 3_000 },
            stepContext({
              setVariable: (_name, value) => {
                variable = value
              },
            }),
          )
          expect(variable, route).toBe(expected)
          if (engine === "chromium") {
            expect(outcome.passed, route).toBe(true)
            expect(outcome.result.actual, route).toBe(expected)
          }
        }
      } finally {
        await context.close().catch(() => undefined)
        await browser.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

})

