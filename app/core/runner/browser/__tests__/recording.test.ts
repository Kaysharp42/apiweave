// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Locator, Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserRecording } from "../recording"
import type { RecordingValues } from "../recording_values"
import { BrowserSession } from "../session"
import { createSecretMasker } from "../../secret_masker"
import { settle } from "../settle"
import { runBrowserStep, type BrowserStepContext } from "../step"

const settleActual = vi.hoisted(() => ({
  settle: undefined as typeof import("../settle").settle | undefined,
}))

vi.mock("../settle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../settle")>()
  settleActual.settle = actual.settle
  return { ...actual, settle: vi.fn(actual.settle) }
})

const EMAIL = "ada@acme.test"
const PASSWORD = "fixture-pass-2468"
/** Bound for the contact fixture's automatic check after Continuer: missing-target queries and settle are each bounded. */
const CONTACT_CHECK_TIMEOUT_MS = 10_000

const LOGIN_PAGE = `<!doctype html><title>Sign in</title>
<h1>Sign in to Acme</h1>
<form onsubmit="event.preventDefault(); location.href = '/dashboard'">
  <label for="email">Email address</label><input id="email" type="email">
  <label for="pw">Password</label><input id="pw" type="password">
  <button type="submit">Sign in</button>
</form>`
const DASHBOARD_PAGE = `<!doctype html><title>Dashboard</title><h1>Dashboard</h1>`
/** A delete that asks for confirmation, and fields for the recorder toolbar's checks. */
const ORDERS_PAGE = `<!doctype html><title>Orders</title>
<h1>Orders</h1>
<ul><li>Order 42 <button onclick="if (confirm('Delete order 42?')) { this.closest('li').remove(); document.getElementById('msg').textContent = 'Order 42 deleted' }">Delete</button></li></ul>
<p id="msg">1 order</p>
<label for="ref">Reference</label><input id="ref" value="ACME-7">`
/**
 * One element per role, so Playwright writes a bare `internal:role=…` for each:
 * that is the selector the recording adds an accessible name to. The heading's
 * name holds the two characters those selectors escape, and `#box` is an element
 * no role names at all.
 */
const NAMES_PAGE = `<!doctype html><title>Names</title>
<h1>Say "hi" \\ now</h1>
<button>Continue</button>
<div id="box" style="width:120px;height:40px;background:#ccc"></div>`
const UNICODE_PAGE = `<!doctype html><title>Übersicht</title><h1>Café — Übersicht</h1>`
/**
 * A wizard that swaps its step in place, a moment after the click and without
 * changing the address, then a confirmation, and a link to another page. The
 * status message names the client typed into the field, so it is test data and
 * the heading beside it is checked instead.
 */
const WIZARD_PAGE = `<!doctype html><title>Offre</title>
<h1>Nouvelle offre</h1>
<label for="client">Client</label><input id="client">
<section id="step">
  <h2>Step 1</h2>
  <button onclick="later(() => { step.innerHTML = '<h2>Step 2</h2><button onclick=send()>Envoyer au Client</button>' })">Continuer</button>
  <button>Aide</button>
</section>
<div id="note"></div>
<a href="/sent">Terminer</a>
<script>
  function later(change) { setTimeout(change, 300) }
  function send() { later(() => { note.innerHTML = '<h3>Offre envoyée</h3><div role="status">Envoyée à ' + client.value + '</div>' }) }
</script>`
const SENT_PAGE = `<!doctype html><title>Sent</title><h1>Offres envoyées</h1>`
/** A heading with no accessible name, because its only content is an image without alt text. */
const NAMELESS_PAGE = `<!doctype html><title>Nameless</title>
<h2><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></h2>`
/**
 * A form a person fills before moving on, whose step swaps in place a moment
 * later. Clicking a field only puts the cursor in it, so no click into one may
 * hold the queue while the next step is typed and clicked.
 */
const CONTACT_PAGE = `<!doctype html><title>Details</title>
<h1>Your details</h1>
<label for="email">Email</label><input id="email" type="email">
<label for="pw">Password</label><input id="pw" type="password">
<label for="notes">Notes</label><textarea id="notes"></textarea>
<section id="step">
  <h2>Contact</h2>
  <button onclick="setTimeout(() => { document.getElementById('step').innerHTML = '<h2>Payment</h2><button>Pay</button>' }, 300)">Continuer</button>
</section>`
/**
 * A search that focuses its field when clicked and reports the query it found
 * a moment later: the text is typed while the click's outcome check would run,
 * so a check made then would hold it.
 */
const SEARCH_PAGE = `<!doctype html><title>Search</title>
<h1>Search</h1>
<label for="q">Query</label><input id="q">
<button onclick="document.getElementById('q').focus(); setTimeout(() => { document.getElementById('note').textContent = '3 results for ' + document.getElementById('q').value }, 150)">Rechercher</button>
<div id="note" role="status"></div>`
/** A page whose only content to click is inside an iframe, so its snapshot is another document. */
const FRAME_PAGE = `<!doctype html><title>Frame</title>
<h1>Frame demo</h1>
<iframe title="Inner" src="/frame-inner" style="width:320px;height:80px"></iframe>`
const FRAME_INNER = `<!doctype html><title>Inner</title><button>Ping</button>`
const CHOICE_PAGE = `<!doctype html><title>Choice</title>
<label for="country">Country</label><select id="country"><option>AA</option><option>BB</option></select>`
const OTHER_PAGE = `<!doctype html><title>Other</title><h1>Other</h1>`
const slowPostLink = (onclick: string) => `<!doctype html><title>Slow post</title>
<h1>Slow post</h1>
<form id="f" method="post" action="/slow-target"><input type="hidden" name="c" value="BB"></form>
<a id="t" href="#" onclick="${onclick}">Use BB</a>`
const SLOW_POST_FIRST_PAGE = slowPostLink(
  "event.preventDefault(); document.getElementById('f').submit(); setTimeout(() => { location.hash = '#changed' }, 150)",
)
const SLOW_POST_HASH_PAGE = slowPostLink("setTimeout(() => { document.getElementById('f').submit() }, 150)")
const SLOW_TARGET_PAGE = `<!doctype html><title>Slow target</title><h1>Slow target</h1>`
const STALE_START_PAGE = `<!doctype html><title>Stale start</title>
<form method="post" action="/stale"><button>Go</button></form>`
const STALE_PAGE = `<!doctype html><title>Stale</title>
<label for="s">Choice</label><select id="s"><option>AA</option><option>BB</option></select>
<script>s.onchange=()=>setTimeout(()=>history.pushState(null,"","/stale/after"),1200)</script>`
const WARN_PAGE = `<!doctype html><meta name="referrer" content="no-referrer"><title>Warn</title>
<form method="get" action="/warn"><label for="country">Country</label><select id="country" name="c" onchange="this.form.submit()"><option>AA</option><option>BB</option></select></form>`
const DOWNLOAD_PAGE = `<!doctype html><title>Download</title>
<h1>Download</h1><a id="download" href="/download">Export</a>`
const DOWNLOAD_ATTACHMENT = "a,b"
const SLOW_LOAD_LINK_PAGE = `<!doctype html><title>Slow link</title><h1>Slow link</h1><a id="slow" href="/slow-load">Slow</a>`
const SLOW_LOAD_PAGE = `<!doctype html><title>Slow load</title><h1>Slow load</h1>`
const CHOICE_LINK_PAGE = `<!doctype html><title>Choice link</title><h1>Choice link</h1><a id="choice" href="/choice">Choice</a>`
const REDIRECT_PAGES: Readonly<Record<string, string>> = {
  "/redirect-js": `<!doctype html><title>Redirect</title><script>location.replace("/other")</script>`,
  "/redirect-meta": `<!doctype html><title>Redirect</title><meta http-equiv="refresh" content="0;url=/other">`,
  "/redirect-form": `<!doctype html><title>Redirect</title><form method="post" action="/other"></form><script>document.forms[0].submit()</script>`,
}
/** A second page with one bare password field, for the selector cache case. */
const TWO_PAGE_PASSWORD = `<!doctype html><title>Password</title><h1>Password</h1><input type="password"><button>Go</button>`

let channel: BrowserChannel | undefined
let server: Server
let base: string

beforeAll(async () => {
  // fallow-ignore-next-line complexity -- one test server route table; its branches are fixture URLs, not shared logic.
  server = createServer((request, response) => {
    if (request.method === "POST") request.resume()
    const path = (request.url ?? "/").split("?")[0]
    if (path === "/") response.writeHead(302, { location: "/login" }).end()
    else if (path === "/login") response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE)
    else if (path === "/dashboard") response.writeHead(200, { "content-type": "text/html" }).end(DASHBOARD_PAGE)
    else if (path === "/orders") response.writeHead(200, { "content-type": "text/html" }).end(ORDERS_PAGE)
    // UTF-8 declared: without it the browser reads the page as windows-1252 and
    // every non-ASCII name it reports back is mojibake.
    else if (path === "/names") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(NAMES_PAGE)
    else if (path === "/unicode") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(UNICODE_PAGE)
    else if (path === "/nameless") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(NAMELESS_PAGE)
    else if (path === "/wizard") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(WIZARD_PAGE)
    else if (path === "/sent") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SENT_PAGE)
    else if (path === "/contact") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(CONTACT_PAGE)
    else if (path === "/search") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SEARCH_PAGE)
    else if (path === "/frame") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(FRAME_PAGE)
    else if (path === "/frame-inner") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(FRAME_INNER)
    else if (path === "/choice-link") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(CHOICE_LINK_PAGE)
    else if (path === "/choice") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(CHOICE_PAGE)
    else if (path === "/other") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(OTHER_PAGE)
    else if (path === "/slow-post-first") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SLOW_POST_FIRST_PAGE)
    else if (path === "/slow-post-hash") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SLOW_POST_HASH_PAGE)
    else if (path === "/slow-target") {
      setTimeout(() => {
        if (!response.writableEnded) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SLOW_TARGET_PAGE)
        }
      }, 6_500)
    } else if (path === "/stale-start") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(STALE_START_PAGE)
    else if (path === "/stale") {
      setTimeout(() => {
        if (!response.writableEnded) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(STALE_PAGE)
        }
      }, 50)
    } else if (path === "/warn") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(WARN_PAGE)
    else if (path === "/download-page") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(DOWNLOAD_PAGE)
    else if (path === "/download") response.writeHead(200, { "content-type": "text/csv", "content-disposition": "attachment; filename=a.csv" }).end(DOWNLOAD_ATTACHMENT)
    else if (path === "/slow-load-link") response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SLOW_LOAD_LINK_PAGE)
    else if (path === "/slow-load") {
      setTimeout(() => {
        if (!response.writableEnded) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SLOW_LOAD_PAGE)
        }
      }, 1_000)
    } else if (REDIRECT_PAGES[path] !== undefined) response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(REDIRECT_PAGES[path])
    else response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

/** Record the login flow, typing with real key events the way a user does. */
async function recordLogin(values: RecordingValues): Promise<{ sent: RecordedBrowserStep[]; steps: BrowserNodeData[]; ended: boolean }> {
  const sent: RecordedBrowserStep[] = []
  let ended = false
  let next = 0
  const recording = await BrowserRecording.start({
    launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
    startUrl: `${base}/`,
    values,
    takenSecretNames: new Set(),
    newStepId: () => `browser-test-${++next}`,
    listener: { step: (step) => sent.push(step), warning: () => undefined, ended: () => (ended = true) },
    throttleMs: 20,
  })
  const page = recording.page
  if (page === null) throw new Error("no page")
  await page.getByLabel("Email address").click()
  await page.keyboard.type(EMAIL, { delay: 15 })
  await page.getByLabel("Password").click()
  await page.keyboard.type(PASSWORD, { delay: 15 })
  await page.getByRole("button", { name: "Sign in" }).click()
  await page.waitForURL(`${base}/dashboard`)
  await recording.stop()
  const steps = new Map<string, BrowserNodeData>()
  for (const step of sent) steps.set(step.stepId, step.config)
  return { sent, steps: [...steps.values()], ended }
}

/** Fills `{{env.*}}` and `{{secrets.*}}` the way a run would, for replaying recorded steps. */
function replayContext(env: Readonly<Record<string, string>>, secrets: Readonly<Record<string, string>>): BrowserStepContext {
  return {
    resolve: (text, allowSecrets) =>
      text.replace(/\{\{(env|secrets)\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g, (whole, scope: string, name: string) =>
        (scope === "env" ? env[name] : allowSecrets ? secrets[name] : undefined) ?? whole,
      ),
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => createSecretMasker(Object.values(secrets))(text),
    regexTest: async (pattern, text) => new RegExp(pattern).test(text),
    setVariable: () => undefined,
  }
}

/** Run `steps` in a fresh browser, as a workflow run would; the first failure's message, if any. */
async function replay(steps: readonly BrowserNodeData[], ctx: BrowserStepContext): Promise<string | undefined> {
  const session = new BrowserSession({ headless: true, ...(channel === undefined ? {} : { channel }) })
  try {
    for (const step of steps) {
      const outcome = await session.run((pages) => runBrowserStep(pages, step, ctx))
      if (outcome.error !== undefined) return outcome.error
    }
    return undefined
  } finally {
    await session.close()
  }
}

/**
 * Record on one page, from its start URL: `drive` does what the user does, in
 * order, and what comes back are the steps the canvas would get, each step's
 * last config once. The recording always starts with the navigate step.
 */
async function recordPage(
  path: string,
  drive: (page: Page, liveSteps: readonly RecordedBrowserStep[]) => Promise<void>,
): Promise<{ steps: BrowserNodeData[]; env: { BASE_URL: string }; warnings: string[] }> {
  const sent: RecordedBrowserStep[] = []
  const warnings: string[] = []
  const env = { BASE_URL: base }
  let next = 0
  const recording = await BrowserRecording.start({
    launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
    startUrl: `${base}${path}`,
    values: { env, secrets: {} },
    takenSecretNames: new Set(),
    newStepId: () => `browser-test-${++next}`,
    listener: { step: (step) => sent.push(step), warning: (message) => warnings.push(message), ended: () => undefined },
    throttleMs: 20,
  })
  const page = recording.page
  try {
    if (page === null) throw new Error("no page")
    await drive(page, sent)
  } finally {
    await recording.stop()
  }
  const byId = new Map<string, BrowserNodeData>()
  for (const step of sent) byId.set(step.stepId, step.config)
  return { steps: [...byId.values()], env, warnings }
}

type RecorderWindow = Window & { __pw_recorderSetMode(mode: string): void }

/**
 * Use one of the recorder toolbar's check modes on `target`, as a user does:
 * pick the mode and click the element. A text check opens an in-page box with
 * the element's text, confirmed with its ✓ or Ctrl+Enter (Enter is a new
 * line). `__pw_recorderSetMode` is what the toolbar's buttons call.
 */
async function checkWithToolbar(page: Page, mode: "assertingVisibility" | "assertingText" | "assertingValue", target: Locator): Promise<void> {
  await page.evaluate((next) => (window as unknown as RecorderWindow).__pw_recorderSetMode(next), mode)
  await page.waitForTimeout(150)
  await target.click()
  await page.waitForTimeout(250)
  if (mode === "assertingText") {
    await page.keyboard.press("Control+Enter")
    await page.waitForTimeout(250)
  }
  await page.evaluate(() => (window as unknown as RecorderWindow).__pw_recorderSetMode("recording"))
}

describe("BrowserRecording", () => {
  it(
    "records a login as one step per action, with the email and password as templates",
    async (context) => {
      if (channel === undefined) context.skip()
      const { sent, steps, ended } = await recordLogin({
        env: { BASE_URL: base, TEST_EMAIL: EMAIL },
        secrets: { TEST_PASSWORD: PASSWORD },
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/login" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Email address", exact: true }, value: "{{env.TEST_EMAIL}}" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Password", exact: true }, value: "{{secrets.TEST_PASSWORD}}" },
        { action: "click", locator: { kind: "role", role: "button", name: "Sign in", exact: true } },
        // The sign-in moved to another page: the recording proves it.
        { action: "expect-url", url: "/dashboard", match: "contains" },
      ])
      expect(ended).toBe(true)
      // Not one keystroke of the password went out.
      expect(JSON.stringify(sent)).not.toContain(PASSWORD.slice(0, 4))
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "gives a password that is no stored secret a placeholder, and never sends what was typed",
    async (context) => {
      if (channel === undefined) context.skip()
      const { sent, steps } = await recordLogin({ env: {}, secrets: {} })
      expect(steps[2]).toEqual({
        action: "fill",
        locator: { kind: "role", role: "textbox", name: "Password", exact: true },
        value: "{{secrets.UNSET_PASSWORD_1}}",
      })
      // Any four characters of it would be a leak; shorter fragments occur in any JSON.
      for (const end of [4, 8, PASSWORD.length]) expect(JSON.stringify(sent)).not.toContain(PASSWORD.slice(0, end))
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records no click whose name holds a password typed into a field or its label",
    async (context) => {
      if (channel === undefined) context.skip()
      const common = "Password1!"
      const cases = [
        [`<!doctype html><title>Cell</title><table><tr><td id="cell" style="padding:30px">Password <input type="password" id="pw"></td></tr></table>`, async (page: Page) => {
          await page.locator("#cell").click({ position: { x: 5, y: 5 } })
        }],
        [`<!doctype html><title>Label</title><label id="label">Password <input type="password" id="pw"></label><button id="go" aria-labelledby="label">go</button>`, async (page: Page) => {
          await page.locator("#go").click()
        }],
      ] as const
      for (const [html, click] of cases) {
        const { steps, warnings } = await recordPage("/orders", async (page) => {
          await page.setContent(html)
          await page.locator("#pw").click()
          await page.keyboard.type(common, { delay: 15 })
          await click(page)
        })
        expect(steps.map((step) => step.action)).toEqual(["navigate", "fill"])
        expect(steps[1]).toMatchObject({ action: "fill", value: "{{secrets.UNSET_PASSWORD_1}}" })
        expect(warnings).toEqual(["A step was not recorded because it contained a secret value."])
        expect(JSON.stringify({ steps, warnings })).not.toContain(common)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records no typed password or start from a table of unlabelled password fields",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, warnings } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Table</title>
          <table><tr><td>Current</td><td><input type="password" class="a"></td></tr>
          <tr><td>New</td><td><input type="password" class="b"></td></tr>
          <tr><td>Confirm</td><td><input type="password" class="c"></td></tr></table>
          <button>Save</button>`)
        await page.locator(".b").click()
        await page.keyboard.type("hunter22", { delay: 15 })
        await page.getByRole("button", { name: "Save" }).click()
      })
      expect(JSON.stringify({ steps, warnings })).not.toMatch(/hunt/i)
      // Nothing tells these fields apart, so the gap stays visible; it holds nothing of the selector, which does hold the typed text.
      expect(steps).toContainEqual({ action: "needs-review", reason: "ambiguous-target", locator: { kind: "role", role: "textbox" }, description: "Recorded on match 2 of 3 for this element on the page." })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stores no typed password from the name of an unlabelled field that repeats it",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Echo</title>
          <div><input type="password" class="a" oninput="this.setAttribute('aria-label', this.value)"><input type="password"></div>`)
        await page.locator(".a").click()
        await page.keyboard.type("hunter22", { delay: 40 })
      })
      expect(steps.length).toBeGreaterThan(1)
      expect(JSON.stringify(steps)).not.toContain("hunt")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stores no piece of a typed password that the page shows with its digits in a span",
    async (context) => {
      if (channel === undefined) context.skip()
      const shown = "<p><b>hunter</b><i>22</i></p>"
      const { steps, warnings } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Shown</title><label>Password <input type="password"></label>
          <div><div class="card"><h3>Shop</h3>${shown}<button>Copy</button></div><div class="card"><h3>Bank</h3><p>none</p><button>Copy</button></div></div>
          <ul><li><span>Mail</span>${shown.replace(/p>/g, "div>")}<button>Show</button></li><li><span>Chat</span><div>none</div><button>Show</button></li></ul>`)
        await page.getByLabel("Password").click()
        await page.keyboard.type("hunter22", { delay: 15 })
        await page.getByRole("button", { name: "Copy" }).first().click()
        await page.getByRole("button", { name: "Show" }).first().click()
        await page.locator(".card i").click()
      })
      expect(JSON.stringify(steps)).not.toMatch(/hunter|"22"/)
      expect(warnings).toContain("A step was not recorded because it contained a secret value.")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stores no piece of a typed password beside a button clicked five times",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Quick</title><label>Password <input type="password"></label>
          <ul><li><span>Ann</span><p><b>hunter</b><i>22</i></p><button>Show</button></li><li><span>Bob</span><p>none</p><button>Show</button></li></ul>`)
        await page.getByLabel("Password").click()
        await page.keyboard.type("hunter22", { delay: 15 })
        await page.getByRole("button", { name: "Show" }).first().click({ clickCount: 5 })
      })
      expect(JSON.stringify(steps)).not.toMatch(/hunter|"22"/)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps clicks on page numbers that a number password happens to hold",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        const buttons = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button>${n}</button>`).join("")
        await page.setContent(`<!doctype html><title>Pages</title><label>Password <input type="password"></label><nav>${buttons}</nav>`)
        await page.getByLabel("Password").click()
        await page.keyboard.type("12345678", { delay: 15 })
        for (const name of ["1", "2", "3"]) await page.getByRole("button", { name, exact: true }).click()
      })
      for (const name of ["1", "2", "3"]) expect(JSON.stringify(steps)).toContain(`"name":"${name}"`)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "stores no piece of a typed password that is clicked itself, or is the heading over a button",
    async (context) => {
      if (channel === undefined) context.skip()
      const deep = "<main><div><div><button>Go</button></div></div></main>"
      for (const [shown, target] of [
        [`<p><b>hunte</b><u id="piece">r22</u></p>`, "#piece"],
        [`<div><div><span>hun</span><h2>ter22</h2></div></div>${deep}<h2>Other</h2>${deep}`, "button >> nth=0"],
      ] as const) {
        const { steps } = await recordPage("/orders", async (page) => {
          await page.setContent(`<!doctype html><title>Piece</title><nav><div><div><label>Password <input type="password"></label></div></div></nav>${shown}`)
          await page.getByLabel("Password").click()
          await page.keyboard.type("hunter22", { delay: 15 })
          await page.locator(target).click()
        })
        expect(JSON.stringify(steps), target).not.toMatch(/r22"|ter22/)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records a password field on a later page after an ordinary field with the same selector",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, warnings } = await recordPage("/orders", async (page) => {
        await page.route("**/password-page*", (route) => route.fulfill({ status: 200, contentType: "text/html", body: TWO_PAGE_PASSWORD }))
        await page.setContent(`<!doctype html><title>Email</title>
          <h1>Email</h1><form action="${base}/password-page"><input><button>Next</button></form>`)
        await page.locator("input").click()
        await page.keyboard.type("ada@acme.test", { delay: 15 })
        await page.getByRole("button", { name: "Next" }).click()
        await page.waitForURL(/\/password-page/)
        await page.locator("input").click()
        await page.keyboard.type("hunter22", { delay: 15 })
      })
      expect(JSON.stringify({ steps, warnings })).not.toContain("hunter22")
      expect(steps.at(-1)).toMatchObject({ action: "fill", value: "{{secrets.UNSET_PASSWORD_1}}" })
      expect(warnings).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps treating a password field as one after a show-password button before typing",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, warnings } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Show</title>
          <h1>Sign in</h1><label for="p">Password</label><input type="password" id="p">
          <button type="button" onclick="document.getElementById('p').type = 'text'">Show</button>`)
        await page.getByRole("button", { name: "Show" }).click()
        await page.locator("#p").click()
        await page.keyboard.type("hunter22", { delay: 15 })
      })
      expect(JSON.stringify({ steps, warnings })).not.toContain("hunter22")
      expect(steps.at(-1)).toMatchObject({ action: "fill", value: "{{secrets.UNSET_PASSWORD_1}}" })
      expect(warnings).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a password field one when its Show button swaps the input",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Show</title>
          <label for="p">Password</label><input type="password" id="p">
          <button type="button" onclick="const o = document.getElementById('p'), n = o.cloneNode(); n.type = 'text'; n.value = o.value; o.replaceWith(n)">Show</button>`)
        await page.locator("#p").click()
        await page.keyboard.type("hunter22", { delay: 15 })
        await page.getByRole("button", { name: "Show" }).click()
        await page.locator("#p").click()
        await page.keyboard.press("End")
        await page.keyboard.press("Backspace")
        await page.keyboard.type("3")
      })
      expect(JSON.stringify(steps)).not.toContain("hunter2")
      expect(steps.filter((step) => step.action === "fill").at(-1)).toMatchObject({ value: "{{secrets.UNSET_PASSWORD_2}}" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.for([
    ["aria-label", "n.setAttribute('aria-label', 'Password, visible')"],
    ["placeholder", "n.placeholder = 'Your password'"],
    ["name", "n.name = 'password-text'"],
    ["label text", "document.querySelector('label').textContent = 'Password (visible)'"],
    ["address", "history.replaceState(null, '', '?visible=1')"],
  ])(
    "keeps a password field one when its Show button also changes the %s",
    async ([, alsoChange], context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Show</title>
          <label for="p">Password</label><input type="password" id="p" data-testid="pw" aria-label="Password" placeholder="Password" name="password">
          <button type="button" id="show" onclick="const o = document.getElementById('p'), n = o.cloneNode(); n.type = 'text'; n.value = o.value; ${alsoChange}; o.replaceWith(n)">Show</button>`)
        await page.getByTestId("pw").click()
        await page.keyboard.type("hunter22", { delay: 15 })
        await page.locator("#show").click()
        await page.getByTestId("pw").click()
        await page.keyboard.press("Home")
        await page.keyboard.press("Delete")
        await page.keyboard.type("Z")
      })
      expect(JSON.stringify(steps)).not.toContain("unter22")
      expect(steps.filter((step) => step.action === "fill").at(-1)).toMatchObject({ value: expect.stringMatching(/^\{\{secrets\.UNSET_PASSWORD_\d+\}\}$/) })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "treats a field the page masks just after its first key as a password",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>PIN</title><label>PIN <input id="p"></label>
          <script>p.addEventListener("input", () => setTimeout(() => { p.type = "password" }, 60), { once: true })</script>`)
        await page.locator("#p").click()
        await page.keyboard.type("hunter22", { delay: 120 })
      })
      expect(JSON.stringify(steps)).not.toContain("hunter22")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "treats a field that masks itself between keys as a password",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>PIN</title><label>PIN <input id="p"></label>
          <script>let timer; p.addEventListener("input", () => { p.type = "text"; clearTimeout(timer); timer = setTimeout(() => { p.type = "password" }, 60) })</script>`)
        await page.locator("#p").click()
        await page.keyboard.type("hunter22", { delay: 120 })
      })
      expect(JSON.stringify(steps)).not.toContain("hunter22")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the text of a field the page removes on its last key",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/orders", async (page) => {
        await page.setContent(`<!doctype html><title>Code</title><div id="w"><label>Code <input id="c"></label></div>
          <script>c.addEventListener("input", () => { if (c.value.length === 6) w.innerHTML = "<h1>Welcome</h1>" })</script>`)
        await page.locator("#c").click()
        await page.keyboard.type("123456", { delay: 60 })
        await page.getByRole("heading", { name: "Welcome" }).waitFor()
      })
      expect(steps.filter((step) => step.action === "fill")).toMatchObject([{ value: "123456" }])
      expect(steps.filter((step) => step.action === "needs-review")).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records steps that pass when run",
    async (context) => {
      if (channel === undefined) context.skip()
      const env: Record<string, string> = { BASE_URL: base, TEST_EMAIL: EMAIL }
      const secrets: Record<string, string> = { TEST_PASSWORD: PASSWORD }
      const { steps } = await recordLogin({ env, secrets })
      const check: BrowserNodeData = { action: "expect-text", locator: { kind: "role", role: "heading" }, text: "Dashboard", match: "equals" }
      expect(await replay([...steps, check], replayContext(env, secrets))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "names the roles Playwright leaves bare, with quotes and a backslash intact, and leaves CSS alone",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, env } = await recordPage("/names", async (page) => {
        await page.getByRole("heading", { name: 'Say "hi" \\ now' }).click()
        await page.getByRole("button", { name: "Continue" }).click()
        await page.locator("#box").click()
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/names" },
        { action: "click", locator: { kind: "role", role: "heading", name: 'Say "hi" \\ now', exact: true } },
        { action: "click", locator: { kind: "role", role: "button", name: "Continue", exact: true } },
        { action: "click", locator: { kind: "css", value: '[id="box"]' } },
      ])
      expect(await replay(steps, replayContext(env, {}))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "follows a click that changes the page with one check of what changed, and a click that changes nothing with none",
    async (context) => {
      if (channel === undefined) context.skip()
      // A person reads the page before the next click; the pause lets each click's outcome be read on its own.
      const pause = (page: Page): Promise<void> => page.waitForTimeout(1_500)
      const { steps, env } = await recordPage("/wizard", async (page) => {
        await page.getByLabel("Client").click()
        await page.keyboard.type("Jean Dupont", { delay: 15 })
        await page.getByRole("button", { name: "Aide" }).click()
        await pause(page)
        await page.getByRole("button", { name: "Continuer" }).click()
        await page.getByRole("heading", { name: "Step 2" }).waitFor()
        await pause(page)
        await page.getByRole("button", { name: "Envoyer au Client" }).click()
        await page.getByRole("heading", { name: "Offre envoyée" }).waitFor()
        await pause(page)
        await page.getByRole("link", { name: "Terminer" }).click()
        await page.waitForURL(`${base}/sent`)
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/wizard" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Client", exact: true }, value: "Jean Dupont" },
        { action: "click", locator: { kind: "role", role: "button", name: "Aide", exact: true } },
        { action: "click", locator: { kind: "role", role: "button", name: "Continuer", exact: true } },
        { action: "expect-visible", locator: { kind: "role", role: "heading", name: "Step 2", exact: true } },
        { action: "click", locator: { kind: "role", role: "button", name: "Envoyer au Client", exact: true } },
        // The status names the typed client, so the heading beside it is checked.
        { action: "expect-visible", locator: { kind: "role", role: "heading", name: "Offre envoyée", exact: true } },
        { action: "click", locator: { kind: "role", role: "link", name: "Terminer", exact: true } },
        { action: "expect-url", url: "/sent", match: "contains" },
      ])
      // The checks are what make the replay wait for each step of the wizard.
      expect(await replay(steps, replayContext(env, {}))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not hold the queue for the clicks that only focus a field, so the check of the click that follows keeps its place",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, env } = await recordPage("/contact", async (page, liveSteps) => {
        const settleMock = vi.mocked(settle)
        const callThrough = settleActual.settle
        if (callThrough === undefined) throw new Error("settle call-through is unavailable")
        const previousSettle = settleMock.getMockImplementation() ?? callThrough
        const settleCalls: Array<{
          readonly lastAction: string
          readonly lastWasContinuer: boolean
          readonly lastWasFocusClick: boolean
        }> = []
        const isLatestClick = (latest: BrowserNodeData | undefined, role: string, name: string): boolean =>
          latest?.action === "click" &&
          latest.locator.kind === "role" &&
          latest.locator.role === role &&
          latest.locator.name === name
        const paymentCheckFollowsContinuer = (): boolean => {
          let continuer = -1
          for (let index = liveSteps.length - 1; index >= 0; index -= 1) {
            if (isLatestClick(liveSteps[index]?.config, "button", "Continuer")) {
              continuer = index
              break
            }
          }
          if (continuer < 0) return false
          const next = liveSteps[continuer + 1]?.config
          if (next === undefined || next.action !== "expect-visible") return false
          return (
            next.locator.kind === "role" &&
            next.locator.role === "heading" &&
            next.locator.name === "Payment" &&
            next.locator.exact === true
          )
        }
        settleMock.mockImplementation((targetPage, maxMs, intervalMs) => {
          if (targetPage === page) {
            const latest = liveSteps.at(-1)?.config
            settleCalls.push({
              lastAction: latest?.action ?? "none",
              lastWasContinuer: isLatestClick(latest, "button", "Continuer"),
              lastWasFocusClick:
                isLatestClick(latest, "textbox", "Email") ||
                isLatestClick(latest, "textbox", "Password") ||
                isLatestClick(latest, "textbox", "Notes"),
            })
          }
          return callThrough(targetPage, maxMs, intervalMs)
        })
        try {
          await page.getByLabel("Email").click()
          await page.keyboard.type("ada@acme.test", { delay: 10 })
          await page.getByLabel("Password").click()
          await page.keyboard.type("fixture-pass-2468", { delay: 10 })
          await page.getByLabel("Notes").click()
          await page.keyboard.type("Please hurry", { delay: 10 })
          await page.getByRole("button", { name: "Continuer" }).click()
          await page.getByRole("heading", { name: "Payment" }).waitFor()
          // The new step is shown before its automatic check is delivered;
          // wait for that check itself, then click Pay before recording stops.
          await expect
            .poll(paymentCheckFollowsContinuer, { timeout: CONTACT_CHECK_TIMEOUT_MS, interval: 25 })
            .toBe(true)
          // Only the click that changed the step earns a settle; the three
          // clicks that only focused a field never held the queue to get one.
          expect(settleCalls).toEqual([{ lastAction: "click", lastWasContinuer: true, lastWasFocusClick: false }])
          expect(settleCalls.filter((call) => call.lastWasFocusClick)).toHaveLength(0)
          await page.getByRole("button", { name: "Pay" }).click()
        } finally {
          settleMock.mockImplementation(previousSettle)
        }
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/contact" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Email", exact: true }, value: "ada@acme.test" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Password", exact: true }, value: "{{secrets.UNSET_PASSWORD_1}}" },
        { action: "fill", locator: { kind: "role", role: "textbox", name: "Notes", exact: true }, value: "Please hurry" },
        { action: "click", locator: { kind: "role", role: "button", name: "Continuer", exact: true } },
        { action: "expect-visible", locator: { kind: "role", role: "heading", name: "Payment", exact: true } },
        { action: "click", locator: { kind: "role", role: "button", name: "Pay", exact: true } },
      ])
      expect(await replay(steps, replayContext(env, { UNSET_PASSWORD_1: "fixture-pass-2468" }))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "adds no check while an action that may type the text it would hold is still queued",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/search", async (page) => {
        await page.getByRole("button", { name: "Rechercher" }).click()
        // The page put the cursor in the field: these fills arrive while the
        // click's check would read the status the query appears in.
        await page.keyboard.type("acmecorp", { delay: 10 })
        await page.waitForTimeout(1_500)
      })
      expect(steps.map((step) => step.action)).toEqual(["navigate", "click", "fill"])
      expect(JSON.stringify(steps)).not.toContain("3 results for acmecorp")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "adds no check for a click inside an iframe, whose before-snapshot is another document",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, env } = await recordPage("/frame", async (page, liveSteps) => {
        await page.frameLocator("iframe").getByRole("button", { name: "Ping" }).click()
        // The iframe action reaches the recorder asynchronously; stop only after it arrived, or Stop can win the race.
        await vi.waitFor(
          () => expect(liveSteps.some((step) => step.config.action === "click")).toBe(true),
          { timeout: 5_000 },
        )
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/frame" },
        { action: "click", locator: { kind: "role", role: "button", name: "Ping", exact: true, frame: 'iframe[title="Inner"]' } },
      ])
      expect(await replay(steps, replayContext(env, {}))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it.each(["js", "meta", "form"])(
    "keeps an address the person opened when its page redirects by %s",
    async (kind, context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/choice", async (page, liveSteps) => {
        await page.getByLabel("Country").selectOption("BB")
        await page.waitForTimeout(1_500)
        await page.goto(`${base}/redirect-${kind}`)
        await vi.waitFor(
          () =>
            expect(
              liveSteps.some((step) => step.config.action === "navigate" && step.config.url.endsWith("/other")),
            ).toBe(true),
          { timeout: 3_000 },
        )
      })
      expect(steps).toContainEqual({ action: "navigate", url: "{{env.BASE_URL}}/other" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "drops the slow postback a link click started when a hash changes before or after the request",
    async (context) => {
      if (channel === undefined) context.skip()
      for (const path of ["/slow-post-first#start", "/slow-post-hash#start"]) {
        const { steps } = await recordPage(path, async (page) => {
          const link = await page.locator("#t").boundingBox()
          const heading = await page.getByRole("heading", { name: "Slow post" }).boundingBox()
          if (link === null || heading === null) throw new Error("slow post page has no boxes")
          await page.mouse.click(link.x + 5, link.y + 5)
          await page.waitForTimeout(1_000)
          await page.mouse.click(heading.x + 5, heading.y + 5)
          await page.getByRole("heading", { name: "Slow target" }).waitFor({ timeout: 12_000 })
          await page.waitForTimeout(500)
        })
        expect(steps).not.toContainEqual(
          expect.objectContaining({ action: "navigate", url: expect.stringContaining("/slow-target") }),
        )
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps an address change after a download link",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/download-page", async (page, liveSteps) => {
        const box = await page.locator("#download").boundingBox()
        if (box === null) throw new Error("download link has no box")
        await page.mouse.click(box.x + 5, box.y + 5)
        await page.waitForTimeout(7_000)
        await page.evaluate(() => {
          location.hash = "#/b"
        })
        await vi.waitFor(
          () =>
            expect(
              liveSteps.some((step) => step.config.action === "navigate" && step.config.url.includes("#/b")),
            ).toBe(true),
          { timeout: 3_000 },
        )
      })
      expect(steps.some((step) => step.action === "navigate" && step.url.includes("#/b"))).toBe(true)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps an address changed in place more than a second after a slow page load",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/slow-load-link", async (page, liveSteps) => {
        await page.locator("#slow").click()
        await page.getByRole("heading", { name: "Slow load" }).waitFor({ timeout: 10_000 })
        await page.waitForTimeout(5_500)
        await page.evaluate(() => {
          location.hash = "#/b"
        })
        await vi.waitFor(
          () =>
            expect(
              liveSteps.some((step) => step.config.action === "navigate" && step.config.url.includes("#/b")),
            ).toBe(true),
          { timeout: 5_000 },
        )
      })
      expect(steps).toContainEqual({ action: "navigate", url: "{{env.BASE_URL}}/slow-load#/b" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records a browser reload more than a second after a choice",
    async (context) => {
      if (channel === undefined) context.skip()
      const reloaded = (steps: readonly BrowserNodeData[]): boolean => steps.some((step) => step.action === "navigate" && step.url === "{{env.BASE_URL}}/choice")
      const { steps } = await recordPage("/choice-link", async (page, liveSteps) => {
        await page.locator("#choice").click()
        await page.getByLabel("Country").waitFor({ timeout: 10_000 })
        await page.getByLabel("Country").selectOption("BB")
        await page.waitForTimeout(6_000)
        await page.reload()
        await vi.waitFor(
          () => {
            const configs = liveSteps.map((step) => step.config)
            const selectAt = configs.findIndex((config) => config.action === "select")
            expect(selectAt).toBeGreaterThanOrEqual(0)
            expect(reloaded(configs.slice(selectAt + 1))).toBe(true)
          },
          { timeout: 5_000 },
        )
      })
      const selectAt = steps.findIndex((step) => step.action === "select")
      expect(selectAt).toBeGreaterThanOrEqual(0)
      expect(reloaded(steps.slice(selectAt + 1))).toBe(true)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not let an old navigation mark a later route change as the page's own",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/stale-start", async (page, liveSteps) => {
        await page.getByRole("button", { name: "Go" }).click()
        await page.getByLabel("Choice").waitFor({ timeout: 10_000 })
        await page.getByLabel("Choice").selectOption("BB")
        await vi.waitFor(
          () =>
            expect(
              liveSteps.some((step) => step.config.action === "navigate" && step.config.url.endsWith("/stale/after")),
            ).toBe(true),
          { timeout: 5_000 },
        )
      })
      expect(steps).toContainEqual({ action: "navigate", url: "{{env.BASE_URL}}/stale/after" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "warns once when address changes are dropped on timing alone",
    async (context) => {
      if (channel === undefined) context.skip()
      const { warnings } = await recordPage("/warn", async (page) => {
        await page.getByLabel("Country").selectOption("BB")
        await page.waitForTimeout(600)
        await page.getByLabel("Country").selectOption("AA")
        await page.waitForTimeout(800)
      })
      const warning = "An address opened right after another action was not recorded. If you opened it yourself, add an Open a page step."
      expect(warnings).toEqual([warning])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps an address the person opens more than a second after a choice as a step",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/choice", async (page, liveSteps) => {
        await page.getByLabel("Country").selectOption("BB")
        await page.waitForTimeout(1_500)
        await page.goto(`${base}/other`)
        await vi.waitFor(
          () =>
            expect(
              liveSteps.some((step) => step.config.action === "navigate" && step.config.url.endsWith("/other")),
            ).toBe(true),
          { timeout: 3_000 },
        )
      })
      expect(steps).toContainEqual({
        action: "navigate",
        url: "{{env.BASE_URL}}/other",
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a name that is not ASCII",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps, env } = await recordPage("/unicode", async (page) => {
        await page.getByRole("heading", { name: "Café — Übersicht" }).click()
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/unicode" },
        { action: "click", locator: { kind: "role", role: "heading", name: "Café — Übersicht", exact: true } },
      ])
      expect(await replay(steps, replayContext(env, {}))).toBeUndefined()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a heading with no accessible name as an ambiguous-target gap",
    async (context) => {
      if (channel === undefined) context.skip()
      const { steps } = await recordPage("/nameless", async (page) => {
        await page.locator("h2").click()
      })
      expect(steps).toEqual([
        { action: "navigate", url: "{{env.BASE_URL}}/nameless" },
        {
          action: "needs-review",
          reason: "ambiguous-target",
          locator: { kind: "role", role: "heading" },
          description: "Recorded on match 1 of 1 for this element on the page.",
        },
      ])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records the toolbar's checks and a confirmed dialog, and the steps pass when run",
    async (context) => {
      if (channel === undefined) context.skip()
      const sent: RecordedBrowserStep[] = []
      const warnings: string[] = []
      let next = 0
      const env = { BASE_URL: base }
      const recording = await BrowserRecording.start({
        launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
        startUrl: `${base}/orders`,
        values: { env, secrets: {} },
        takenSecretNames: new Set(),
        newStepId: () => `browser-test-${++next}`,
        listener: { step: (step) => sent.push(step), warning: (message) => warnings.push(message), ended: () => undefined },
        throttleMs: 20,
      })
      const page = recording.page
      if (page === null) throw new Error("no page")
      await page.getByRole("button", { name: "Delete" }).click()
      // The recording clicked OK: the delete went through, as the user meant it to.
      await page.getByText("Order 42 deleted").waitFor()
      await checkWithToolbar(page, "assertingVisibility", page.getByRole("heading", { name: "Orders" }))
      // Playwright writes a bare `internal:role=heading` for a text check when
      // the page holds one heading; the recording adds its accessible name.
      await checkWithToolbar(page, "assertingText", page.getByRole("heading", { name: "Orders" }))
      await checkWithToolbar(page, "assertingText", page.locator("#msg"))
      await checkWithToolbar(page, "assertingValue", page.getByLabel("Reference"))
      await recording.stop()

      const byId = new Map<string, BrowserNodeData>()
      for (const step of sent) byId.set(step.stepId, step.config)
      const steps = [...byId.values()]
      expect(steps.map((step) => step.action)).toEqual([
        "navigate",
        "click",
        "expect-visible",
        "expect-text",
        "expect-text",
        "expect-value",
      ])
      expect(steps[0]).toEqual({ action: "navigate", url: "{{env.BASE_URL}}/orders" })
      expect(steps[1]).toEqual({
        action: "click",
        locator: {
          kind: "role",
          role: "button",
          name: "Delete",
          exact: true,
          within: { kind: "role", role: "listitem", has: [{ text: "Order 42" }] },
        },
        dialog: "accept",
      })
      expect(steps[2]).toMatchObject({ locator: { kind: "role", role: "heading", name: "Orders", exact: true } })
      expect(steps[3]).toEqual({
        action: "expect-text",
        locator: { kind: "role", role: "heading", name: "Orders", exact: true },
        text: "Orders",
        match: "contains",
      })
      expect(steps[4]).toEqual({ action: "expect-text", locator: { kind: "css", value: '[id="msg"]' }, text: "Order 42 deleted", match: "contains" })
      expect(steps[5]).toMatchObject({ locator: { kind: "role", role: "textbox", name: "Reference", exact: true }, value: "ACME-7" })
      expect(warnings).toEqual([expect.stringContaining("The page showed a dialog")])

      expect(await replay(steps, replayContext(env, {}))).toBeUndefined()
      // Cancelling the dialog instead leaves the order, so the text check fails: the dialog field is what made it pass.
      const cancelled = steps.map((step): BrowserNodeData => {
        if (step.action === "click") return { ...step, dialog: "dismiss" }
        return step.action === "expect-text" ? { ...step, timeoutMs: 1_000 } : step
      })
      expect(await replay(cancelled, replayContext(env, {}))).toMatch(
        /locator\('\[id="msg"\]'\) did not contain the expected text/,
      )
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "ends when the user closes the browser",
    async (context) => {
      if (channel === undefined) context.skip()
      let ended = 0
      const recording = await BrowserRecording.start({
        launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
        startUrl: `${base}/login`,
        values: { env: {}, secrets: {} },
        takenSecretNames: new Set(),
        newStepId: () => "only",
        listener: { step: () => undefined, warning: () => undefined, ended: () => ended++ },
      })
      await recording.page?.close()
      await recording.stop()
      expect(ended).toBe(1)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "fails to start, leaving nothing open and telling the listener nothing",
    async (context) => {
      if (channel === undefined) context.skip()
      const sent: RecordedBrowserStep[] = []
      let ended = 0
      await expect(
        BrowserRecording.start({
          launch: { headless: true, ...(channel === undefined ? {} : { channel }) },
          startUrl: "http://127.0.0.1:1/",
          values: { env: {}, secrets: {} },
          takenSecretNames: new Set(),
          newStepId: () => "x",
          listener: { step: (step) => sent.push(step), warning: () => undefined, ended: () => ended++ },
        }),
      ).rejects.toThrow(/^Browser step: the start page could not be opened/)
      // Closing the browser after a failed start must not look like the user ending a recording.
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(ended).toBe(0)
      expect(sent).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records on the page a replay left open, from the user's first action, and owns its browser",
    async (context) => {
      if (channel === undefined) context.skip()
      const session = new BrowserSession({ headless: true, ...(channel === undefined ? {} : { channel }) })
      const ctx = replayContext({}, {})
      // The replayed steps: the second arms a Cancel for a dialog it never opens.
      const replayed: BrowserNodeData[] = [
        { action: "navigate", url: `${base}/orders` },
        { action: "click", locator: { kind: "role", role: "heading", name: "Orders", exact: true }, dialog: "dismiss" },
      ]
      for (const step of replayed) expect((await session.run((pages) => runBrowserStep(pages, step, ctx))).error).toBeUndefined()
      const page = await session.currentPage()
      if (page === null) throw new Error("no page")

      const sent: RecordedBrowserStep[] = []
      const warnings: string[] = []
      let ended = false
      const recording = await BrowserRecording.attach(page, {
        values: { env: {}, secrets: {} },
        takenSecretNames: new Set(),
        newStepId: () => "browser-test-1",
        listener: { step: (step) => sent.push(step), warning: (message) => warnings.push(message), ended: () => (ended = true) },
        throttleMs: 20,
      })
      await page.getByRole("button", { name: "Delete" }).click()
      // The replayed step's Cancel was disarmed, so the recording's OK answered the confirm.
      await page.getByText("Order 42 deleted").waitFor()
      await recording.stop()

      expect(sent.map((step) => step.config).at(-1)).toEqual({
        action: "click",
        locator: {
          kind: "role",
          role: "button",
          name: "Delete",
          exact: true,
          within: { kind: "role", role: "listitem", has: [{ text: "Order 42" }] },
        },
        dialog: "accept",
      })
      expect(new Set(sent.map((step) => step.stepId))).toEqual(new Set(["browser-test-1"]))
      // No popup warning for the page that was already open; only the dialog note.
      expect(warnings).toEqual([expect.stringContaining("The page showed a dialog")])
      expect(ended).toBe(true)
      // Stopping closed the replay's browser: the recording owns it now.
      expect(page.isClosed()).toBe(true)
      await session.close()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
