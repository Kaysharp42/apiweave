import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, type Browser, type Page } from "playwright-core"
import { initDatabase, type InitializedDatabase } from "../../db"
import { EnvironmentRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { RunScheduler } from "../scheduler"
import { WorkflowExecutor, type ExecutorDeps, type RunArtifactInput, type WorkflowGraph, type WorkflowNode as RunnerNode } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { BrowserSession } from "../browser/session"
import { FootageRecorder } from "../browser/footage"
import { launchChannel } from "../browser/launch_channel"
import { PageTracker } from "../browser/page_tracker"
import { runBrowserStep, type BrowserStepContext } from "../browser/step"
import { replayToNode } from "../../services/browser_replay"
import { buildNodeEvidencePage } from "../../services/run_evidence"
import { sanitizeAgentReadValue } from "../../services/secret_utils"
import { pickElement, type PickOutcome } from "../browser/pick"
import { buildConsoleReport, buildHtmlReport, buildJUnitReport } from "../reporters"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "./browser_test_channel"
import { decodeFootage } from "@shared/browser/footage_file"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { Run } from "@shared/types/Run"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"

const SECRET_PASSWORD = "s3cret-pass-987"
const SECRET_KEY = `-----BEGIN FAKE KEY-----\n${Array.from({ length: 40 }, (_, i) => `m26sched${i}`.padEnd(64, "Q")).join("\n")}\n-----END FAKE KEY-----\n`
const SECRET_KEY_MARKER = "m26sched"

/**
 * One test holds a settle open to cancel the run between its step passing and
 * its evidence being taken, which timing a real page cannot do reliably.
 * Every other test's settle goes straight through.
 */
const settleHold = vi.hoisted(() => ({ wait: undefined as (() => Promise<void>) | undefined }))

vi.mock("../browser/settle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../browser/settle")>()
  return {
    ...actual,
    settle: async (page: Page, maxMs: number, intervalMs?: number) => {
      if (settleHold.wait !== undefined) await settleHold.wait()
      return actual.settle(page, maxMs, intervalMs)
    },
  }
})

/** The login form's button; a test renames it, as a frontend change would. */
let loginLabel = "Sign in"

const loginPage = (): string => `<!doctype html><title>Sign in</title><h1>Sign in</h1>
<form id="f">
  <label for="email">Email</label><input id="email" type="email">
  <label for="pw">Password</label><input id="pw" type="password">
  <button type="submit">${loginLabel}</button>
</form>
<script>
document.getElementById('f').addEventListener('submit', (event) => {
  event.preventDefault()
  location.href = '/dashboard?user=' + encodeURIComponent(document.getElementById('email').value)
})
</script>`

/** The heading appears late, so checks have to wait for it rather than read once. */
const dashboardPage = (greeting: string): string => `<!doctype html><title>Dashboard</title><h1 id="h"></h1>
<label for="q">Query</label><input id="q" value="abc">
<a href="/orders/42" data-id="42">Order 42</a>
<button id="del">Delete</button><p id="status">idle</p>
<button onclick="window.open('/slow')">Help</button>
<script>
const user = new URLSearchParams(location.search).get('user') || 'guest'
setTimeout(() => { document.getElementById('h').textContent = ${JSON.stringify(greeting)} + ' ' + user }, 300)
document.getElementById('del').onclick = () => {
  document.getElementById('status').textContent = confirm('Sure?') ? 'deleted' : 'kept'
}
</script>`

/**
 * A page that leaves its `load` event behind still moving: its heading
 * changes every 40ms for `ms` after load, then it goes to `/arrived`, which
 * changes the URL and title too. It keeps changing while that navigation is
 * in flight, until `/arrived` replaces it: a heading frozen for the request's
 * round trip would be a still page, which settle rightly calls settled. So
 * settle sees two snapshots differ for as long as the page churns, whatever
 * interval it checks at, and these tests depend on what settle promises
 * rather than on when it happens to look.
 */
const unsettledPage = (ms: number): string => `<!doctype html><title>Before</title><h1>Before</h1>
<script>addEventListener('load', () => {
  const start = Date.now()
  let leaving = false
  const tick = () => {
    const elapsed = Date.now() - start
    if (elapsed >= ${ms} && !leaving) { leaving = true; location.href = '/arrived' }
    document.querySelector('h1').textContent = (leaving ? 'Leaving ' : 'Loading ') + elapsed
    setTimeout(tick, 40)
  }
  tick()
})</script>`

const arrivedPage = (): string => `<!doctype html><title>Arrived</title><h1>Arrived</h1><p>The page settled here.</p>`

const localePage = (): string => `<!doctype html><title>Locale</title><h1 id="l"></h1><script>
document.getElementById('l').textContent = navigator.language + '|' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|' + new Date(Date.UTC(2026,11,20,23,30)).toLocaleDateString()
</script>`

/**
 * Widgets that misbehave the way real pages do: a select whose change handler
 * puts the old value back, a combobox popover that closes when focus leaves,
 * and a visually hidden radio.
 */
const widgetsPage = (): string => `<!doctype html><title>Widgets</title>
<label for="plan">Plan</label>
<select id="plan"><option value="free">Free</option><option value="pro">Pro</option></select>
<label for="locked">Locked</label>
<select id="locked"><option value="a">Alpha</option><option value="b">Beta</option></select>
<input id="combo" aria-label="Country" autocomplete="off">
<ul id="pop" hidden><li><button id="pick">Norway</button></li></ul>
<button>Save draft</button><button>Save</button>
<script>
document.getElementById('locked').addEventListener('change', (event) => { event.target.value = 'a' })
const combo = document.getElementById('combo'), pop = document.getElementById('pop')
combo.addEventListener('focus', () => { pop.hidden = false })
combo.addEventListener('blur', () => { setTimeout(() => { if (!pop.contains(document.activeElement)) pop.hidden = true }, 0) })
</script>`

/**
 * Selects that expose the read-back's assumptions: an option whose value holds
 * a non-breaking space, a label written with a double space, a change handler
 * that navigates, a multi-select and a single select asked for several values.
 */
const selectsPage = (): string => `<!doctype html><title>Selects</title>
<label for="country">Country</label>
<select id="country"><option>United&nbsp;States</option><option>Canada</option></select>
<label for="city">City</label>
<select id="city"><option value="ny">New  York</option><option value="la">Los Angeles</option></select>
<label for="go">Go</label>
<select id="go" onchange="location.href='/arrived'"><option value="stay">Stay</option><option value="leave">Leave</option></select>
<label for="tags">Tags</label>
<select id="tags" multiple><option>a</option><option>b</option><option>c</option></select>
<label for="single">Single</label>
<select id="single"><option value="1">One</option><option value="2">Two</option></select>
<label for="late">Late</label>
<select id="late"><option value="stay">Stay</option></select>
<script>
setTimeout(() => {
  const late = document.getElementById('late')
  const option = document.createElement('option')
  option.value = 'leave'
  option.textContent = 'Leave'
  late.append(option)
  late.addEventListener('change', () => { late.value = 'stay' })
}, 2000)
</script>`

let channel: BrowserChannel | undefined
let server: Server
let base: string
/** What the dashboard greets with; a test changes it to make a check fail and then pass. */
let greeting = "Welcome"
/** What the `/outer` page embeds in its iframe; a test points it at another server. */
let frameSrc = ""

// The server comes first so `afterAll` always has one to close. Finding a
// browser launches up to three, which is slow on a loaded CI runner.
beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0]
    if (path === "/api/profile") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ name: "Ada" }))
    } else if (path === "/login") {
      response.writeHead(200, { "content-type": "text/html" }).end(loginPage())
    } else if (path === "/dashboard") {
      response.writeHead(200, { "content-type": "text/html" }).end(dashboardPage(greeting))
    } else if (path === "/widgets") {
      response.writeHead(200, { "content-type": "text/html" }).end(widgetsPage())
    } else if (path === "/selects") {
      response.writeHead(200, { "content-type": "text/html" }).end(selectsPage())
    } else if (path === "/unsettled") {
      const ms = Number(new URLSearchParams((request.url ?? "").split("?")[1] ?? "").get("ms") ?? "300")
      response.writeHead(200, { "content-type": "text/html" }).end(unsettledPage(ms))
    } else if (path === "/vanishing") {
      response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><input aria-label="Code" oninput="this.remove()"><p>Thanks</p>`)
    } else if (path === "/moving") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><title>Moving</title><body><script>let n = 0; setInterval(() => { document.body.style.background = "hsl(" + ((n += 37) % 360) + " 80% 50%)" }, 16)</script>`)
    } else if (path === "/arrived") {
      response.writeHead(200, { "content-type": "text/html" }).end(arrivedPage())
    } else if (path === "/locale") {
      response.writeHead(200, { "content-type": "text/html" }).end(localePage())
    } else if (path === "/slow") {
      // Slower than any click: Playwright reports a new tab only once its first response arrives.
      setTimeout(() => response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Help</title>"), 1_500)
    } else if (path === "/outer") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><title>Outer</title><h1>Outer</h1><iframe src="${frameSrc}" width="400" height="200"></iframe>`)
    } else {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const step = (nodeId: string, config: Record<string, unknown>): WorkflowNode =>
  ({ nodeId, type: "browser", position: { x: 0, y: 0 }, config }) as WorkflowNode
const node = (nodeId: string, type: string, config?: Record<string, unknown>): WorkflowNode =>
  ({ nodeId, type, position: { x: 0, y: 0 }, ...(config ? { config } : {}) }) as WorkflowNode
const edge = (source: string, target: string): WorkflowEdge => ({ edgeId: `${source}-${target}`, source, target })
const role = (role: string, name?: string): Record<string, unknown> => ({ kind: "role", role, ...(name ? { name } : {}) })

function chain(...steps: WorkflowNode[]): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const nodes = [node("start", "start"), ...steps, node("end", "end")]
  return { nodes, edges: nodes.slice(1).map((next, index) => edge(nodes[index]!.nodeId, next.nodeId)) }
}

const loginSteps = (password: string): WorkflowNode[] => [
  step("open", { action: "navigate", url: `${base}/login` }),
  step("email", { action: "fill", locator: role("textbox", "Email"), value: "{{variables.email}}" }),
  step("password", { action: "fill", locator: { kind: "label", value: "Password" }, value: password }),
]

function executorDeps(extra: Partial<ExecutorDeps> = {}): ExecutorDeps {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  return { clock, rng, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), browser: { channel: channel!, headless: true }, ...extra }
}

/** Force the scheduler's Chromium launch to the full browser, whose error page quotes the address. */
async function withFullChromium<T>(work: () => Promise<T>): Promise<T> {
  if (channel === "firefox") return work()
  const target = chromium as unknown as Record<string, unknown>
  const hadOwn = Object.prototype.hasOwnProperty.call(chromium, "launch")
  const ownDescriptor = Object.getOwnPropertyDescriptor(chromium, "launch")
  const original = chromium.launch.bind(chromium) as unknown as (options?: Record<string, unknown>) => Promise<Browser>
  const patched = async function (this: unknown, options?: Record<string, unknown>): Promise<Browser> {
    return original({ ...(options ?? {}), channel: channel! })
  }
  Object.defineProperty(chromium, "launch", { value: patched, writable: true, configurable: true, enumerable: false })
  try {
    return await work()
  } finally {
    if (hadOwn && ownDescriptor !== undefined) Object.defineProperty(chromium, "launch", ownDescriptor)
    else delete target["launch"]
  }
}

/** Serve fixed routes for one test, then close the server. */
async function withLocalServer<T>(
  routes: Readonly<Record<string, { readonly status?: number; readonly type: string; readonly body: string }>>,
  work: (base: string) => Promise<T>,
): Promise<T> {
  const local = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    const route = routes[path]
    // An unknown route drops the connection, so every engine shows its error page. An
    // empty 404 is an ordinary blank page in Firefox.
    if (route === undefined) request.socket.destroy()
    else response.writeHead(route.status ?? 200, { "content-type": route.type }).end(route.body)
  })
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve))
  try {
    return await work(`http://127.0.0.1:${(local.address() as AddressInfo).port}`)
  } finally {
    local.closeAllConnections()
    await new Promise<void>((resolve) => local.close(() => resolve()))
  }
}

function storedNode(stored: Run, nodeId: string): Run["results"][number] {
  const found = stored.results.find((candidate) => candidate.nodeId === nodeId)
  if (found === undefined) throw new Error(`missing stored result for ${nodeId}`)
  return found
}

function storedBrowser(stored: Run, nodeId: string): NonNullable<Run["results"][number]["browser"]> {
  const browser = storedNode(stored, nodeId).browser
  if (browser === undefined) throw new Error(`missing stored browser for ${nodeId}`)
  return browser
}

function expectErrorPageLanding(stored: Run): void {
  const landing = storedNode(stored, "land")
  expect(landing.status, landing.error).toBe("passed")
  const browser = storedBrowser(stored, "land")
  expect(browser).toMatchObject({
    url: channel === "firefox" ? "about:neterror" : "chrome-error://chromewebdata/",
    ariaSnapshot: "- text: The browser could not open this page.",
  })
  expect(browser.title).toBeUndefined()
  expect(browser.screenshotArtifactId).toBeDefined()
}

function expectErrorPageReadsFailed(stored: Run): void {
  expect(storedNode(stored, "expectText").status).toBe("failed")
  expect(storedNode(stored, "expectText").error).toBe("Browser step: locator('body') was not found within 0.5s")
  expect(storedNode(stored, "extractText").error).toContain("extract on locator('body') timed out after 0.5s")
  expect(storedNode(stored, "expectHidden").error).toBe(
    "Browser step: locator('#nope') could not be checked within 0.3s: the browser could not open the page or frame it belongs to",
  )
  expect(storedNode(stored, "missingClick").error).toBe(
    "Browser step: click on locator('#nope') timed out after 0.3s: it was not found (if an earlier step saw it, it may have closed or moved since)",
  )
  expect(storedNode(stored, "ambiguous").error).toBe(
    "Browser step: click on locator('strong') timed out after 0.3s: it was not found (if an earlier step saw it, it may have closed or moved since)",
  )
  const hiddenBrowser = storedBrowser(stored, "expectHidden")
  expect(hiddenBrowser.ariaSnapshot).toBe("- text: The browser could not open this page.")
  expect(hiddenBrowser.screenshotArtifactId).toBeDefined()
  const textBrowser = storedBrowser(stored, "expectText")
  expect(textBrowser.detail).toBeUndefined()
  expect(textBrowser.actual).toBeUndefined()
  expect(textBrowser.expected).toBe("No webpage was found")
}

function expectErrorPageNoMarkers(stored: Run, events: readonly string[], workflow: ReturnType<WorkflowRepository["getById"]>, markerList: readonly string[]): void {
  expect(stored.variables).not.toHaveProperty("leaked")
  const nodeIds = ["open", "land", "expectText", "extractText", "expectHidden", "missingClick", "ambiguous"]
  const agentRead = sanitizeAgentReadValue(buildNodeEvidencePage(stored, { nodeIds }, () => true) as never)
  const input = { kind: "run", run: stored, workflow } as never
  const reports = [buildJUnitReport(input), buildHtmlReport(input), buildConsoleReport(input, false)]
  for (const text of [JSON.stringify(stored), JSON.stringify(events), JSON.stringify(agentRead), ...reports]) {
    for (const marker of markerList) expect(text).not.toContain(marker)
  }
}

describe("browser steps in a real browser", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  let db: InitializedDatabase
  let workflows: WorkflowRepository
  let runs: RunRepository
  let environments: EnvironmentRepository
  let scheduler: RunScheduler
  let workspaceId: string
  let artifacts: RunArtifactInput[]
  let events: string[]
  /** Whether runs keep moving pictures; the tests that count artifacts want screenshots only. */
  let keepFootage: boolean
  /** Why each recorded step has no footage, by node. */
  let skipped: Map<string, string>

  beforeEach((context) => {
    if (channel === undefined) context.skip()
    greeting = "Welcome"
    loginLabel = "Sign in"
    frameSrc = ""
    db = initDatabase({ databasePath: ":memory:" })
    workflows = new WorkflowRepository(db.kvStore)
    runs = new RunRepository(db.kvStore)
    environments = new EnvironmentRepository(db.kvStore)
    workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
    artifacts = []
    events = []
    keepFootage = false
    skipped = new Map()
    const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
    const rng = new SeededRandomProvider("0xDEADBEEF")
    scheduler = new RunScheduler({
      runs, workflows, environments, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng,
      emitProgress: (_runId, event) => {
        events.push(JSON.stringify(event))
      },
      resolveSecret: async (name) =>
        name === "TEST_PASSWORD"
          ? { plaintext: SECRET_PASSWORD, scopeType: "workspace" }
          : name === "TEST_KEY"
            ? { plaintext: SECRET_KEY, scopeType: "workspace" }
            : { plaintext: null, scopeType: null },
      browser: () => ({ channel: channel!, headless: true }),
      saveArtifact: (artifact) => {
        artifacts.push(artifact)
        return `artifact-${artifacts.length}`
      },
      keepFootage: () => keepFootage,
      onFootageSkipped: (_runId, nodeId, reason) => void skipped.set(nodeId, reason),
    })
  })

  afterEach(async () => {
    if (channel === undefined) return
    await scheduler.shutdown(500)
    db.close()
  })

  function create(steps: WorkflowNode[], variables: Record<string, unknown> = { email: "ada@example.com" }): string {
    return workflows.create({ workspaceId, name: "web", ...chain(...steps), variables }).workflowId
  }

  async function run(workflowId: string, resume?: { nodeId: string }): Promise<Run> {
    const runId = scheduler.enqueue({ workspaceId, workflowId, ...(resume ? { resume } : {}) })
    await scheduler.whenFinished(runId)
    return runs.getById(runId)!
  }

  const result = (stored: Run, nodeId: string) => stored.results.find((candidate) => candidate.nodeId === nodeId)

  it("gives owned, inspect and replay sessions the workflow's language and time zone", async () => {
    const localized = { locale: "fr-FR", timezoneId: "Europe/Paris" }
    const workflowId = workflows.create({
      workspaceId,
      name: "localized",
      ...chain(
        step("open", { action: "navigate", url: `${base}/locale` }),
        step("check", { action: "expect-text", locator: role("heading"), text: "fr-FR|Europe/Paris|21/12/2026", match: "contains" }),
      ),
      browser: localized,
    }).workflowId

    const owned = await run(workflowId)
    expect(owned.status, JSON.stringify(owned.results.map((result) => [result.nodeId, result.error]))).toBe("completed")

    let snapshot: string | undefined
    const inspectId = scheduler.enqueue({
      workspaceId,
      workflowId,
      inspect: { beforeNodeId: "check", screenshot: false, done: (page) => { snapshot = page?.ariaSnapshot } },
    })
    await scheduler.whenFinished(inspectId)
    expect(snapshot).toContain("fr-FR|Europe/Paris|21/12/2026")

    const outcome = await replayToNode(
      scheduler,
      { channel: channel!, headless: true },
      { workspaceId, workflowId, environmentId: null, stop: { beforeNodeId: "check" } },
      new AbortController().signal,
    )
    expect(outcome.kind).toBe("page")
    if (outcome.kind !== "page") return
    try {
      expect(outcome.browser).toEqual(localized)
      expect(await outcome.page.evaluate(() => [navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone])).toEqual([
        "fr-FR",
        "Europe/Paris",
      ])
    } finally {
      await outcome.close()
    }
  })

  it("replays up to a step in a browser the caller keeps, and leaves its page open", async () => {
    const workflowId = create([
      ...loginSteps("{{secrets.TEST_PASSWORD}}"),
      step("submit", { action: "click", locator: role("button", "Sign in") }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome", match: "contains" }),
    ])
    const request = { workspaceId, workflowId, environmentId: null, stop: { beforeNodeId: "submit" } }
    const outcome = await replayToNode(scheduler, { channel: channel!, headless: true }, request, new AbortController().signal)
    expect(outcome.kind).toBe("page")
    if (outcome.kind !== "page") return
    try {
      // Stopped before the click: still on the filled-in login form.
      expect(outcome.page.url()).toBe(`${base}/login`)
      await expect(outcome.page.getByLabel("Email").inputValue()).resolves.toBe("ada@example.com")
    } finally {
      await outcome.close()
    }
    expect(outcome.page.isClosed()).toBe(true)
  })

  it("replays through a step, running it and nothing after it, and leaves the page it led to", async () => {
    const workflowId = create([
      ...loginSteps("{{secrets.TEST_PASSWORD}}"),
      step("submit", { action: "click", locator: role("button", "Sign in") }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Nobody", match: "contains", timeoutMs: 500 }),
    ])
    const request = { workspaceId, workflowId, environmentId: null, stop: { afterNodeId: "submit" } }
    const outcome = await replayToNode(scheduler, { channel: channel!, headless: true }, request, new AbortController().signal)
    // "greets" would fail: the replay passing shows it never ran.
    expect(outcome.kind).toBe("page")
    if (outcome.kind !== "page") return
    try {
      // The click ran: its navigation lands on the dashboard (throws if it never does).
      await outcome.page.waitForURL(/\/dashboard\?/, { timeout: 5_000 })
    } finally {
      await outcome.close()
    }
  })

  it("closes the replay's browser and says the run failed when a step before fails", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/login` }),
      step("missing", { action: "click", locator: role("button", "Nope"), timeoutMs: 500 }),
      step("submit", { action: "click", locator: role("button", "Sign in") }),
    ])
    const request = { workspaceId, workflowId, environmentId: null, stop: { beforeNodeId: "submit" } }
    const outcome = await replayToNode(scheduler, { channel: channel!, headless: true }, request, new AbortController().signal)
    expect(outcome).toMatchObject({ kind: "failed", status: "failed" })
  })

  it("fixes a step broken by a renamed button with one re-pick, and changes no other step", async () => {
    const workflowId = create([
      ...loginSteps("{{secrets.TEST_PASSWORD}}"),
      step("submit", { action: "click", locator: role("button", "Sign in"), timeoutMs: 1_000 }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome", match: "contains" }),
    ])
    loginLabel = "Log in"
    const broken = await run(workflowId)
    expect(broken.failedNodes).toEqual(["submit"])

    const request = { workspaceId, workflowId, environmentId: null, stop: { beforeNodeId: "submit" } }
    const outcome = await replayToNode(scheduler, { channel: channel!, headless: true }, request, new AbortController().signal)
    if (outcome.kind !== "page") throw new Error(`replay: ${JSON.stringify(outcome)}`)
    let picked: PickOutcome
    try {
      const picking = pickElement(outcome.page, { env: {}, secrets: { TEST_PASSWORD: SECRET_PASSWORD } })
      // A click before pick mode is armed is an ordinary click, and nothing is ever picked.
      await outcome.page.locator('body[data-pw-cursor="pointer"]').waitFor({ state: "attached" })
      const box = await outcome.page.getByRole("button", { name: "Log in" }).boundingBox()
      if (box === null) throw new Error("no Log in button")
      await outcome.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      picked = await picking
    } finally {
      await outcome.close()
    }
    expect(picked).toEqual({
      kind: "locator",
      locator: { kind: "role", role: "button", name: "Log in", exact: true },
    })
    if (picked.kind !== "locator") return

    // What the canvas does with it: the new locator on that step, nothing else.
    const before = workflows.getById(workflowId)!.nodes
    const nodes = before.map((candidate) =>
      candidate.nodeId === "submit" ? { ...candidate, config: { ...candidate.config, locator: picked.locator } } : candidate,
    ) as WorkflowNode[]
    workflows.update(workflowId, { nodes })
    const fixed = await run(workflowId)
    expect(fixed.status, JSON.stringify(fixed.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    const after = workflows.getById(workflowId)!.nodes
    expect(after.filter((candidate) => candidate.nodeId !== "submit")).toEqual(before.filter((candidate) => candidate.nodeId !== "submit"))
  })

  it("reports no page when no browser step runs before the node", async () => {
    const workflowId = create([step("open", { action: "navigate", url: `${base}/login` })])
    const request = { workspaceId, workflowId, environmentId: null, stop: { beforeNodeId: "open" } }
    const outcome = await replayToNode(scheduler, { channel: channel!, headless: true }, request, new AbortController().signal)
    expect(outcome).toEqual({ kind: "no-page" })
  })

  it("runs HTTP and browser steps in one run, sharing variables", async () => {
    const workflowId = create([
      node("profile", "http-request", { method: "GET", url: `${base}/api/profile`, extractors: { name: "body.name" } }),
      ...loginSteps("{{secrets.TEST_PASSWORD}}"),
      step("submit", { action: "click", locator: role("button", "Sign in") }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome ada@example.com", match: "equals" }),
      step("on-dashboard", { action: "expect-url", url: "/dashboard" }),
      step("query", { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "abc" }),
      step("order", { action: "extract", locator: role("link", "Order {{variables.orderId}}"), from: "attribute", attribute: "data-id", variable: "order" }),
      step("title", { action: "extract", from: "title", variable: "pageTitle" }),
    ], { email: "ada@example.com", orderId: "42" })

    const stored = await run(workflowId)

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    expect(stored.variables).toMatchObject({ name: "Ada", order: "42", pageTitle: "Dashboard" })
    expect(result(stored, "greets")?.browser).toMatchObject({
      action: "expect-text",
      expected: "Welcome ada@example.com",
      actual: "Welcome ada@example.com",
      // The URL is kept as visited, query included: it says which page this
      // was and what it was asked for.
      url: `${base}/dashboard?user=ada%40example.com`,
      title: "Dashboard",
      // A passed step keeps its evidence too: the fifth browser step's screenshot.
      screenshotArtifactId: "artifact-5",
    })
    expect(result(stored, "greets")?.browser?.ariaSnapshot).toContain('heading "Welcome')
    expect(JSON.stringify(stored)).not.toContain(SECRET_PASSWORD)
    expect(artifacts).toHaveLength(9)
    expect(artifacts[4]).toMatchObject({ runId: stored.runId, nodeId: "greets", kind: "screenshot", mime: "image/jpeg" })
    expect([...artifacts[4]!.body.subarray(0, 2)]).toEqual([0xff, 0xd8])
  })

  it.each([
    ["a secret", "{{secrets.TEST_PASSWORD}}", SECRET_PASSWORD],
    ["a literal", "literal-pass-123", "literal-pass-123"],
  ])("a failed check keeps a value-free error, the compared text and masked evidence (password from %s)", async (_label, password, typed) => {
    const workflowId = create([
      ...loginSteps(password),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome", match: "equals", timeoutMs: 600 }),
    ])

    const stored = await run(workflowId)

    expect(stored.status).toBe("failed")
    const failed = result(stored, "greets")!
    expect(failed.error).toBe("Browser step: the text of getByRole('heading') did not equal the expected text within 0.6s")
    expect(failed.browser).toMatchObject({ expected: "Welcome", actual: "Sign in", screenshotArtifactId: "artifact-4" })
    expect(failed.browser?.ariaSnapshot).toContain('textbox "Password": <SECRET>')
    expect(failed.browser?.ariaSnapshot).toContain("ada@example.com")
    // A fill records what it typed; a password never.
    expect(result(stored, "email")?.browser?.actual).toBe("ada@example.com")
    expect(result(stored, "password")?.browser?.actual).toBe("<SECRET>")
    expect(JSON.stringify(stored)).not.toContain(typed)
    // Every browser step kept its evidence; the failed check is the fourth.
    expect(artifacts).toHaveLength(4)
    expect(artifacts[3]).toMatchObject({ runId: stored.runId, nodeId: "greets", kind: "screenshot", mime: "image/jpeg" })
    expect([...artifacts[3]!.body.subarray(0, 2)]).toEqual([0xff, 0xd8])
  })

  it("keeps the screenshot when a secret was typed into an ordinary text field", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/login` }),
      step("email", { action: "fill", locator: role("textbox", "Email"), value: "{{secrets.TEST_PASSWORD}}" }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome", match: "equals", timeoutMs: 600 }),
    ])

    const stored = await run(workflowId)

    expect(stored.status).toBe("failed")
    const failed = result(stored, "greets")!
    expect(failed.browser).toMatchObject({ expected: "Welcome", actual: "Sign in", screenshotArtifactId: "artifact-3" })
    expect(failed.browser?.evidenceNote).toBeUndefined()
    expect(failed.browser?.ariaSnapshot).toContain('textbox "Email": <SECRET>')
    expect(result(stored, "email")?.browser?.actual).toBe("<SECRET>")
    expect(JSON.stringify(stored)).not.toContain(SECRET_PASSWORD)
    expect(artifacts).toHaveLength(3)
    expect(artifacts[2]).toMatchObject({ nodeId: "greets", kind: "screenshot", mime: "image/jpeg" })
    expect([...artifacts[2]!.body.subarray(0, 2)]).toEqual([0xff, 0xd8])
  })

  it("keeps moving pictures of a step and where it clicked, but none of one that typed a secret or had it on the page", async () => {
    keepFootage = true
    const stored = await run(
      create([
        step("open", { action: "navigate", url: `${base}/dashboard?user=Ada` }),
        step("query", { action: "fill", locator: role("textbox", "Query"), value: "shoes" }),
        step("delete", { action: "click", locator: role("button", "Delete"), dialog: "accept" }),
        step("again", { action: "fill", locator: role("textbox", "Query"), value: "boots" }),
        step("secret", { action: "fill", locator: role("textbox", "Query"), value: "{{secrets.TEST_PASSWORD}}" }),
        step("shown", { action: "click", locator: role("button", "Delete"), dialog: "accept" }),
        step("leave", { action: "navigate", url: `${base}/arrived` }),
        step("still", { action: "press", key: "Shift" }),
      ]),
    )

    expect(stored.results.map(({ nodeId, status }) => [nodeId, status])).not.toContainEqual([expect.anything(), "failed"])
    expect(["secret", "shown", "leave"].map((nodeId) => skipped.get(nodeId))).toEqual(Array(3).fill("secret_on_page"))
    // Firefox sends a still page again, so there it keeps the two pictures.
    expect(skipped.get("still")).toBe(channel === "firefox" ? undefined : "nothing_moved")
    const footageOf = (nodeId: string) => artifacts.find((artifact) => artifact.kind === "footage" && artifact.nodeId === nodeId)
    expect(["secret", "shown", "leave"].map(footageOf)).toEqual([undefined, undefined, undefined])
    expect(storedBrowser(stored, "secret")).toMatchObject({ screenshotArtifactId: expect.any(String) })

    const clicked = footageOf("delete")!
    expect(storedBrowser(stored, "delete").footageArtifactId).toBe(`artifact-${artifacts.indexOf(clicked) + 1}`)
    const { durationMs, frames, points } = decodeFootage(clicked.body)
    expect(frames.length).toBeGreaterThan(1)
    for (const { atMs, jpeg } of frames) {
      expect(atMs).toBeLessThanOrEqual(durationMs)
      expect([...jpeg.subarray(0, 2)]).toEqual([0xff, 0xd8])
    }
    // The button sits near the top left of the page.
    expect(points).toHaveLength(1)
    expect(points[0]!.x).toBeLessThan(0.5)
    expect(points[0]!.y).toBeLessThan(0.5)
    // The element it clicked holds the place it clicked, and the next step's pointer starts from there.
    const { box } = points[0]!
    expect(box!.x).toBeLessThan(points[0]!.x)
    expect(box!.x + box!.width).toBeGreaterThan(points[0]!.x)
    expect(decodeFootage(footageOf("again")!.body).start).toEqual({ x: points[0]!.x, y: points[0]!.y })
  })

  it("keeps no footage of a step that typed a secret into a field the page then removed", async () => {
    keepFootage = true
    const stored = await run(
      create([
        step("open", { action: "navigate", url: `${base}/vanishing` }),
        step("code", { action: "fill", locator: role("textbox", "Code"), value: "{{secrets.TEST_PASSWORD}}" }),
      ]),
    )

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    expect(skipped.get("code")).toBe("secret_on_page")
  })

  it("ends the footage of a page that never stops moving with the step's screenshot", async () => {
    keepFootage = true
    const stored = await run(create([step("open", { action: "navigate", url: `${base}/moving` }), step("key", { action: "press", key: "Shift" })]))

    const { footageArtifactId, screenshotArtifactId } = storedBrowser(stored, "key")
    const artifact = (id: string): Buffer => artifacts[Number(id.slice("artifact-".length)) - 1]!.body
    const { durationMs, frames } = decodeFootage(artifact(footageArtifactId!))
    expect(frames.at(-1)!.atMs).toBe(durationMs)
    expect(Buffer.from(frames.at(-1)!.jpeg)).toEqual(artifact(screenshotArtifactId!))
  })

  it("passes a step whose moving pictures cannot be taken or stored", async () => {
    keepFootage = true
    const steps = [step("open", { action: "navigate", url: `${base}/login` }), step("in", { action: "click", locator: role("button", "Sign in") })]
    const push = vi.spyOn(artifacts, "push").mockImplementation((artifact) => {
      if (artifact?.kind === "footage") throw new Error("disk full")
      return 1
    })
    const unstored = await run(create(steps))
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ kind: "footage" }))
    expect(unstored.status).toBe("completed")
    expect(storedBrowser(unstored, "in").footageArtifactId).toBeUndefined()

    push.mockRestore()
    const start = vi.spyOn(FootageRecorder, "start").mockRejectedValue(new Error("no screencast"))
    const untaken = await run(create(steps))
    expect(start).toHaveBeenCalled()
    start.mockRestore()
    expect(untaken.status).toBe("completed")
    expect(artifacts.map((artifact) => artifact.kind)).toEqual(["screenshot", "screenshot"])

    // The browser's error page cannot be checked, which is not the same as showing a secret.
    await run(create([step("down", { action: "navigate", url: "http://127.0.0.1:1/" })]))
    expect(skipped.has("down")).toBe(false)
  })

  it("keeps a multi-line secret and a failed fill's value out of the stored run, agent read and reports", async () => {
    const env = environments.create({
      workspaceId,
      name: "M26 key env",
      variables: { M26_KEY: SECRET_KEY },
    })
    const form = `<!doctype html><title>Secret key</title><textarea id=k></textarea><input id=d disabled>`
    const stored = await withLocalServer({ "/key-form": { type: "text/html", body: form } }, async (localBase) => {
      const workflowId = create([
        step("open", { action: "navigate", url: `${localBase}/key-form` }),
        step("key", { action: "fill", locator: { kind: "css", value: "#k" }, value: "{{secrets.TEST_KEY}}" }),
        step("secretFail", {
          action: "fill",
          locator: { kind: "css", value: "#d" },
          value: "{{secrets.TEST_KEY}}",
          timeoutMs: 400,
          continueOnFail: true,
        }),
        step("paddedFail", {
          action: "fill",
          locator: { kind: "css", value: "#d" },
          value: `${"w".repeat(1830)}{{env.M26_KEY}}`,
          timeoutMs: 400,
        }),
      ])
      const runId = scheduler.enqueue({ workspaceId, workflowId, selectedEnvironmentId: env.environmentId })
      expect(await scheduler.whenFinished(runId)).toBe("failed")
      return runs.getById(runId)!
    })

    expect(stored.status).toBe("failed")
    expect(result(stored, "key")?.browser?.ariaSnapshot).toContain("<SECRET>")
    expect(result(stored, "secretFail")?.browser?.detail).toContain('fill("<SECRET>")')
    expect(result(stored, "paddedFail")?.browser?.detail).toContain("<SECRET>")
    expect(JSON.stringify(stored)).not.toContain(SECRET_KEY_MARKER)
    const workflow = workflows.getById(stored.workflowId)!
    const agentRead = sanitizeAgentReadValue(
      buildNodeEvidencePage(stored, { nodeIds: ["open", "key", "secretFail", "paddedFail"] }, () => true) as never,
    )
    expect(JSON.stringify(agentRead)).not.toContain(SECRET_KEY_MARKER)
    const input = { kind: "run", run: stored, workflow } as never
    for (const report of [buildJUnitReport(input), buildHtmlReport(input), buildConsoleReport(input, false)]) {
      expect(report).not.toContain(SECRET_KEY_MARKER)
    }
  })

  it("keeps a passed step's evidence from the page it settled on, not the page its action finished on", async () => {
    // The page churns for 200ms after load, then leaves: the navigate is done
    // well before that, and a passed step's 1s settle outlasts it.
    const workflowId = create([step("open", { action: "navigate", url: `${base}/unsettled?ms=200` })])

    const stored = await run(workflowId)

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    expect(result(stored, "open")?.browser).toMatchObject({ url: `${base}/arrived`, title: "Arrived" })
    expect(result(stored, "open")?.browser?.ariaSnapshot).toContain('heading "Arrived"')
  })

  it("keeps a step's evidence URL as visited: filters and the fragment stay legible", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/dashboard?status=open&q=red%20shoes&code=abc123#/list` }),
    ])

    const stored = await run(workflowId)

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    // Nothing in the query is judged by its name: run history keeps what the page's address said.
    expect(result(stored, "open")?.browser?.url).toBe(`${base}/dashboard?status=open&q=red%20shoes&code=abc123#/list`)
  })

  it("keeps an expect-url step's compared addresses and an extracted url as visited", async () => {
    const address = `${base}/dashboard?access_token=abc&page=2`
    const workflowId = create([
      step("open", { action: "navigate", url: address }),
      step("on-dashboard", { action: "expect-url", url: address, match: "equals" }),
      step("where", { action: "extract", from: "url", variable: "where" }),
    ])

    const stored = await run(workflowId)

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    // A secret-named parameter is not the run's own secret: history stores it.
    // Agent reads withhold it (see the focused-reads MCP test).
    expect(result(stored, "on-dashboard")?.browser).toMatchObject({ expected: address, actual: address })
    expect(result(stored, "where")?.browser?.actual).toBe(address)
  })

  it("takes no evidence of a step that passed when the run is cancelled while its page settles", async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered: () => void = () => undefined
    const settling = new Promise<void>((resolve) => {
      entered = resolve
    })
    settleHold.wait = async () => {
      entered()
      await held
    }
    try {
      const workflowId = create([step("open", { action: "navigate", url: `${base}/login` })])
      const runId = scheduler.enqueue({ workspaceId, workflowId })
      await settling
      // The step has passed and its settle holds; the cancel closes the page
      // underneath it, so capturing afterwards would evidence a dead page.
      expect(scheduler.cancel(runId)).toBe(true)
      release()
      expect(await scheduler.whenFinished(runId)).toBe("cancelled")

      const opened = result(runs.getById(runId)!, "open")
      expect(opened?.status).toBe("passed")
      expect(opened?.browser?.ariaSnapshot).toBeUndefined()
      expect(opened?.browser?.evidenceNote).toBeUndefined()
      expect(artifacts).toEqual([])
    } finally {
      settleHold.wait = undefined
    }
  })

  it("a failed navigation leaves no credential in the stored run, its events or an agent's read", async () => {
    const envUser = "m25-fake-env-user-4Xa"
    const envPass = "m25-fake-env-pass-9Yb"
    const envQuery = "m25-fake-env-query-2Zc"
    const earlier = "m25-fake-earlier-7Wd"
    const literal = "m25-fake-literal-5Ve"
    const probe = createServer()
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const env = environments.create({
      workspaceId,
      name: "M25 env",
      variables: { M25_USER: envUser, M25_PASS: envPass, M25_QUERY: envQuery },
    })
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/login` }),
      step("earlier", { action: "fill", locator: { kind: "css", value: "#email" }, value: earlier }),
      step("navigate", {
        action: "navigate",
        url: `http://{{env.M25_USER}}:{{env.M25_PASS}}@127.0.0.1:${port}/{{earlier.browser.actual}}?token={{env.M25_QUERY}}#${literal}`,
        timeoutMs: 5_000,
      }),
    ])
    const runId = scheduler.enqueue({ workspaceId, workflowId, selectedEnvironmentId: env.environmentId })
    expect(await scheduler.whenFinished(runId)).toBe("failed")

    const stored = runs.getById(runId)!
    const failed = result(stored, "navigate")!
    const allMarkers = [envUser, envPass, earlier, envQuery, literal]
    expect(failed.status).toBe("failed")
    const failedJson = JSON.stringify({ error: failed.error, browser: failed.browser })
    for (const marker of allMarkers) expect(failedJson).not.toContain(marker)
    expect(failed.error).toBe(
      `Browser step: the page could not be loaded: ${channel === "firefox" ? "NS_ERROR_CONNECTION_REFUSED" : "net::ERR_CONNECTION_REFUSED"}`,
    )
    expect(failed.browser?.detail).toBeUndefined()
    expect(failed.browser?.title).toBeUndefined()
    const storedJson = JSON.stringify(stored)
    for (const marker of [envUser, envPass, envQuery, literal]) expect(storedJson).not.toContain(marker)
    const eventsJson = JSON.stringify(events)
    for (const marker of allMarkers) expect(eventsJson).not.toContain(marker)
    const agentRead = sanitizeAgentReadValue(buildNodeEvidencePage(stored, { nodeIds: ["navigate"] }, () => true))
    const agentJson = JSON.stringify(agentRead)
    for (const marker of allMarkers) expect(agentJson).not.toContain(marker)
  })

  it("keeps the sentence and no address of an error page in the run, events, agent read and reports", async () => {
    const markers = {
      user: "m25-fake-errorpage-user-4Qa",
      pass: "m25-fake-errorpage-pass-7Rb",
      path: "m25-fake-errorpage-path-2Sc",
      query: "m25-fake-errorpage-query-9Td",
      frag: "m25-fake-errorpage-frag-5Ue",
    }
    const markerList = Object.values(markers)
    const errorLink = `<!doctype html><title>Error link</title><a id="go" href="#" onclick="event.preventDefault(); location.href='/${markers.path}/missing?token=${markers.query}#${markers.frag}'">Go</a>`
    const stored = await withLocalServer({ "/error-link": { type: "text/html", body: errorLink } }, async (localBase) => {
      const workflowId = create([
        step("open", { action: "navigate", url: `http://${markers.user}:${markers.pass}@${new URL(localBase).host}/error-link` }),
        step("land", { action: "click", locator: { kind: "css", value: "#go" } }),
        step("expectText", {
          action: "expect-text",
          locator: { kind: "css", value: "body" },
          text: "No webpage was found",
          match: "contains",
          timeoutMs: 500,
          continueOnFail: true,
        }),
        step("extractText", {
          action: "extract",
          from: "text",
          locator: { kind: "css", value: "body" },
          variable: "leaked",
          timeoutMs: 500,
          continueOnFail: true,
        }),
        step("expectHidden", {
          action: "expect-visible",
          locator: { kind: "css", value: "#nope" },
          visible: false,
          timeoutMs: 300,
          continueOnFail: true,
        }),
        step("missingClick", {
          action: "click",
          locator: { kind: "css", value: "#nope" },
          timeoutMs: 300,
          continueOnFail: true,
        }),
        step("ambiguous", {
          action: "click",
          locator: { kind: "css", value: "strong" },
          timeoutMs: 300,
          continueOnFail: true,
        }),
      ])
      return await withFullChromium(async () => run(workflowId))
    })

    expect(stored.status).toBe("failed")
    expectErrorPageLanding(stored)
    expectErrorPageReadsFailed(stored)
    expectErrorPageNoMarkers(stored, events, workflows.getById(stored.workflowId)!, markerList)
  })

  it("cancels a Chromium run that is navigating without evidence or a leftover browser", async () => {
    let release: () => void = () => undefined
    const arrived = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = createServer(() => {
      release()
    })
    await new Promise<void>((resolve) => held.listen(0, "127.0.0.1", resolve))
    const host = `127.0.0.1:${(held.address() as AddressInfo).port}`
    try {
      const workflowId = create([
        step("open", { action: "navigate", url: `http://${host}/held`, timeoutMs: 10_000 }),
      ])
      const runId = scheduler.enqueue({ workspaceId, workflowId })
      const finished = scheduler.whenFinished(runId)
      await Promise.race([
        arrived,
        finished.then((status) => {
          throw new Error(`run finished before the navigation started: ${status}`)
        }),
      ])
      // A small delay after the request reaches the server makes the cancel
      // land while Chromium is closing a pending navigation.
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(scheduler.cancel(runId)).toBe(true)
      expect(await finished).toBe("cancelled")

      const opened = result(runs.getById(runId)!, "open")
      expect(opened?.status).toBe("skipped")
      expect(opened?.error).toMatch(/^Browser step:/)
      expect(opened?.browser?.ariaSnapshot).toBeUndefined()
      expect(opened?.browser?.evidenceNote).toBeUndefined()
      expect(artifacts).toEqual([])
    } finally {
      held.closeAllConnections()
      await new Promise<void>((resolve) => held.close(() => resolve()))
    }
  })

  it("gives a failed step's evidence the fuller settle, where a page that changed late is the diagnosis", async () => {
    // The page churns for 3s after load. The navigate's 1s settle gives up
    // while it still churns, the check fails 300ms later, and only the failed
    // step's 3s settle lasts long enough to show what the page became.
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/unsettled?ms=3000` }),
      step("missing", { action: "expect-text", locator: role("heading"), text: "Never", match: "equals", timeoutMs: 300 }),
    ])

    const stored = await run(workflowId)

    expect(stored.status).toBe("failed")
    const failed = result(stored, "missing")!
    expect(failed.error).toBe("Browser step: the text of getByRole('heading') did not equal the expected text within 0.3s")
    // The evidence shows what the page became. What the check compared while
    // it polled is not asserted: on a loaded machine the steps before it can
    // outlast the churn, and the check then reads the arrived page itself.
    expect(failed.browser).toMatchObject({ url: `${base}/arrived`, title: "Arrived" })
    expect(failed.browser?.ariaSnapshot).toContain('heading "Arrived"')
    // FB-043: the passed navigate's own settle ran out while the page was
    // still moving, and its evidence says so — a click that starts a slow
    // change no longer looks like a no-op. (The navigate's 1s settle window
    // lies wholly inside the 3s churn, so this is deterministic; the failed
    // step's fuller settle is not asserted either way.)
    expect(result(stored, "open")?.browser?.evidenceNote).toBe(
      "The page was still changing when its evidence was taken.",
    )
  })

  it("answers a confirm() only when the step says so", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/dashboard` }),
      step("delete", { action: "click", locator: role("button", "Delete"), dialog: "accept" }),
      step("deleted", { action: "expect-text", locator: { kind: "css", value: "#status" }, text: "deleted", match: "equals" }),
      step("again", { action: "click", locator: role("button", "Delete") }),
      step("kept", { action: "expect-text", locator: { kind: "css", value: "#status" }, text: "kept", match: "equals" }),
    ])

    const stored = await run(workflowId)

    expect(stored.status, JSON.stringify(stored.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
  })

  it("fails a step that opens a new tab or window, even one slow to load, and keeps driving its own page", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/dashboard` }),
      step("help", { action: "click", locator: role("button", "Help"), continueOnFail: true }),
      step("greeted", { action: "expect-text", locator: { kind: "css", value: "#h" }, text: "Welcome" }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "help")?.error).toBe("Browser step: the step opened a new tab or window, which browser steps do not support yet")
    expect(result(stored, "greeted")?.status, result(stored, "greeted")?.error).toBe("passed")
  })

  it("fails a step with an unset placeholder instead of typing the braces", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/login` }),
      step("email", { action: "fill", locator: role("textbox", "Email"), value: "{{env.TEST_EMAIL}}" }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "email")?.error).toBe("Browser step: {{env.TEST_EMAIL}} is not set")
  })

  it("finds an element by a name held in a workflow variable, and fails one whose variable is unset", async () => {
    const workflowId = create(
      [
        step("open", { action: "navigate", url: `${base}/login` }),
        step("email", { action: "fill", locator: role("textbox", "Email"), value: "ada@example.com" }),
        step("submit", { action: "click", locator: role("button", "{{variables.button}}") }),
        step("arrived", { action: "expect-url", url: "/dashboard", match: "contains" }),
        step("missing", { action: "click", locator: role("button", "{{variables.missing}}") }),
      ],
      { button: "Sign in" },
    )

    const stored = await run(workflowId)

    expect(result(stored, "submit")?.status, result(stored, "submit")?.error).toBe("passed")
    expect(result(stored, "arrived")?.status, result(stored, "arrived")?.error).toBe("passed")
    expect(result(stored, "missing")?.error).toBe("Browser step: {{variables.missing}} is not set")
  })

  it("names an ambiguous locator", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/login` }),
      step("field", { action: "fill", locator: role("textbox"), value: "x", timeoutMs: 1000 }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "field")?.error).toBe(
      "Browser step: getByRole('textbox') matches 2 elements (getByRole('textbox', { name: 'Email' }); getByRole('textbox', { name: 'Password' })); narrow it with within or hasText",
    )
  })

  it("compares an expect-value by equality unless it asks for contains", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/dashboard` }),
      step("part", { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "ab", match: "contains" }),
      step("pattern", { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "^a.c$", match: "matches" }),
      step("whole", { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "ab", timeoutMs: 300 }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "part")?.status, result(stored, "part")?.error).toBe("passed")
    expect(result(stored, "pattern")?.status, result(stored, "pattern")?.error).toBe("passed")
    expect(result(stored, "whole")?.error).toContain("did not equal the expected value")
  })

  it("passes a select the page keeps, and fails one whose handler puts the old value back", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/widgets` }),
      step("keeps", { action: "select", locator: { kind: "label", value: "Plan" }, values: ["Pro"] }),
      step("reverts", { action: "select", locator: { kind: "label", value: "Locked" }, values: ["b"], timeoutMs: 600 }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "keeps")?.status, result(stored, "keeps")?.error).toBe("passed")
    expect(result(stored, "keeps")?.browser).toMatchObject({ expected: "Pro", actual: "Pro" })
    expect(result(stored, "reverts")?.error).toContain("did not hold the selected option")
    expect(result(stored, "reverts")?.browser).toMatchObject({ expected: "b", actual: "Alpha" })
  })

  it("reads back a select by its control when the locator finds the label", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/selects` }),
      step("picked", { action: "select", locator: { kind: "css", value: 'label[for="country"]' }, values: ["Canada"] }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "picked")?.status, result(stored, "picked")?.error).toBe("passed")
    expect(result(stored, "picked")?.browser).toMatchObject({ expected: "Canada", actual: "Canada" })
  })

  it("matches a select value after collapsing whitespace, as selectOption did", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/selects` }),
      step("nbsp", { action: "select", locator: { kind: "label", value: "Country" }, values: ["United States"] }),
      step("spaces", { action: "select", locator: { kind: "label", value: "City" }, values: ["New York"] }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "nbsp")?.status, result(stored, "nbsp")?.error).toBe("passed")
    expect(result(stored, "spaces")?.status, result(stored, "spaces")?.error).toBe("passed")
  })

  it("passes a select whose change handler navigates away before the read-back", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/selects` }),
      step("leave", { action: "select", locator: { kind: "label", value: "Go" }, values: ["leave"] }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "leave")?.status, result(stored, "leave")?.error).toBe("passed")
  })

  it("reports the step's configured timeout when selecting spent the read-back's share", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/selects` }),
      step("late", { action: "select", locator: { kind: "label", value: "Late" }, values: ["leave"], timeoutMs: 3000 }),
    ])

    const stored = await run(workflowId)

    // The option appears after 2s, so the read-back has ~1s left; the failure
    // still names the 3s the step was configured for.
    expect(result(stored, "late")?.error).toContain("within 3s")
  })

  it("accepts the first match when a single select is asked for several values, as selectOption does", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/selects` }),
      step("one", { action: "select", locator: { kind: "label", value: "Single" }, values: ["1", "2"] }),
      step("many", { action: "select", locator: { kind: "label", value: "Tags" }, values: ["a", "c"] }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "one")?.status, result(stored, "one")?.error).toBe("passed")
    expect(result(stored, "many")?.status, result(stored, "many")?.error).toBe("passed")
  })

  it("keeps a focus-opened popover open across the evidence taken between steps", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/widgets` }),
      step("focus", { action: "click", locator: { kind: "label", value: "Country" } }),
      step("shown", { action: "expect-visible", locator: role("button", "Norway") }),
      step("pick", { action: "press", locator: role("button", "Norway"), key: "Enter", timeoutMs: 1000 }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "pick")?.status, result(stored, "pick")?.error).toBe("passed")
  })

  it("says an element may have closed when a click cannot find what an earlier step saw", async () => {
    const workflowId = create([
      step("open", { action: "navigate", url: `${base}/widgets` }),
      step("focus", { action: "click", locator: { kind: "label", value: "Country" } }),
      step("shown", { action: "expect-visible", locator: role("button", "Norway") }),
      step("away", { action: "click", locator: role("button", "Save draft") }),
      step("closed", { action: "expect-visible", locator: role("button", "Norway"), visible: false }),
      step("pick", { action: "click", locator: role("button", "Norway"), timeoutMs: 500 }),
    ])

    const stored = await run(workflowId)

    expect(result(stored, "pick")?.error).toContain("it was not found (if an earlier step saw it, it may have closed or moved since)")
  })

  it("reruns a failed check from the start of the browser chain", async () => {
    const workflowId = create([
      node("profile", "http-request", { method: "GET", url: `${base}/api/profile` }),
      step("open", { action: "navigate", url: `${base}/dashboard?user=ada` }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Hello ada", match: "equals", timeoutMs: 1000 }),
    ])
    const source = await run(workflowId)
    expect(source.failedNodes).toEqual(["greets"])

    // The source run fails fast on its short wait; the rerun must wait for the
    // heading on a busy CI machine.
    const slowNodes = workflows.getById(workflowId)!.nodes.map((candidate) =>
      candidate.nodeId === "greets" ? { ...candidate, config: { ...candidate.config, timeoutMs: 3000 } } : candidate,
    ) as WorkflowNode[]
    workflows.update(workflowId, { nodes: slowNodes })
    greeting = "Hello"
    const rerun = await run(workflowId, { nodeId: "greets" })

    expect(rerun.status, JSON.stringify(rerun.results.map((r) => [r.nodeId, r.error]))).toBe("completed")
    expect(rerun.resumeFromNodeIds).toEqual(["open"])
    expect(rerun.results.map((stored) => stored.nodeId)).toEqual(["open", "greets"])
  })

  it.each([
    ["a host", () => "https://api.example.com"],
    ["a host over http, approved only over https,", () => `https://${new URL(base).host}`],
  ])("refuses to navigate to %s an agent-run was not approved for", async (_what, approved) => {
    const executor = new WorkflowExecutor(executorDeps({ http: new SafeHttp().restrictedTo([approved()]) }))
    const graph = chain(step("open", { action: "navigate", url: `${base}/login` })) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    const host = new URL(base).host
    expect(output.results.find((stored) => stored.nodeId === "open")?.error).toBe(
      `Browser step: navigation to ${host} was refused: this run may only reach the hosts approved for it`,
    )
  })

  it("refuses to type a secret into an iframe on a host an agent-run was not approved for", async () => {
    const frameServer = createServer((_request, response) => {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end('<!doctype html><title>Frame</title><label for="token">Token</label><input id="token" type="text">')
    })
    await new Promise<void>((resolve) => frameServer.listen(0, "127.0.0.1", resolve))
    const frameHost = `127.0.0.1:${(frameServer.address() as AddressInfo).port}`
    frameSrc = `http://${frameHost}/`
    try {
      const executor = new WorkflowExecutor(executorDeps({
        http: new SafeHttp().restrictedTo([new URL(base).origin]),
        secrets: { TEST_PASSWORD: SECRET_PASSWORD },
      }))
      const graph = chain(
        step("open", { action: "navigate", url: `${base}/outer` }),
        step("token", { action: "fill", locator: { kind: "css", value: "#token", frame: "iframe" }, value: "{{secrets.TEST_PASSWORD}}" }),
      ) as unknown as WorkflowGraph

      const output = await executor.executeWorkflow(graph)

      expect(output.results.find((stored) => stored.nodeId === "token")?.error).toBe(
        `Browser step: typing a secret into ${frameHost} was refused: this run may only reach the hosts approved for it`,
      )
    } finally {
      await new Promise<void>((resolve) => frameServer.close(() => resolve()))
    }
  })

  it("shares the page with a called workflow", async () => {
    const login = chain(...loginSteps("pw"), step("submit", { action: "click", locator: role("button", "Sign in") }))
    const executor = new WorkflowExecutor(executorDeps({
      resolveWorkflow: (id) => (id === "login" ? { name: "Log in", nodes: login.nodes as unknown as RunnerNode[], edges: login.edges, variables: { email: "ada@example.com" } } : undefined),
    }))
    const graph = chain(
      node("call", "workflow", { targetWorkflowId: "login" }),
      step("greets", { action: "expect-text", locator: role("heading"), text: "Welcome ada@example.com" }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    expect(output.status, JSON.stringify(output.results.map((r) => [r.nodeId, r.error]))).toBe("passed")
  })

  it("stops before a node and leaves a caller-owned page as that node would find it", async () => {
    const session = new BrowserSession({ channel: channel!, headless: true })
    try {
      const executor = new WorkflowExecutor(executorDeps({ browserSession: session }))
      const graph = chain(
        step("open", { action: "navigate", url: `${base}/dashboard?user=ada` }),
        step("delete", { action: "click", locator: role("button", "Delete"), dialog: "accept" }),
      ) as unknown as WorkflowGraph

      const output = await executor.executeWorkflow(graph, { stopBeforeNodeId: "delete" })

      expect(output.results.map((stored) => stored.nodeId)).toEqual(["open"])
      const page = await session.currentPage()
      expect(page?.url()).toBe(`${base}/dashboard?user=ada`)
      expect(await page?.locator("#status").innerText()).toBe("idle")
    } finally {
      await session.close()
    }
  })

  it("stops after a node: it runs, and nothing after it does", async () => {
    const session = new BrowserSession({ channel: channel!, headless: true })
    try {
      const executor = new WorkflowExecutor(executorDeps({ browserSession: session }))
      const graph = chain(
        step("open", { action: "navigate", url: `${base}/dashboard?user=ada` }),
        step("delete", { action: "click", locator: role("button", "Delete"), dialog: "accept" }),
      ) as unknown as WorkflowGraph

      const output = await executor.executeWorkflow(graph, { stopAfterNodeId: "open" })

      expect(output.results.map((stored) => stored.nodeId)).toEqual(["open"])
      expect(await (await session.currentPage())?.locator("#status").innerText()).toBe("idle")
    } finally {
      await session.close()
    }
  })
})

describe("a fill step on a field that takes only some values", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  let browser: Browser | undefined
  const ctx: BrowserStepContext = {
    resolve: (text) => text,
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async () => true,
    setVariable: () => undefined,
  }

  beforeAll(async () => {
    if (channel !== undefined) browser = await launchChannel(channel, { headless: true })
  }, BROWSER_SEARCH_TIMEOUT_MS)

  afterAll(async () => {
    await browser?.close()
  })

  it.each([
    // field, locator, value, what the field then holds, passes
    ['type="date"', "#f", "31/12/2026", "", false],
    ['type="date"', "label", "31/12/2026", "", false],
    ['type="date"', "label span", "31/12/2026", "", false],
    ['type="date"', "label span", "2026-12-31", "2026-12-31", true],
    ['type="time"', "#f", "7:5", "", false],
    ['type="time"', "#f", "09:00", "09:00", true],
    ['type="datetime-local"', "#f", "2027-01-05", "", false],
    ['type="color"', "#f", "red", "#000000", false],
    ['type="color"', "#f", "#FFAA00", "#ffaa00", true],
    ['type="range" max="100"', "#f", "150", "50", false],
    ['type="range" max="100"', "#f", "", "50", false],
    ['type="range" max="100"', "#f", "40", "40", true],
    ['type="text"', "#f", "31/12/2026", "31/12/2026", true],
  ])("fills %s through %s with '%s' only if the field can hold it", async (field, at, value, holds, passes) => {
    if (browser === undefined) return
    const page = await browser.newPage()
    try {
      await page.setContent(`<label for="f"><span>When</span></label><input id="f" ${field}>`)
      const outcome = await runBrowserStep(new PageTracker(page), { action: "fill", locator: { kind: "css", value: at }, value, timeoutMs: 5_000 }, ctx)

      await expect(page.locator("#f").inputValue()).resolves.toBe(holds)
      expect(outcome.passed).toBe(passes)
      if (!passes) expect(outcome.error).toContain("the field cannot hold this value")
      if (!passes && value !== "") expect(JSON.stringify(outcome)).not.toContain(value)
    } finally {
      await page.close()
    }
  })

  const fill = async (html: string, value: string, timeoutMs = 5_000) => {
    const page = await browser!.newPage()
    await page.setContent(html)
    const outcome = await runBrowserStep(new PageTracker(page), { action: "fill", locator: { kind: "css", value: "#f" }, value, timeoutMs }, ctx)
    return { page, outcome }
  }

  it("waits for a disabled slider before it refuses a value", async () => {
    if (browser === undefined) return
    const { page, outcome } = await fill(
      `<input id="f" type="range" max="100" disabled><script>setTimeout(() => { const f = document.querySelector("#f"); f.max = "200"; f.disabled = false }, 300)</script>`,
      "150",
    )

    expect(outcome.passed).toBe(true)
    await expect(page.locator("#f").inputValue()).resolves.toBe("150")
    await page.close()
  })

  it("says a slider that stays disabled is disabled", async () => {
    if (browser === undefined) return
    const { page, outcome } = await fill(`<input id="f" type="range" max="100" disabled>`, "150", 1_000)

    expect(outcome.error).toContain("it is disabled")
    await page.close()
  })

  it("ends the step when the page stops answering during the check", async () => {
    if (browser === undefined) return
    const started = Date.now()
    // The check asks a clone of the field, so a slow `cloneNode` freezes the page inside it.
    const { page, outcome } = await fill(
      `<input id="f" type="range"><script>HTMLInputElement.prototype.cloneNode = function () { const end = Date.now() + 8_000; while (Date.now() < end); return Node.prototype.cloneNode.call(this) }</script>`,
      "40",
      1_000,
    )

    expect(Date.now() - started).toBeLessThan(6_000)
    expect(outcome.error).toContain("the page did not answer")
    await page.close()
  })

  it("fills an editable element inside a date field's label", async () => {
    if (browser === undefined) return
    const { page, outcome } = await fill(`<label for="d"><span id="f" contenteditable="true">x</span></label><input id="d" type="date">`, "31/12/2026")

    expect(outcome.passed).toBe(true)
    await expect(page.locator("#f").innerText()).resolves.toBe("31/12/2026")
    await page.close()
  })
})

describe("browser steps without a browser", () => {
  it("refuses a for-each with concurrency above 1 into a workflow with browser steps", async () => {
    const child = chain(step("open", { action: "navigate", url: "http://127.0.0.1:1/" }))
    const executor = new WorkflowExecutor({
      ...executorDeps(),
      resolveWorkflow: () => ({ name: "Web", nodes: child.nodes as unknown as RunnerNode[], edges: child.edges }),
    })
    const graph = chain(
      node("each", "workflow", { targetWorkflowId: "web", forEach: { items: "[1,2]", itemVariable: "item", concurrency: 2 } }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    expect(output.results.find((stored) => stored.nodeId === "each")?.error).toBe(
      "Browser step: a for-each with concurrency above 1 cannot call a workflow with browser steps; set concurrency to 1",
    )
  })

  it("fails an invalid step without starting a browser", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const output = await executor.executeWorkflow(chain(step("bad", { action: "click" })) as unknown as WorkflowGraph)

    expect(output.results.find((stored) => stored.nodeId === "bad")?.error).toBe("Browser step: the step's configuration is invalid at locator")
  })

  // The refusal lands before any node runs, so no browser is launched: this is
  // testable with no browser on the machine.
  it("refuses a run whose page-driving nodes are on parallel branches", async () => {
    const child = chain(step("open", { action: "navigate", url: "http://127.0.0.1:1/" }))
    const login = { name: "Log in", nodes: child.nodes as unknown as RunnerNode[], edges: child.edges }
    const executor = new WorkflowExecutor({
      ...executorDeps(),
      resolveWorkflow: (id) => (id === "login" ? login : undefined),
    })
    const graph = {
      nodes: [
        node("start", "start"),
        node("login-a", "workflow", { targetWorkflowId: "login" }),
        node("login-b", "workflow", { targetWorkflowId: "login" }),
        node("end", "end"),
      ],
      edges: [edge("start", "login-a"), edge("start", "login-b"), edge("login-a", "end"), edge("login-b", "end")],
    } as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    expect(output.status).toBe("failed")
    expect(output.failureMessage).toMatch(/^Browser step: these nodes drive the run's page/)
    expect(output.results.map((stored) => stored.nodeId)).toEqual(["login-a", "login-b"])
    expect(output.results.every((stored) =>
      stored.status === "failed" && stored.error === output.failureMessage && stored.duration === 0,
    )).toBe(true)
    expect([...output.failedNodes].sort()).toEqual(["login-a", "login-b"])
    expect(output.nodeStatuses["login-a"]).toBe("failed")
    expect(output.nodeStatuses["end"]).toBeUndefined()
  })

  it("refuses a browser step parallel to a call into a workflow with browser steps", async () => {
    const child = chain(step("open", { action: "navigate", url: "http://127.0.0.1:1/" }))
    const login = { name: "Log in", nodes: child.nodes as unknown as RunnerNode[], edges: child.edges }
    const executor = new WorkflowExecutor({
      ...executorDeps(),
      resolveWorkflow: (id) => (id === "login" ? login : undefined),
    })
    const graph = {
      nodes: [
        node("start", "start"),
        node("login", "workflow", { targetWorkflowId: "login" }),
        step("open", { action: "navigate", url: "http://127.0.0.1:1/" }),
        node("end", "end"),
      ],
      edges: [edge("start", "login"), edge("start", "open"), edge("login", "end"), edge("open", "end")],
    } as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    expect(output.status).toBe("failed")
    expect(output.failureMessage).toMatch(/^Browser step: these nodes drive the run's page/)
    expect([...output.failedNodes].sort()).toEqual(["login", "open"])
  })

  const needsReviewStep = (extra: Record<string, unknown> = {}): RunnerNode =>
    step("hit", {
      action: "needs-review",
      reason: "upload",
      locator: role("button", "Delete"),
      ...extra,
    }) as unknown as RunnerNode
  const labelledNeedsReviewStep = (extra: Record<string, unknown> = {}): RunnerNode =>
    ({
      ...needsReviewStep(extra),
      label: "Upload passport",
    }) as unknown as RunnerNode

  it.each([false, true])(
    "refuses a needs-review step before any node runs (continueOnFail: %s)",
    async (continueOnFail) => {
      const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
      const graph = chain(
        step("open", { action: "navigate", url: "http://127.0.0.1:1/" }),
        labelledNeedsReviewStep({ continueOnFail }),
        step("saved", { action: "expect-visible", locator: role("status", "Saved") }),
      ) as unknown as WorkflowGraph

      const output = await executor.executeWorkflow(graph)

      expect(output.status).toBe("failed")
      expect(output.failureMessage).toContain("Browser step: needs review")
      expect(output.failureMessage).toContain("Upload passport (upload)")
      expect(output.failureMessage).toMatch(/repair or delete it$/)
      expect(output.results).toHaveLength(1)
      expect(output.results[0]).toMatchObject({
        nodeId: "hit",
        status: "failed",
        duration: 0,
        error: output.failureMessage,
      })
      expect([...output.failedNodes]).toEqual(["hit"])
      expect(output.nodeStatuses["hit"]).toBe("failed")
      expect(output.nodeStatuses["open"]).toBeUndefined()
      expect(output.nodeStatuses["saved"]).toBeUndefined()
    },
  )

  it("names every scheduled needs-review step and its reason in the refusal", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const graph = chain(
      labelledNeedsReviewStep({ reason: "upload" }),
      { ...labelledNeedsReviewStep({ reason: "popup" }), nodeId: "popup", label: "Popup window" },
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph)

    expect(output.status).toBe("failed")
    expect(output.failureMessage).toBe(
      "Browser step: needs review: Upload passport (upload), Popup window (popup); repair or delete it",
    )
    expect(output.results.map((stored) => stored.nodeId).sort()).toEqual(["hit", "popup"])
  })

  it("replays the steps before a needs-review step without running it", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const graph = chain(
      node("before", "delay", { duration: 0 }),
      needsReviewStep(),
      node("after", "delay", { duration: 0 }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph, { stopBeforeNodeId: "hit" })

    expect(output.status).toBe("passed")
    expect(output.results.map((stored) => stored.nodeId)).toEqual(["before"])
    expect(output.nodeStatuses["before"]).toBe("passed")
    expect(output.nodeStatuses["hit"]).toBeUndefined()
    expect(output.nodeStatuses["after"]).toBeUndefined()
  })

  it("replays through a step before a needs-review step without running it", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const graph = chain(
      node("before", "delay", { duration: 0 }),
      needsReviewStep(),
      node("after", "delay", { duration: 0 }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph, { stopAfterNodeId: "before" })

    expect(output.status).toBe("passed")
    expect(output.results.map((stored) => stored.nodeId)).toEqual(["before"])
    expect(output.nodeStatuses["hit"]).toBeUndefined()
    expect(output.nodeStatuses["after"]).toBeUndefined()
  })

  it("refuses a partial rerun that would execute a needs-review step before any node runs", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const graph = chain(
      node("before", "delay", { duration: 0 }),
      needsReviewStep(),
      node("after", "delay", { duration: 0 }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph, {
      startNodeIds: ["before"],
      resume: { scope: new Set(["before", "hit", "after"]), results: [], maskedVariables: [] },
    })

    expect(output.status).toBe("failed")
    expect(output.failureMessage).toContain("needs review")
    expect(output.results).toHaveLength(1)
    expect(output.results[0]).toMatchObject({
      nodeId: "hit",
      status: "failed",
      duration: 0,
      error: output.failureMessage,
    })
    expect(output.nodeStatuses["before"]).toBeUndefined()
    expect([...output.failedNodes]).toEqual(["hit"])
  })

  it("reruns from a later node without executing a needs-review step upstream", async () => {
    const executor = new WorkflowExecutor(executorDeps({ browser: { channel: "chromium", headless: true } }))
    const graph = chain(
      needsReviewStep(),
      node("after", "delay", { duration: 0 }),
    ) as unknown as WorkflowGraph

    const output = await executor.executeWorkflow(graph, {
      startNodeIds: ["after"],
      resume: {
        scope: new Set(["after"]),
        results: [{ nodeId: "hit", status: "passed", duration: 0 }],
        maskedVariables: [],
      },
    })

    expect(output.status).toBe("passed")
    expect(output.results.map((stored) => stored.nodeId)).toEqual(["after"])
    expect(output.nodeStatuses["hit"]).toBeUndefined()
  })
})
