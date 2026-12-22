import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { DynamicFunctions } from "../dynamic_functions"
import { WorkflowExecutor, type WorkflowGraph } from "../executor"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { SafeHttp } from "../safe_http"
import { BrowserSession } from "../browser/session"
import { launchFirefoxInstead } from "../browser/__tests__/support/firefox_launch"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "./browser_test_channel"

const open = (url: string): string => `<button onclick="window.open('${url}')">Go</button>`
const PAGES: Readonly<Record<string, string>> = {
  late: open("/late"),
  selfclosed: `<button onclick="window.open('/late').close()">Go</button>`,
  javascript: open("javascript:1"),
  fast: open("/fast"),
  between: `<button onclick="setTimeout(()=>window.open('/fast'),1500)">Go</button>`,
  killed: `<button onclick="fetch('/kill')">Go</button>`,
  crashed: `<button onclick="var x=new XMLHttpRequest();x.open('GET','/crash',false);x.send()">Go</button>`,
  churn: `<p id=t></p><script>setInterval(()=>{t.textContent=String(Date.now())},40)</script><button onclick="1">Go</button>`,
}
const TAIL = `<button onclick="fetch('/write',{method:'POST'})">Write</button><p id=late></p><script>setTimeout(()=>{late.textContent='ready'},2500)</script>`
const OPENED = "Browser step: the step opened a new tab or window, which browser steps do not support yet"
const OPENED_BEFORE = "Browser step: a new tab or window opened after the previous step, which browser steps do not support yet; this step did not run"
const STUCK = "Browser step: the step opened a new tab or window that could not be closed"
const STUCK_BEFORE = "Browser step: a tab or window that opened before this step could not be closed; this step did not run"

let channel: BrowserChannel | undefined
let server: Server
let base: string
let writes = 0
let killBrowser: () => void = () => undefined
let crashPage: () => void = () => undefined

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
    const html = (body: string): void => {
      response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><body>${body}`)
    }
    if (path === "/write") {
      writes += 1
      response.writeHead(204).end()
    } else if (path === "/kill") {
      killBrowser()
      response.writeHead(204).end()
    } else if (path === "/crash") {
      crashPage()
    } else if (path === "/fast") {
      html("popup")
    } else if (path === "/late") {
      setTimeout(() => html("<script>opener.location.href='/fast'</script>"), 600)
    } else if (path.startsWith("/page/")) {
      html((PAGES[path.slice("/page/".length)] ?? "") + TAIL)
    } else {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

const step = (nodeId: string, config: Record<string, unknown>): WorkflowNode =>
  ({ nodeId, type: "browser", position: { x: 0, y: 0 }, config: { continueOnFail: true, ...config } }) as WorkflowNode
const button = (name: string) => ({ kind: "role", role: "button", name, exact: true })
const go = step("go", { action: "click", locator: button("Go") })
const late = step("late", { action: "expect-text", locator: { kind: "css", value: "#late" }, text: "ready" })
const write = step("write", { action: "click", locator: button("Write") })
const wait = { nodeId: "d", type: "delay", position: { x: 0, y: 0 }, config: { duration: 2_500 } } as unknown as WorkflowNode

function start(session: BrowserSession, signal: AbortSignal | undefined, ...steps: WorkflowNode[]) {
  writes = 0
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const executor = new WorkflowExecutor({
    clock,
    rng,
    http: new SafeHttp(),
    functions: new DynamicFunctions(clock, rng),
    browserSession: session,
  })
  const startNode = { nodeId: "start", type: "start", position: { x: 0, y: 0 } }
  const endNode = { nodeId: "end", type: "end", position: { x: 0, y: 0 } }
  const nodes = [startNode, ...steps, endNode]
  const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
  const graph = { nodes, edges } as unknown as WorkflowGraph
  return executor.executeWorkflow(graph, signal === undefined ? {} : { cancelSignal: signal })
}

type ClosePage = (runBeforeUnload: boolean) => Promise<void>
/** The class both a real window's close command and an injected fault go through. */
function closing(page: Page): { closePage: ClosePage } {
  const connection = page as unknown as { _connection: { toImpl(object: unknown): { delegate: object } } }
  return Object.getPrototypeOf(connection._connection.toImpl(page).delegate) as { closePage: ClosePage }
}

/** End the browser process at once, as a crash or a task manager kill does. */
function killBrowserProcess(page: Page): void {
  const browser = page.context().browser()
  if (browser === null) return
  const connection = browser as unknown as {
    _connection: { toImpl(object: unknown): { options: { browserProcess: { kill(signal: string): void } } } }
  }
  connection._connection.toImpl(browser).options.browserProcess.kill("SIGKILL")
}

const FORCED_FIREFOX = process.env["APIWEAVE_TEST_BROWSER"] === "firefox"
const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
const ENGINES = FORCED_FIREFOX ? (["firefox"] as const) : FIREFOX ? (["chromium", "firefox"] as const) : (["chromium"] as const)

describe.each(ENGINES)("%s window closing", { timeout: 60_000 }, (engine) => {
  let restore: (() => void) | undefined
  let session: BrowserSession | undefined

  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) {
      skip()
      return
    }
    if (engine === "firefox") restore = launchFirefoxInstead()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await session?.close()
    session = undefined
    restore?.()
    restore = undefined
  })

  const page = async (): Promise<Page> => {
    const opened = await session?.currentPage()
    if (opened === null || opened === undefined) throw new Error("no page")
    return opened
  }

  const prepare = async (name: string): Promise<void> => {
    session = new BrowserSession({ channel: channel ?? "chromium", headless: true })
    const out = await start(session, undefined, step("open", { action: "navigate", url: `${base}/page/${name}` }))
    expect(out.status).toBe("passed")
  }

  const errors = async (...steps: WorkflowNode[]): Promise<Record<string, string | null>> => {
    if (session === undefined) throw new Error("session is not ready")
    const out = await start(session, undefined, ...steps)
    return Object.fromEntries(
      out.results.filter((result) => steps.some((candidate) => candidate.nodeId === result.nodeId)).map((result) => [result.nodeId, result.error ?? null]),
    )
  }

  it(
    "slow window fails its step and cannot redirect the page",
    async () => {
      await prepare("late")
      expect(await errors(go, late, write)).toEqual({ go: OPENED, late: null, write: null })
      expect((await page()).url()).toBe(`${base}/page/late`)
      expect((await page()).context().pages()).toHaveLength(1)
      expect(writes).toBe(1)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "self-closed window still fails its step",
    async () => {
      await prepare("selfclosed")
      expect(await errors(go)).toEqual({ go: OPENED })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "javascript: window fails its step",
    async () => {
      await prepare("javascript")
      expect(await errors(go)).toEqual({ go: OPENED })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stuck window blocks later writes until it closes",
    async () => {
      await prepare("fast")
      const spy = vi.spyOn(closing(await page()), "closePage").mockImplementation(() => new Promise(() => undefined))
      expect(await errors(go, write)).toEqual({ go: STUCK, write: STUCK_BEFORE })
      expect(writes).toBe(0)
      spy.mockRestore()
      expect(await errors(write)).toEqual({ write: null })
      expect(writes).toBe(1)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stuck window on the last step fails the run",
    async () => {
      await prepare("fast")
      vi.spyOn(closing(await page()), "closePage").mockImplementation(() => new Promise(() => undefined))
      await (await page()).evaluate(() => {
        const target = document.querySelector("button")
        if (target !== null) target.onclick = () => void setTimeout(() => window.open("/fast"), 60)
      })
      if (session === undefined) throw new Error("session is not ready")
      const out = await start(session, undefined, go)
      expect(out.status).toBe("failed")
      expect(out.results.find((result) => result.nodeId === "go")?.error).toBe(STUCK)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "window opened between steps stops the next step",
    async () => {
      await prepare("between")
      expect(await errors(go, wait, write)).toEqual({ go: null, d: null, write: OPENED_BEFORE })
      expect(writes).toBe(0)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "cancel while closing ends promptly as cancelled",
    async () => {
      await prepare("fast")
      vi.spyOn(closing(await page()), "closePage").mockImplementation(() => new Promise(() => undefined))
      if (session === undefined) throw new Error("session is not ready")
      const controller = new AbortController()
      const running = start(session, controller.signal, go, write)
      await vi.waitFor(async () => expect((await page()).context().pages()).toHaveLength(2), { timeout: 5_000 })
      const at = Date.now()
      controller.abort()
      const out = await running
      expect(Date.now() - at).toBeLessThan(2_000)
      expect(out.status).toBe("cancelled")
      expect(writes).toBe(0)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "self-closing last page passes",
    async () => {
      session = new BrowserSession({ channel: channel ?? "chromium", headless: true })
      await session.run(async (pages) => {
        await pages.page.setContent(
          '<!doctype html><p id=t></p><script>setInterval(()=>{t.textContent=String(Date.now())},40)</script><button onclick="setTimeout(()=>window.close(),500)">Go</button>',
        )
      })
      const out = await start(session, undefined, go)
      expect(out.status).toBe("passed")
      expect(out.results.find((result) => result.nodeId === "go")?.error ?? undefined).toBeUndefined()
      await vi.waitFor(async () => expect((await page()).isClosed()).toBe(true), { timeout: 2_000 })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "a page that closes itself during the step fails",
    async () => {
      session = new BrowserSession({ channel: channel ?? "chromium", headless: true })
      await session.run(async (pages) => {
        await pages.page.setContent('<!doctype html><button onclick="window.close()">Go</button>')
      })
      const out = await start(session, undefined, go)
      expect(out.status).toBe("failed")
      expect(out.results.find((result) => result.nodeId === "go")?.error).toBe("Browser step: the browser was closed")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "a browser killed right after the last click lands fails the run",
    async () => {
      await prepare("killed")
      const target = await page()
      killBrowser = () => killBrowserProcess(target)
      const out = await start(session, undefined, go)
      expect(out.status).toBe("failed")
      expect(out.results.find((result) => result.nodeId === "go")?.error).toBe("Browser step: the browser was closed")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.skipIf(engine === "firefox")(
    "a crashed page fails its last step",
    async () => {
      await prepare("crashed")
      const target = await page()
      const cdp = await target.context().newCDPSession(target)
      crashPage = () => void cdp.send("Page.crash").catch(() => undefined)
      const out = await start(session, undefined, go)
      expect(out.status).toBe("failed")
      expect(out.results.find((result) => result.nodeId === "go")?.error).toBe("Browser step: the page crashed")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "a window opened during a failed step's evidence does not blame the next step",
    async () => {
      await prepare("churn")
      const target = await page()
      const bad = step("bad", { action: "click", locator: button("Nope"), timeoutMs: 500 })
      const running = start(session, undefined, bad, write)
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      await target.evaluate(() => {
        window.open("/fast")
      })
      const out = await running
      const result = (nodeId: string) => out.results.find((candidate) => candidate.nodeId === nodeId)
      expect(result("bad")?.error).toContain("timed out")
      expect(result("write")?.error ?? null).toBeNull()
      expect(writes).toBe(1)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
