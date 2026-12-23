import { EventEmitter } from "node:events"
import fs from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { Page } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { EXIT_PASSED } from "../../../cli/cli"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { diagnose, pageFacts, perform, runBrowserStep, timeoutReason, unresolvedPlaceholderFailure, type BrowserStepContext } from "../step"
import { BrowserSession } from "../session"
import { replayCli, serialize } from "./support/loop"

describe("unresolvedPlaceholderFailure", () => {
  it("passes a value with no placeholder left in it", () => {
    expect(unresolvedPlaceholderFailure("ada@example.com", "{{variables.email}}")).toBeUndefined()
  })

  it("names a placeholder the step's own text still carries", () => {
    expect(unresolvedPlaceholderFailure("{{env.TEST_EMAIL}}", "{{env.TEST_EMAIL}}")).toBe("{{env.TEST_EMAIL}} is not set")
  })

  it("names a direct node reference or unknown function call left in place", () => {
    expect(unresolvedPlaceholderFailure("id-{{order.response.body.id}}", "id-{{order.response.body.id}}")).toBe(
      "{{order.response.body.id}} is not set",
    )
    expect(unresolvedPlaceholderFailure("{{now()}}", "{{now()}}")).toBe("{{now()}} is not set")
  })

  it("keeps a placeholder that came from a resolved value out of the error", () => {
    expect(unresolvedPlaceholderFailure("key-{{leaked}}", "{{secrets.API_KEY}}")).toBe("a placeholder could not be resolved")
  })

  it("names the first placeholder when the step carries several", () => {
    expect(unresolvedPlaceholderFailure("{{env.A}}/{{env.B}}", "{{env.A}}/{{env.B}}")).toBe("{{env.A}} is not set")
  })
})

/** A Playwright timeout with its call log, as `runBrowserStep` receives it. */
class PlaywrightTimeout extends Error {
  public constructor(message: string) {
    super(message)
    this.name = "TimeoutError"
  }
}

describe("timeoutReason", () => {
  it("says not found only when the call log never got past waiting", () => {
    expect(
      timeoutReason(["locator.fill: Timeout 10000ms exceeded.", "Call log:", "  - waiting for getByLabel('Email')"].join("\n")),
    ).toBe("it was not found (if an earlier step saw it, it may have closed or moved since)")
  })

  it("stays neutral when the locator resolved but never became actionable", () => {
    expect(
      timeoutReason(
        [
          "locator.click: Timeout 10000ms exceeded.",
          "Call log:",
          "  - waiting for getByRole('button', { name: 'Sign in' })",
          "    - locator resolved to <button …>Sign in</button>",
          "    - attempting click action",
        ].join("\n"),
      ),
    ).toBe("it did not become ready in time (see detail)")
  })

  it("stays neutral for a message with no call log to read", () => {
    expect(timeoutReason("Timeout 10000ms exceeded.")).toBe("it did not become ready in time (see detail)")
  })

  it("keeps mapping the actionable states Playwright names", () => {
    expect(timeoutReason('  <div class="overlay" …> intercepts pointer events')).toBe(
      "another element covers it (if this is a visually hidden input, click its label or press Space)",
    )
    expect(timeoutReason("  element is not visible")).toBe("it is not visible")
    expect(timeoutReason("  element is not enabled")).toBe("it is disabled")
    expect(timeoutReason("  element is not editable")).toBe("it is not editable")
    expect(timeoutReason("  element is outside of the viewport")).toBe("it is outside the page")
    expect(timeoutReason("  element is not stable")).toBe("it kept moving")
    expect(timeoutReason("  element is inert")).toBe("it is behind something that blocks the page, such as an open dialog")
  })
})

describe("diagnose", () => {
  const fill: BrowserNodeData = { action: "fill", locator: { kind: "label", value: "Email" }, value: "{{variables.email}}" }
  const click: BrowserNodeData = { action: "click", locator: { kind: "role", role: "button", name: "Sign in" } }

  it("names the step, the timeout and the honest reason", () => {
    const error = new PlaywrightTimeout(
      ["locator.fill: Timeout 10000ms exceeded.", "Call log:", "  - waiting for getByLabel('Email')"].join("\n"),
    )
    expect(diagnose(error, fill, 10_000)).toBe("fill on getByLabel('Email') timed out after 10s: it was not found (if an earlier step saw it, it may have closed or moved since)")
  })

  it("points at the stored detail when the element existed but never became ready", () => {
    const error = new PlaywrightTimeout(
      [
        "locator.click: Timeout 30000ms exceeded.",
        "Call log:",
        "  - waiting for getByRole('button', { name: 'Sign in' })",
        "    - locator resolved to <button …>Sign in</button>",
        "    - attempting click action",
      ].join("\n"),
    )
    expect(diagnose(error, click, 30_000)).toBe(
      "click on getByRole('button', { name: 'Sign in' }) timed out after 30s: it did not become ready in time (see detail)",
    )
  })

  it("lifts the candidates of an ambiguous locator into the error, capped", () => {
    const lines = Array.from({ length: 7 }, (_unused, index) => `    ${index + 1}) <button>…</button> aka getByRole('button', { name: 'Item ${index + 1}' })`)
    const error = new Error(["locator.click: Error: strict mode violation: getByRole('button') resolved to 7 elements:", ...lines].join("\n"))
    const message = diagnose(error, click, 10_000)
    expect(message).toContain("matches 7 elements (getByRole('button', { name: 'Item 1' });")
    expect(message).toContain("Item 5' }); 2 more)")
    expect(message).not.toContain("Item 6")
    expect(message).not.toContain("<button")
  })

  it("omits a candidate too long to show instead of truncating it, and counts it in the remainder", () => {
    const longName = `getByRole('button', { name: '${"x".repeat(90)}' })`
    const error = new Error([
      "locator.click: Error: strict mode violation: getByRole('button') resolved to 2 elements:",
      `    1) <button>…</button> aka ${longName}`,
      "    2) <button>…</button> aka getByRole('button', { name: 'Short' })",
    ].join("\n"))
    const message = diagnose(error, click, 10_000)
    // A half candidate is a half secret: it is left out whole, not cut.
    expect(message).not.toContain(longName.slice(0, 60))
    expect(message).toContain("getByRole('button', { name: 'Short' })")
    expect(message).toContain("1 more")
  })

  it("keeps the page content of Playwright's message out of the diagnosis", () => {
    const error = new PlaywrightTimeout(
      [
        "locator.click: Timeout 10000ms exceeded.",
        "Call log:",
        "  - waiting for getByRole('button', { name: 'Sign in' })",
        '    - locator resolved to <button value="page-value-481" …>Sign in</button>',
        "    - attempting click action",
      ].join("\n"),
    )
    const message = diagnose(error, click, 10_000)
    expect(message).not.toContain("page-value-481")
    expect(message).not.toContain("<button")
  })
})

/** A page whose one locator fails with `error`, and whose browser context cannot be reached. */
function failingPage(error: Error, title = "Title"): Page {
  const locator = { click: () => Promise.reject(error), locator: () => locator }
  return {
    context: () => ({ browser: () => null }),
    url: () => "http://example.test/",
    title: () => Promise.resolve(title),
    isClosed: () => false,
    on: () => undefined,
    once: () => undefined,
    off: () => undefined,
    listenerCount: () => 0,
    locator: () => locator,
  } as unknown as Page
}

/** A page whose tracker never reports another window. */
function tracked(page: Page): { readonly page: Page; readonly closeOpened: () => Promise<boolean> } {
  return { page, closeOpened: async () => false }
}

function pageWithTitle(title: string): Page {
  return {
    context: () => ({ browser: () => null }),
    url: () => "http://example.test/",
    title: () => Promise.resolve(title),
  } as unknown as Page
}

/** A stub Page with real close listeners. */
function eventedPage(): {
  readonly page: Page
  readonly close: () => void
  readonly closeListeners: () => number
} {
  const events = new EventEmitter()
  let closed = false
  const locator: { click: () => Promise<void>; locator: () => unknown } = {
    click: () => Promise.resolve(),
    locator: () => locator,
  }
  const page = {
    on: events.on.bind(events),
    once: events.once.bind(events),
    off: events.off.bind(events),
    listenerCount: (event: string) => events.listenerCount(event),
    isClosed: () => closed,
    context: () => ({ browser: () => null }),
    url: () => "http://example.test/",
    title: () => Promise.resolve("Title"),
    locator: () => locator,
  }
  return {
    page: page as unknown as Page,
    close: () => {
      closed = true
      events.emit("close")
    },
    closeListeners: () => events.listenerCount("close"),
  }
}

const stepContext: BrowserStepContext = {
  resolve: (text) => text,
  assertHostAllowed: () => undefined,
  maskValue: () => undefined,
  mask: (text) => text,
  regexTest: async () => true,
  setVariable: () => undefined,
}

describe("step detail and title controls", () => {
  it("keeps page titles that merely begin with Loading", async () => {
    await expect(pageFacts(pageWithTitle("Loading orders"))).resolves.toMatchObject({ title: "Loading orders" })
    await expect(pageFacts(pageWithTitle("Loading https://x for you"))).resolves.toMatchObject({
      title: "Loading https://x for you",
    })
  })

  it("does not blank a locator line that is not a quoted navigation address", async () => {
    const error = new PlaywrightTimeout(
      ["locator.click: Timeout 10000ms exceeded.", "Call log:", '  - waiting for getByText("http://x")'].join("\n"),
    )
    const outcome = await runBrowserStep(
      tracked(failingPage(error)),
      { action: "click", locator: { kind: "css", value: "#x" } },
      stepContext,
    )
    expect(outcome.result.detail).toContain('waiting for getByText("http://x")')
    expect(outcome.result.detail).not.toContain("<address>")
  })

  it("fails a step promptly when its page closes while the tab check is pending", async () => {
    const stub = eventedPage()
    const before = stub.closeListeners()
    const started = Date.now()
    const running = runBrowserStep(
      {
        page: stub.page,
        closeOpened: () =>
          new Promise<boolean>((_resolve, reject) => {
            stub.page.once("close", () => reject(new Error("the browser was closed")))
          }),
      },
      { action: "click", locator: { kind: "css", value: "#x" }, timeoutMs: 5_000 },
      stepContext,
    )
    setTimeout(stub.close, 10)
    const outcome = await running
    expect(outcome.passed).toBe(false)
    expect(outcome.error).toBe("Browser step: the browser was closed")
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(stub.closeListeners()).toBe(before)
  }, 5_000)

  it("rewrites navigated-to and repeated call-log lines too", async () => {
    const marker = "m25-fake-logged-address-6Zc"
    const logged = `http://m25-fake-user:m25-fake-pass@example.test/${marker}`
    const error = new PlaywrightTimeout(
      [
        "locator.click: Timeout 10000ms exceeded.",
        "Call log:",
        "  - waiting for locator('#x')",
        `    2 × waiting for "${logged}" navigation to finish...`,
        `    - navigated to "${logged}"`,
      ].join("\n"),
    )
    const outcome = await runBrowserStep(
      tracked(failingPage(error)),
      { action: "click", locator: { kind: "css", value: "#x" } },
      stepContext,
    )
    expect(outcome.result.detail).toContain("2 × waiting for <address> navigation to finish...")
    expect(outcome.result.detail).toContain("- navigated to <address>")
    expect(outcome.result.detail).not.toContain(marker)
  })


})

describe("perform needs-review backstop", () => {
  const config: BrowserNodeData = { action: "needs-review", reason: "upload" }
  const ctx: BrowserStepContext = {
    resolve: (text) => text,
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async () => true,
    setVariable: () => undefined,
  }

  it("refuses a needs-review step without touching the page", async () => {
    await expect(perform({} as Page, config, ctx, 10_000)).rejects.toThrow(
      "this step needs review and cannot run",
    )
  })

  it("prefixes the needs-review refusal exactly once through runBrowserStep", async () => {
    const page = {
      context: () => ({ browser: () => null }),
      url: () => "about:blank",
      title: async () => "",
      isClosed: () => true,
      on: () => undefined,
      once: () => undefined,
      off: () => undefined,
      listenerCount: () => 0,
    } as unknown as Page
    const outcome = await runBrowserStep(tracked(page), config, ctx)
    expect(outcome).toMatchObject({
      passed: false,
      error: "Browser step: this step needs review and cannot run",
    })
  })
})

describe("replay waits for a step's own requests", () => {
  const PARTIAL_UPDATE_MS = 600
  const cities = (country: string): string =>
    (country === "BB" ? ["", "North", "Harbor"] : ["", "South", "Harbor"])
      .map((city) => `<option>${city}</option>`)
      .join("")
  const cityFields = (country: string): string =>
    `<label for="t">City</label><select id="t" name="t">${cities(country)}</select><label for="n">Note</label><input id="n" name="n">`
  const panel = `<!doctype html><meta charset="utf-8"><title>Panel</title>
<label for="c">Country</label><select id="c" name="c" onchange="fetch('/part?country='+this.value).then(r=>r.text()).then(h=>p.innerHTML=h)"><option selected>AA</option><option>BB</option></select>
<div id="p">${cityFields("AA")}</div>
<button onclick="fetch('/save',{method:'POST',body:new URLSearchParams({c:document.getElementById('c').value,t:document.getElementById('t').value,n:document.getElementById('n').value})}).then(()=>document.body.insertAdjacentHTML('beforeend','<h1>Saved</h1>'))">Send</button>`

  let channel: BrowserChannel | undefined
  let server: Server
  let base: string
  let writes: string[] = []

  beforeAll(async () => {
    // fallow-ignore-next-line complexity -- one test server route table; its branches are fixture URLs, not shared logic.
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      if (request.method === "POST" && url.pathname === "/save") {
        let body = ""
        request.on("data", (chunk: Buffer) => (body += chunk.toString()))
        request.on("end", () => {
          writes.push(body)
          response.writeHead(204).end()
        })
        return
      }
      if (url.pathname === "/panel") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(panel)
        return
      }
      if (url.pathname === "/part") {
        const country = url.searchParams.get("country") === "BB" ? "BB" : "AA"
        setTimeout(() => {
          if (!response.writableEnded) {
            response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(cityFields(country))
          }
        }, PARTIAL_UPDATE_MS)
        return
      }
      if (url.pathname === "/leave") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
          `<!doctype html><a id="go" href="/next-page">Next</a><script>go.addEventListener("click", () => fetch("/old-fetch"))</script>`,
        )
        return
      }
      if (url.pathname === "/old-fetch") return
      if (url.pathname === "/next-page") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><h1>Next</h1>")
        return
      }
      if (url.pathname === "/frames-page") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
          `<!doctype html><h1>Frames</h1><a id="go" href="/frames-next">Next</a><iframe src="/frames-inner"></iframe><script>go.addEventListener("click", () => document.querySelector("iframe").contentWindow.fetch("/never-iframe"))</script>`,
        )
        return
      }
      if (url.pathname === "/frames-inner") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><p>inner</p>")
        return
      }
      if (url.pathname === "/frames-next") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><h1>Next</h1>")
        return
      }
      if (url.pathname === "/never-iframe") return
      if (url.pathname === "/scroll-fetch") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
          `<!doctype html><div style="height:3000px"></div><button id="go">Go</button><div id="p">${cityFields("AA")}</div><div style="height:3000px"></div><script>addEventListener("scroll", () => fetch("/part?country=BB").then(r => r.text()).then(h => p.innerHTML = h), { once: true })</script>`,
        )
        return
      }
      if (url.pathname === "/route") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
          `<!doctype html><button id="go" onclick="history.pushState(null, '', '/route/next'); fetch('/route-data')">Go</button>`,
        )
        return
      }
      if (url.pathname === "/route-data") {
        setTimeout(() => {
          if (!response.writableEnded) response.writeHead(200).end("ok")
        }, PARTIAL_UPDATE_MS)
        return
      }
      if (url.pathname === "/late-field") {
        const late = `<!doctype html><meta charset="utf-8"><title>Late field</title>
<label for="c">Country</label><select id="c" disabled onchange="fetch('/part?country='+this.value).then(r=>r.text()).then(h=>p.innerHTML=h)"><option selected>AA</option><option>BB</option></select>
<div id="p">${cityFields("AA")}</div>
<script>setTimeout(() => { document.getElementById("c").disabled = false }, 6_000)</script>`
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(late)
        return
      }
      response.writeHead(404).end()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })

  it(
    "gets the city after a 600 ms partial update replaces the filled fields",
    async (context) => {
      if (channel === undefined) context.skip()
      writes = []
      const workflow = serialize([
        { action: "navigate", url: `${base}/panel` },
        { action: "select", locator: { kind: "css", value: "#c" }, values: ["BB"] },
        { action: "select", locator: { kind: "css", value: "#t" }, values: ["Harbor"] },
        { action: "fill", locator: { kind: "css", value: "#n" }, value: "hi" },
        { action: "click", locator: { kind: "role", role: "button", name: "Send", exact: true } },
        { action: "expect-visible", locator: { kind: "role", role: "heading", name: "Saved", exact: true } },
      ] satisfies BrowserNodeData[])
      try {
        const result = await replayCli(workflow.file, channel)
        expect(result.code).toBe(EXIT_PASSED)
        expect(writes).toEqual(["c=BB&t=Harbor&n=hi"])
      } finally {
        fs.rmSync(workflow.dir, { recursive: true, force: true })
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not wait for a fetch the page it left started",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, channel })
      try {
        const opened = await session.run((pages) =>
          runBrowserStep(pages, { action: "navigate", url: `${base}/leave` }, stepContext),
        )
        expect(opened.passed).toBe(true)
        const started = Date.now()
        const outcome = await session.run((pages) =>
          runBrowserStep(
            pages,
            { action: "click", locator: { kind: "css", value: "#go" }, timeoutMs: 10_000 },
            stepContext,
          ),
        )
        expect(outcome.passed).toBe(true)
        expect(Date.now() - started).toBeLessThan(4_000)
      } finally {
        await session.close()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "waits for a fetch that scrolling to the element started, so the next step fills the new field",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, channel })
      try {
        const outcomes = await session.run(async (pages) => {
          const results = []
          for (const step of [
            { action: "navigate", url: `${base}/scroll-fetch` },
            { action: "click", locator: { kind: "css", value: "#go" }, scrollTo: 0.5 },
            { action: "fill", locator: { kind: "css", value: "#n" }, value: "hi" },
          ] satisfies BrowserNodeData[]) results.push(await runBrowserStep(pages, step, stepContext))
          await pages.page.waitForTimeout(2 * PARTIAL_UPDATE_MS)
          return { results, note: await pages.page.locator("#n").inputValue() }
        })
        expect(outcomes.results.map((outcome) => outcome.passed)).toEqual([true, true, true])
        expect(outcomes.note).toBe("hi")
      } finally {
        await session.close()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not wait for a fetch an old page started in a child frame",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, channel })
      try {
        const opened = await session.run((pages) =>
          runBrowserStep(pages, { action: "navigate", url: `${base}/frames-page` }, stepContext),
        )
        expect(opened.passed).toBe(true)
        const started = Date.now()
        const outcome = await session.run((pages) =>
          runBrowserStep(
            pages,
            { action: "click", locator: { kind: "css", value: "#go" }, timeoutMs: 10_000 },
            stepContext,
          ),
        )
        expect(outcome.passed).toBe(true)
        expect(Date.now() - started).toBeLessThan(4_000)
      } finally {
        await session.close()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "waits for a fetch started by a click that changes the route in place",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, channel })
      try {
        const opened = await session.run((pages) =>
          runBrowserStep(pages, { action: "navigate", url: `${base}/route` }, stepContext),
        )
        expect(opened.passed).toBe(true)
        const started = Date.now()
        const outcome = await session.run((pages) =>
          runBrowserStep(
            pages,
            { action: "click", locator: { kind: "css", value: "#go" }, timeoutMs: 10_000 },
            stepContext,
          ),
        )
        const elapsed = Date.now() - started
        expect(outcome.passed).toBe(true)
        expect(elapsed).toBeGreaterThanOrEqual(550)
        expect(elapsed).toBeLessThan(2_500)
      } finally {
        await session.close()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "waits up to the limit after an action that took longer than the limit",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, channel })
      try {
        const opened = await session.run((pages) =>
          runBrowserStep(pages, { action: "navigate", url: `${base}/late-field` }, stepContext),
        )
        expect(opened.passed).toBe(true)
        const started = Date.now()
        const outcome = await session.run((pages) =>
          runBrowserStep(
            pages,
            {
              action: "select",
              locator: { kind: "css", value: "#c" },
              values: ["BB"],
              timeoutMs: 10_000,
            },
            stepContext,
          ),
        )
        const elapsed = Date.now() - started
        expect(outcome.passed).toBe(true)
        expect(outcome.result.evidenceNote).toBeUndefined()
        expect(elapsed).toBeGreaterThanOrEqual(6_400)
      } finally {
        await session.close()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )
})

/** A page whose click starts a request of `resourceType` that never finishes. */
function waitingPage(resourceType: string): Page {
  const events = new EventEmitter()
  const request = { resourceType: () => resourceType }
  const locator = {
    click: () => {
      events.emit("request", request)
      return Promise.resolve()
    },
    locator: () => locator,
  }
  const page = {
    on: events.on.bind(events),
    once: events.once.bind(events),
    off: events.off.bind(events),
    listenerCount: (event: string) => events.listenerCount(event),
    isClosed: () => false,
    context: () => ({ browser: () => null }),
    url: () => "http://example.test/",
    title: () => Promise.resolve("Title"),
    locator: () => locator,
  }
  return page as unknown as Page
}

describe("waiting for a step's own requests", () => {
  it("passes a step within its limit when a request it started never ends, and notes it", async () => {
    const page = waitingPage("fetch")
    const started = Date.now()
    const outcome = await runBrowserStep(
      tracked(page),
      { action: "click", locator: { kind: "css", value: "#go" }, timeoutMs: 400 },
      stepContext,
    )
    const elapsed = Date.now() - started
    expect(outcome.passed).toBe(true)
    expect(outcome.result.evidenceNote).toBe("The page was still waiting for the server when this step ended.")
    expect(elapsed).toBeGreaterThanOrEqual(250)
    expect(elapsed).toBeLessThan(2_000)
  })

  it("keeps a failed action failed without waiting for its limit", async () => {
    const page = {
      context: () => ({ browser: () => null }),
      url: () => "http://example.test/",
      title: () => Promise.resolve("Title"),
      on: () => undefined,
      off: () => undefined,
      once: () => undefined,
      isClosed: () => false,
      locator: () => ({ click: () => Promise.reject(new Error("boom")) }),
    } as unknown as Page
    const started = Date.now()
    const outcome = await runBrowserStep(
      tracked(page),
      { action: "click", locator: { kind: "css", value: "#go" }, timeoutMs: 2_000 },
      stepContext,
    )
    expect(outcome.passed).toBe(false)
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

describe("unknown Firefox page address", () => {
  it("leaves the URL out of page facts and fails expect-url and extract url when the page does not answer", async () => {
    vi.useFakeTimers()
    try {
      const page = {
        context: () => ({ browser: () => ({ browserType: () => ({ name: () => "firefox" }) }) }),
        isClosed: () => false,
        url: () => "http://race-user:race-pass@failed.test/path",
        evaluate: () => new Promise(() => undefined),
        title: () => Promise.resolve("Slow page"),
      } as unknown as Page
      const setVariable = vi.fn()
      const ctx: BrowserStepContext = { ...stepContext, setVariable }
      const facts = pageFacts(page)
      const expectUrl = perform(page, { action: "expect-url", url: "failed.test", match: "contains" }, ctx, 200).then(
        () => null,
        (error: unknown) => error,
      )
      const extract = perform(page, { action: "extract", from: "url", variable: "where" }, ctx, 1_000).then(
        () => null,
        (error: unknown) => error,
      )
      await vi.advanceTimersByTimeAsync(1_200)
      await expect(facts).resolves.toEqual({ title: "Slow page" })
      expect((await expectUrl as Error).message).toBe("the page URL did not contain the expected URL within 0.2s")
      expect((await extract as Error).message).toBe("the page did not answer, so its address could not be read")
      expect(setVariable).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
