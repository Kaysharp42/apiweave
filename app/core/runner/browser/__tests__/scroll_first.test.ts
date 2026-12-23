// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserSession } from "../session"
import { runBrowserStep, type BrowserStepContext } from "../step"

const PAGES: Readonly<Record<string, string>> = {
  "/frame": `<!doctype html><body style="margin:0"><div style="height:300px"></div><iframe id=f src="/inner" style="width:600px;height:300px"></iframe></body>`,
  "/grow": `<!doctype html><body><div id=l></div><p id=o style="position:fixed;top:0;right:0"></p><script>
    let count = 0
    const add = () => {
      for (let index = 0; index < 30; index += 1) {
        const button = document.createElement("button")
        button.className = "r"
        button.style.cssText = "display:block;height:40px"
        const current = count++
        button.textContent = "Row " + current
        button.onclick = () => { o.textContent += "Row " + current + ";" }
        l.append(button)
      }
    }
    add()
    const original = Element.prototype.scrollTo
    Element.prototype.scrollTo = function (...args) {
      original.apply(this, args)
      if (this === document.scrollingElement && count < 90) add()
    }
  </script></body>`,
  "/nth-child": `<!doctype html><body><div id=l></div><p id=o style="position:fixed;top:0;right:0"></p><script>
    const make = (text) => {
      const button = document.createElement("button")
      button.className = "r"
      button.style.cssText = "display:block;height:40px"
      button.textContent = text
      button.onclick = () => { o.textContent += text + ";" }
      return button
    }
    for (let index = 0; index < 40; index += 1) l.append(make("Row " + index))
    let added = false
    const original = Element.prototype.scrollTo
    Element.prototype.scrollTo = function (...args) {
      original.apply(this, args)
      if (this === document.scrollingElement && !added) {
        added = true
        l.prepend(make("New"))
      }
    }
  </script></body>`,
  "/rounding": `<!doctype html><body style="margin:0"><div style="height:352.5px"></div><button id=b style="display:block;height:21px;margin:0;padding:0;border:0" onclick="window.clicked=true">Go</button><div style="height:1500px"></div><script>
    window.scrolls = 0
    window.clicked = false
    addEventListener("scroll", () => { window.scrolls += 1 })
  </script></body>`,
  "/confirm": `<!doctype html><body><div style="height:1500px"></div><button id=b onclick="window.clicked=true">Go</button><script>
    window.answers = { scroll: null }
    window.clicked = false
    const original = Element.prototype.scrollTo
    Element.prototype.scrollTo = function (...args) {
      original.apply(this, args)
      if (this === document.scrollingElement && window.answers.scroll === null) window.answers.scroll = confirm("Leave?")
    }
  </script></body>`,
  "/block": `<!doctype html><body><div style="height:1500px"></div><button id=b onclick="document.body.dataset.clicked='yes'">Go</button><script>
    Element.prototype.scrollTo = function () { const start = Date.now(); while (Date.now() - start < 5000) {} }
  </script></body>`,
  "/gone": `<!doctype html><body><div style="height:1500px"></div><button id=b onclick="document.body.dataset.clicked='yes'">Go</button><script>
    const original = Element.prototype.scrollTo
    Element.prototype.scrollTo = function (...args) {
      original.apply(this, args)
      if (this === document.scrollingElement) document.getElementById("b")?.remove()
    }
  </script></body>`,
  "/blocked-scroll": `<!doctype html><body><div style="height:1500px"></div><button id=b onclick="document.body.dataset.clicked='yes'">Go</button><script>
    addEventListener("scroll", () => { const start = Date.now(); while (Date.now() - start < 8000) {} }, { once: true })
  </script></body>`,
  "/field": `<!doctype html><body style="margin:0"><input id=pw oninput="fetch('/typed?'+this.value)"></body>`,
  "/inner": "",
}

let channel: BrowserChannel | undefined
let server: Server
let otherServer: Server
let base = ""
let other = ""
let typed: string[] = []

function innerPage(swapTo: string): string {
  return `<!doctype html><body style="margin:0"><div style="height:900px"></div><input id=pw oninput="fetch('/typed?'+this.value)"><script>
    addEventListener("scroll", () => { parent.document.getElementById("f").src = ${JSON.stringify(swapTo)} }, { once: true })
  </script></body>`
}

function serve(tag: string): (request: { url?: string | undefined }, response: import("node:http").ServerResponse) => void {
  return (request, response) => {
    const url = request.url ?? "/"
    const path = url.split("?")[0] ?? "/"
    if (path === "/typed") {
      typed.push(`${tag}:${url.slice("/typed?".length)}`)
      response.writeHead(204).end()
      return
    }
    if (path === "/frame" && tag === "approved") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGES[path] ?? "")
      return
    }
    if (path === "/inner" && tag === "approved") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(innerPage(`${other}/field`))
      return
    }
    const page = PAGES[path]
    if (page === undefined || page === "") response.writeHead(404).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page)
  }
}

beforeAll(async () => {
  server = createServer(serve("approved"))
  otherServer = createServer(serve("OTHER"))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  await new Promise<void>((resolve) => otherServer.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  other = `http://localhost:${(otherServer.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  server.closeAllConnections()
  otherServer.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await new Promise<void>((resolve) => otherServer.close(() => resolve()))
})

function stepContext(allowHost?: string): BrowserStepContext {
  return {
    resolve: (text) => text.replace("{{secrets.K}}", "s3cret"),
    assertHostAllowed: (host) => {
      if (allowHost !== undefined && host !== allowHost) throw new Error("refused")
    },
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async (pattern, text) => new RegExp(pattern).test(text),
    setVariable: () => undefined,
  }
}

async function run<T = undefined>(
  path: string,
  config: BrowserNodeData,
  ctx: BrowserStepContext,
  read?: (page: Page) => Promise<T>,
): Promise<{ outcome: Awaited<ReturnType<typeof runBrowserStep>>; elapsed: number; read: T | undefined }> {
  if (channel === undefined) throw new Error("A browser is required")
  const session = new BrowserSession({ headless: true, channel })
  try {
    return await session.run(async (pages) => {
      await pages.page.goto(`${base}${path}`, { waitUntil: "load" })
      await pages.page.waitForTimeout(150)
      const started = Date.now()
      const outcome = await runBrowserStep(pages, config, ctx)
      const elapsed = Date.now() - started
      const value = read === undefined ? undefined : await read(pages.page)
      return { outcome, elapsed, read: value }
    })
  } finally {
    await session.close()
  }
}

const click = (selector: string, extra: Record<string, unknown>): BrowserNodeData =>
  ({ action: "click", locator: { kind: "css", value: selector }, timeoutMs: 2_500, ...extra }) as BrowserNodeData

describe("scroll first", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it(
    "never types a secret when the scroll points its iframe at another host",
    async () => {
      typed = []
      const config = {
        action: "fill",
        locator: { kind: "css", value: "#pw", frame: "#f" },
        value: "{{secrets.K}}",
        timeoutMs: 3_000,
        scrollTo: 0.5,
      } as BrowserNodeData
      const result = await run("/frame", config, stepContext(new URL(base).host), (page) => page.waitForTimeout(250))
      expect(result.outcome.passed).toBe(false)
      expect(typed.filter((entry) => entry.startsWith("OTHER:"))).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stops without clicking when an nth list grows on scroll",
    async () => {
      const config = {
        action: "click",
        locator: { kind: "css", value: ".r", nth: -1 },
        timeoutMs: 2_500,
        scrollTo: 0.5,
      } as BrowserNodeData
      const result = await run("/grow", config, stepContext(), (page) => page.locator("#o").textContent())
      expect(result.outcome.passed).toBe(false)
      expect(result.outcome.error).toContain("scrolling to it changed the page, so it may now be another element")
      expect(result.read).toBe("")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stops without clicking when a :nth-child list grows on scroll",
    async () => {
      const config = {
        action: "click",
        locator: { kind: "css", value: "#l > button:nth-child(31)" },
        timeoutMs: 2_500,
        scrollTo: 0.5,
      } as BrowserNodeData
      const result = await run("/nth-child", config, stepContext(), (page) => page.locator("#o").textContent())
      expect(result.outcome.passed).toBe(false)
      expect(result.outcome.error).toContain("scrolling to it changed the page, so it may now be another element")
      expect(result.read).toBe("")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it("does not move the element for a rounding difference when nothing hides it", async () => {
    const result = await run("/rounding", click("#b", { scrollTo: 0.5 }), stepContext(), async (page) => {
      await page.waitForTimeout(100)
      return page.evaluate(() => ({
        scrolls: (window as unknown as { scrolls: number }).scrolls,
        clicked: (window as unknown as { clicked: boolean }).clicked,
      }))
    })
    expect(result.outcome.passed).toBe(true)
    expect(result.read).toEqual({ scrolls: 0, clicked: true })
  })

  it("does not let a confirm opened by the scroll take the click's answer", async () => {
    const result = await run("/confirm", click("#b", { dialog: "accept", scrollTo: 0.5 }), stepContext(), (page) =>
      page.evaluate(() => ({
        scroll: (window as unknown as { answers: { scroll: boolean | null } }).answers.scroll,
        clicked: (window as unknown as { clicked: boolean }).clicked,
      })),
    )
    expect(result.outcome.passed).toBe(true)
    expect(result.read).toEqual({ scroll: false, clicked: true })
  })

  it("ends at the step timeout when the page's own scrollTo blocks", async () => {
    const result = await run("/block", click("#b", { scrollTo: 0.5, timeoutMs: 1_000 }), stepContext())
    expect(result.outcome.passed).toBe(false)
    expect(result.outcome.error).toContain("the page did not answer while it was scrolled")
    expect(result.elapsed).toBeLessThan(5_000)
  })

  it("reports the shared message when the element is gone after the scroll", async () => {
    const result = await run("/gone", click("#b", { scrollTo: 0.5, timeoutMs: 1_000 }), stepContext())
    expect(result.outcome.passed).toBe(false)
    expect(result.outcome.error).toContain("after scrolling to it, it was gone or the page did not answer")
  })

  it("ends within its limit plus margin when the page blocks after the scroll", async () => {
    const result = await run("/blocked-scroll", click("#b", { scrollTo: 0.5, timeoutMs: 1_500 }), stepContext())
    expect(result.outcome.passed).toBe(false)
    expect(result.elapsed).toBeLessThan(1_500 + 5_000)
  })
})
