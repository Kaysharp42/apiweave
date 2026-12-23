import { EventEmitter } from "node:events"
import { describe, expect, it } from "vitest"
import type { Page } from "playwright-core"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { diagnose, pageFacts, perform, runBrowserStep, timeoutReason, unresolvedPlaceholderFailure, type BrowserStepContext } from "../step"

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
    url: () => "http://example.test/",
    title: () => Promise.resolve(title),
    isClosed: () => false,
    on: () => undefined,
    once: () => undefined,
    off: () => undefined,
    listenerCount: () => 0,
    locator: () => locator,
    context: () => {
      throw new Error("no browser context")
    },
  } as unknown as Page
}

function pageWithTitle(title: string): Page {
  return {
    url: () => "http://example.test/",
    title: () => Promise.resolve(title),
  } as unknown as Page
}

/** A stub Page with real close listeners and a tab check that never answers. */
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
    url: () => "http://example.test/",
    title: () => Promise.resolve("Title"),
    locator: () => locator,
    context: () => ({ newCDPSession: () => new Promise(() => undefined) }),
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
      failingPage(error),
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
      stub.page,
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

  it("fails a step at its timeout when the tab check never answers", async () => {
    const stub = eventedPage()
    const before = stub.closeListeners()
    const started = Date.now()
    const outcome = await runBrowserStep(
      stub.page,
      { action: "click", locator: { kind: "css", value: "#x" }, timeoutMs: 300 },
      stepContext,
    )
    const elapsed = Date.now() - started
    expect(outcome.passed).toBe(false)
    expect(outcome.error).toBe("Browser step: APIWeave could not check for a new tab or window within 0.3s")
    // The failed step rechecks once with its 2 s bound; the original timeout stays reported.
    expect(elapsed).toBeGreaterThanOrEqual(2_200)
    expect(elapsed).toBeLessThan(15_000)
    expect(stub.closeListeners()).toBe(before)
  })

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
      failingPage(error),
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
      url: () => "about:blank",
      title: async () => "",
      isClosed: () => true,
      on: () => undefined,
      once: () => undefined,
      off: () => undefined,
      listenerCount: () => 0,
      context: () => {
        throw new Error("no browser context")
      },
    } as unknown as Page
    const outcome = await runBrowserStep(page, config, ctx)
    expect(outcome).toMatchObject({
      passed: false,
      error: "Browser step: this step needs review and cannot run",
    })
  })
})
