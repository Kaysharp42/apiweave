import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BrowserLocatorSchema } from "@shared/zod-schemas/BrowserLocatorSchema"
import type { Browser, Page } from "playwright-core"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { launchChannel } from "../launch_channel"
import { buildLocator } from "../locator"
import { BrowserRecording } from "../recording"
import { startFixtureServer, type FixtureServer } from "./support/fixture_server"
import { recordPage } from "./support/loop"
import { waitForRecordingMode } from "./support/recording_mode"

const HIT = (id: string): string => `onclick="window.__hit='${id}'"`
const NO_NAV = `<script>document.addEventListener("click", (event) => { const target = event.target; if (target instanceof Element && target.closest("a")) event.preventDefault() })</script>`

const TABLE = (head: readonly string[] | null, rows: readonly string[]): string =>
  `<!doctype html><meta charset="utf-8"><table>${head === null ? "" : `<thead><tr>${head.map((cell) => `<th>${cell}</th>`).join("")}</tr></thead>`}<tbody>${rows.join("")}</tbody></table>`

const ROW = (id: string, cells: readonly string[]): string =>
  `<tr data-id="${id}">${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`

const BUTTON = (text: string, id: string): string => `<button ${HIT(id)}>${text}</button>`

const LIST = (rows: readonly (readonly [string, readonly string[]])[]): string =>
  `<ul>${rows.map(([id, cells]) => `<li data-id="${id}">${cells.join(" ")}</li>`).join("")}</ul>`

const GRID = (rows: readonly (readonly [string, readonly string[]])[]): string =>
  `<div class="grid">${rows.map(([id, cells]) => `<div class="row" data-id="${id}">${cells.map((cell) => `<div class="cell">${cell}</div>`).join("")}</div>`).join("")}</div>`

const SPAN = (text: string): string => `<span>${text}</span>`

const KEEP_PAGES: readonly { readonly name: string; readonly want: string; readonly sel: string; readonly html: string }[] = [
  {
    name: "button of a page part that holds a table",
    want: "x",
    sel: "[data-id=x] button",
    html: `<main>${["x", "y"].map((id) => `<h2>${id === "x" ? "Basic table" : "Dense table"}</h2><div class=demo data-id=${id}><table><tr><td>1<td>2</tr></table><i>5 min ago</i><button>Copy the source</button></div>`).join("")}</main>`,
  },
  {
    name: "a story's title link beside a passing time",
    want: "x",
    sel: "[data-id=x] a",
    html: `<ul><li data-id=x><a href="#">First story</a> <i>5 min ago</i></li><li data-id=y><a href="#">Second story</a> <i>9 min ago</i></li></ul>`,
  },
  {
    name: "a picture link without a name in a card",
    want: "x",
    sel: "[data-id=x] a",
    html: ["Ann Lee", "Bob Ray"].map((name, index) => `<div class=card data-id=${"xy"[index]}><a href="#">${`<img alt="" src="data:," width=20 height=20>`}</a><b>${name}</b><b>City ${"AB"[index]}</b></div>`).join(""),
  },
  {
    name: "the page's drawing",
    want: "x",
    sel: "canvas",
    html: `<div data-id=x><canvas width=200 height=100></canvas></div>`,
  },
  {
    name: "a picture link in a menu, again below",
    want: "x",
    sel: "nav a",
    html: `<nav aria-label=Main><ul><li data-id=x><a href="/b"><img alt="" src="data:," width=20 height=20></a> <i>5</i></li><li data-id=y><a href="/c"><img alt="" src="data:," width=20 height=20></a> <i>9</i></li></ul></nav><main><a href="/b"><img alt="" src="data:," width=20 height=20></a></main>`,
  },
  {
    name: "two nameless toggles beside their words",
    want: "x",
    sel: "[data-id=x] label",
    html: ["x", "y"].map((id) => `<div data-id=${id}><label><input type=checkbox name="set_${id}x" style="opacity:0"><span style="display:inline-block;width:40px;height:20px"></span></label></div>`).join(""),
  },
]

describe("target identity", () => {
  let channel: BrowserChannel | undefined
  let server: FixtureServer
  let replayBrowser: Browser | undefined

  beforeAll(async () => {
    server = await startFixtureServer()
    channel = await findTestBrowser()
    if (channel === undefined) return
    replayBrowser = await launchChannel(channel, { headless: true })
  }, BROWSER_SEARCH_TIMEOUT_MS)

  afterAll(async () => {
    await replayBrowser?.close().catch(() => undefined)
    await server.close()
  })

  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
    server.reset()
  })

  function testChannel(): BrowserChannel {
    if (channel === undefined) throw new Error("no test browser")
    return channel
  }

  function testReplayBrowser(): Browser {
    if (replayBrowser === undefined) throw new Error("no replay browser")
    return replayBrowser
  }

  async function record(html: string, drive: (page: Page) => Promise<void>, steps = 1): Promise<BrowserNodeData[]> {
    server.reset()
    server.serve("/p", () => html + NO_NAV)
    const recorded = await recordPage(testChannel(), `${server.base}/p`, drive, steps)
    return [...recorded.configs]
  }

  function actionSteps(configs: readonly BrowserNodeData[]): BrowserNodeData[] {
    return configs.filter((config) => config.action !== "navigate" && !config.action.startsWith("expect"))
  }

  function mainStep(configs: readonly BrowserNodeData[]): BrowserNodeData {
    const step = actionSteps(configs)[0]
    if (step === undefined) throw new Error("no recorded action step")
    return step
  }

  async function onPage<T>(html: string, work: (page: Page) => Promise<T>): Promise<T> {
    const page = await testReplayBrowser().newPage()
    try {
      await page.setContent(html, { waitUntil: "load" })
      return await work(page)
    } finally {
      await page.close()
    }
  }

  async function replayClick(html: string, locator: BrowserLocator): Promise<{ count: number; hit: string | null }> {
    return onPage(html, async (page) => {
      await page.evaluate(() => document.addEventListener("click", (event) => { const target = event.target; if (target instanceof Element && target.closest("a")) event.preventDefault() }))
      const target = buildLocator(page, locator, (text) => text)
      const count = await target.count()
      if (count !== 1) return { count, hit: null }
      await target.click({ timeout: 2_000 })
      const hit = await page.evaluate(() => (globalThis as unknown as { __hit?: string | null }).__hit ?? null)
      return { count, hit }
    })
  }

  async function elementId(html: string, locator: BrowserLocator): Promise<{ count: number; id: string | null }> {
    return onPage(html, async (page) => {
      const target = buildLocator(page, locator, (text) => text)
      const count = await target.count()
      if (count !== 1) return { count, id: null }
      const id = await target.evaluate((element) => element.closest("[data-id]")?.getAttribute("data-id") ?? null)
      return { count, id }
    })
  }

  async function chooseElement(html: string, selector: string): Promise<BrowserLocator> {
    server.reset()
    server.serve("/p", () => html)
    const recording = await BrowserRecording.start({
      launch: { headless: true, channel: testChannel() },
      startUrl: `${server.base}/p`,
      values: { env: {}, secrets: {} },
      takenSecretNames: new Set<string>(),
      newStepId: () => "choose-1",
      listener: { step: () => undefined, warning: () => undefined, ended: () => undefined },
      throttleMs: 20,
    })
    try {
      const page = recording.page
      if (page === null) throw new Error("no page")
      await waitForRecordingMode(page, 5_000)
      await page.waitForFunction(() => typeof (globalThis as unknown as { playwright?: { generateLocator?: unknown } }).playwright?.generateLocator === "function")
      const answer = await page.evaluate(({ wanted, key }) => {
        const element = document.querySelector(wanted)
        const picker = (globalThis as unknown as Record<symbol, ((element: Element) => unknown) | undefined>)[Symbol.for(key)]
        if (element === null || typeof picker !== "function") return null
        return (picker(element) as { target: unknown }).target
      }, { wanted: selector, key: "apiweave.recording.targetIdentity" })
      return BrowserLocatorSchema.parse(answer)
    } finally {
      await recording.stop()
    }
  }

  it(
    "finds a row after a running number column gets a new row on top",
    async () => {
      const before = TABLE(
        ["No.", "Customer", "Total", ""],
        [
          ROW("bob", ["1", "Bob Ray", "10.00", BUTTON("Edit", "bob")]),
          ROW("ann", ["2", "Ann Lee", "20.00", BUTTON("Edit", "ann")]),
          ROW("cy", ["3", "Cy Fox", "30.00", BUTTON("Edit", "cy")]),
        ],
      )
      const after = TABLE(
        ["No.", "Customer", "Total", ""],
        [
          ROW("new", ["1", "Dan Oak", "5.00", BUTTON("Edit", "new")]),
          ROW("bob", ["2", "Bob Ray", "10.00", BUTTON("Edit", "bob")]),
          ROW("ann", ["3", "Ann Lee", "20.00", BUTTON("Edit", "ann")]),
          ROW("cy", ["4", "Cy Fox", "30.00", BUTTON("Edit", "cy")]),
        ],
      )
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="ann"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(await replayClick(after, step.locator)).toEqual({ count: 1, hit: "ann" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find the next order of the same customer when only the customer number and name match",
    async () => {
      const before = TABLE(
        ["Customer no.", "Customer", "Total", ""],
        [
          ROW("x", ["C-100", "Ann Lee", "10.00", BUTTON("Pay", "x")]),
          ROW("y", ["C-200", "Bob Ray", "20.00", BUTTON("Pay", "y")]),
        ],
      )
      const after = TABLE(
        ["Customer no.", "Customer", "Total", ""],
        [
          ROW("z", ["C-100", "Ann Lee", "15.00", BUTTON("Pay", "z")]),
          ROW("y", ["C-200", "Bob Ray", "20.00", BUTTON("Pay", "y")]),
        ],
      )
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("10.00")
      expect(await replayClick(after, step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find the same name and city on another date",
    async () => {
      const before = TABLE(
        ["Customer", "City", "Date", ""],
        [
          ROW("x", ["Ann Lee", "Berlin", "12 Dec 2026", BUTTON("Cancel", "x")]),
          ROW("y", ["Bob Ray", "Paris", "13 Dec 2026", BUTTON("Cancel", "y")]),
        ],
      )
      const after = TABLE(
        ["Customer", "City", "Date", ""],
        [
          ROW("z", ["Ann Lee", "Berlin", "20 Dec 2026", BUTTON("Cancel", "z")]),
          ROW("y", ["Bob Ray", "Paris", "13 Dec 2026", BUTTON("Cancel", "y")]),
        ],
      )
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("12 Dec 2026")
      expect(await replayClick(after, step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a gap for a name beside only a passing time",
    async () => {
      const html = LIST([
        ["x", [SPAN("Ann Lee"), SPAN("5 min ago"), BUTTON("Reply", "x")]],
        ["y", [SPAN("Bob Ray"), SPAN("1 hour ago"), BUTTON("Reply", "y")]],
      ])
      const step = mainStep(await record(html, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a one-item list when another item is there the next day",
    async () => {
      const before = `<ul><li data-id="A02">${SPAN("Order A02")} ${BUTTON("Approve", "A02")}</li></ul>`
      const after = `<ul><li data-id="A07">${SPAN("Order A07")} ${BUTTON("Approve", "A07")}</li></ul>`
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="A02"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("Order A02")
      expect(await replayClick(after, step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a single table row without a header when another row is there later",
    async () => {
      const before = TABLE(null, [ROW("A02", ["Order A02", "Ann Lee", BUTTON("Approve", "A02")])])
      const after = TABLE(null, [ROW("A07", ["Order A07", "Bob Ray", BUTTON("Approve", "A07")])])
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="A02"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(await replayClick(after, step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a button in a dialog reopened for another record with the same title",
    async () => {
      const dialog = (id: string, name: string): string =>
        `<!doctype html><meta charset="utf-8"><dialog open data-id="${id}"><h2>Delete user?</h2><p>${name} will be removed.</p>${BUTTON("Delete", id)}</dialog>`
      const step = mainStep(await record(dialog("x", "Ann Lee"), async (page) => { await page.getByRole("button", { name: "Delete" }).click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("Ann Lee")
      expect(await replayClick(dialog("y", "Bob Ray"), step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "finds the same button when the heading, count, amount, date or badge around it changed",
    async () => {
      const part = (heading: string): string => `<main><h1>Plan</h1><div data-id="x"><h2>${heading}</h2>${BUTTON("Next", "x")}</div></main>`
      const box = (tag: string, title: string, text: string): string => `<${tag} data-id="x"><h2>${title}</h2><p>${text}</p>${BUTTON("Go on", "x")}</${tag.split(" ")[0]!}>`
      const cards = (badge: string, rating: string): string =>
        [["x", "Blue mug", badge, rating], ["y", "Red mug", "", "(7)"]].map(([id, name, extra, count]) => `<div class="card" data-id="${id!}">${extra!}<h3>${name!}</h3><p>${count!}</p>${BUTTON("Buy", id!)}</div>`).join("")
      const pages: readonly (readonly [string, string, string])[] = [
        ["month in a heading", part("December 2026"), part("January 2027")],
        ["greeting in a heading", part("Good morning, Ann"), part("Good evening, Ann")],
        ["amount in a lone card", box('div class="card"', "Order summary", "24.00 EUR"), box('div class="card"', "Order summary", "29.00 EUR")],
        ["time in a dialog", box("dialog open", "Session expires", "At 10:15"), box("dialog open", "Session expires", "At 11:40")],
        ["a version number beside an own number", TABLE(["Invoice", "Tool", ""], [ROW("x", ["INV-7", "3.14.2", BUTTON("Go on", "x")])]), TABLE(["Invoice", "Tool", ""], [ROW("x", ["INV-7", "3.14.3", BUTTON("Go on", "x")])])],
        ["a rating and hours beside an own number", TABLE(["SKU", "Rating", "Hours", ""], [ROW("x", ["K-100", "4.5", "1.5", BUTTON("Go on", "x")])]), TABLE(["SKU", "Rating", "Hours", ""], [ROW("x", ["K-100", "4.6", "2.5", BUTTON("Go on", "x")])])],
        ["count in a dialog", box("dialog open", "Delete items", "3 items will be deleted."), box("dialog open", "Delete items", "5 items will be deleted.")],
        ["badge and count of a card", cards("", "(128)"), cards("<b>New</b>", "(131)")],
      ]
      for (const [name, before, after] of pages) {
        const step = mainStep(await record(`<!doctype html><meta charset="utf-8">${before}`, async (page) => { await page.locator('[data-id="x"] button').click() }))
        expect(step.action, name).toBe("click")
        if (step.action !== "click") return
        expect(await replayClick(after, step.locator), name).toEqual({ count: 1, hit: "x" })
      }
    },
    BROWSER_TEST_TIMEOUT_MS * 2,
  )

  it(
    "does not find another record that shares a number, a role or a place on the page",
    async () => {
      const rows = (head: readonly string[], ...cells: readonly (readonly string[])[]): string => TABLE([...head, ""], cells.map((of, index) => ROW("xyz"[index]!, [...of, BUTTON("Delete", "xyz"[index]!)])))
      const card = (name: string): string => `<h1>Today</h1><div class="card" data-id="x"><h3>${name}</h3><p>10:30</p>${BUTTON("Start", "x")}</div>`
      const pages: readonly (readonly [string, string, string])[] = [
        ["a second payment of one invoice", rows(["Paid on", "Invoice"], ["3 Dec 2026", "INV-7"], ["4 Dec 2026", "INV-8"]), rows(["Paid on", "Invoice"], ["9 Dec 2026", "INV-7"], ["4 Dec 2026", "INV-8"])],
        ["a short date", rows(["Paid on", "Invoice"], ["3 Dec", "INV-7"], ["4 Dec", "INV-8"]), rows(["Paid on", "Invoice"], ["9 Dec", "INV-7"], ["4 Dec", "INV-8"])],
        ...["03.12.24", "24.12.", "24.12", "3/12"].map((date) => [`a second payment dated ${date}`, rows(["Paid on", "Invoice"], [date, "INV-7"], ["4 Dec", "INV-8"]), rows(["Paid on", "Invoice"], ["9 Dec", "INV-7"], ["4 Dec", "INV-8"])] as const),
        ["a date written after a word", rows(["Payment", "Customer", "Invoice"], ["Paid 03/12/26", "Ann Lee", "INV-7"], ["Paid 03/12/26", "Bob Ray", "INV-8"]), rows(["Payment", "Customer", "Invoice"], ["Paid 09/12/26", "Ann Lee", "INV-7"], ["Paid 03/12/26", "Bob Ray", "INV-8"])],
        ["the same role in another team", rows(["Team", "Role"], ["Sales", "Manager"], ["Sales", "Assistant"]), rows(["Team", "Role"], ["HR", "Manager"], ["HR", "Assistant"])],
        ["the only card, of another person", card("Ann Lee"), card("Bob Ray")],
      ]
      for (const [name, before, after] of pages) {
        const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="x"] button').click() }))
        expect(step.action, name).toBe("click")
        if (step.action !== "click") return
        expect(await replayClick(before, step.locator), name).toEqual({ count: 1, hit: "x" })
        expect(await replayClick(after, step.locator), name).toEqual({ count: 0, hit: null })
      }
    },
    BROWSER_TEST_TIMEOUT_MS * 2,
  )

  it(
    "tells nameless buttons in a toolbar apart by their picture",
    async () => {
      const icons = [
        `<img alt="" src="/img/open.gif" width=16 height=16>`,
        `<svg width=16 height=16><use href="/sprite.svg#trash"/></svg>`,
        `<i class="fa fa-print">&nbsp;</i>`,
        `<svg width=16 height=16><path d="M1 1h10v10z"/></svg>`,
        `<svg width=16 height=16><path d="M3 3l8 8z"/></svg>`,
      ]
      const toolbar = (order: readonly number[]): string => `<!doctype html><meta charset="utf-8"><div>${order.map((index) => `<span data-id="${index}"><button>${icons[index]!}</button></span>`).join("")}</div>`
      for (const index of icons.keys()) {
        const locator = await chooseElement(toolbar([0, 1, 2, 3, 4]), `[data-id="${index}"] button`)
        expect(await elementId(toolbar([4, 3, 2, 1, 0]), locator)).toEqual({ count: 1, id: String(index) })
      }
    },
    BROWSER_TEST_TIMEOUT_MS * 2,
  )

  it(
    "finds the button beside a list's count after the count changed",
    async () => {
      const bar = (count: string): string =>
        `<!doctype html><meta charset="utf-8"><div class="flex"><span>Filters</span><button>Clear</button></div><div class="flex" data-id="x"><span>${count}</span>${BUTTON("Add", "x")}</div>`
      const counts: readonly (readonly [string, string])[] = [
        ["1 - 10 sur 312", "1 - 10 sur 313"],
        ["Showing <b>1</b> to <b>10</b> of <b>312</b> entries", "Showing <b>1</b> to <b>10</b> of <b>1,313</b> entries"],
        ["Page 1 of 32", "Page 1 of 33"],
      ]
      for (const [before, after] of counts) {
        const step = mainStep(await record(bar(before), async (page) => { await page.locator('[data-id="x"] button').click() }))
        expect(step.action, before).toBe("click")
        if (step.action !== "click") return
        expect(await replayClick(bar(after), step.locator), before).toEqual({ count: 1, hit: "x" })
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "finds a dropdown's nameless button by the field it belongs to, whatever is chosen in it",
    async () => {
      const select = (name: string): string => `<select name="${name}" aria-hidden="true" tabindex="-1" style="position:absolute;opacity:0;width:1px"><option>Lexus</option></select>`
      const beside = (name: string, chosen: string): string => `<div class="field"><button type="button" ${HIT(name)}><span>${chosen}</span></button>${select(name)}</div>`
      const around = (name: string, chosen: string): string => `<div class="field"><button type="button" ${HIT(name)}><i>${chosen}</i>${select(name)}</button></div>`
      for (const field of [beside, around]) {
        const form = (order: readonly string[], chosen: string): string => `<!doctype html><meta charset="utf-8"><form>${order.map((name) => field(name, chosen)).join("")}</form>`
        const step = mainStep(await record(form(["brand", "model", "trim"], "Choose"), async (page) => { await page.locator("button").nth(1).click() }))
        expect(step.action).toBe("click")
        if (step.action !== "click") return
        expect(await replayClick(form(["trim", "model", "brand"], "Lexus"), step.locator)).toEqual({ count: 1, hit: "model" })
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "says which look-alike a gap was recorded on, and nothing that stands beside a secret",
    async () => {
      const boxes = (first: string, second: string): string => `<!doctype html><meta charset="utf-8"><div><p><input type=checkbox></p><b>${first}</b><p><input type=checkbox></p><b>${second}</b></div>`
      const tick = async (page: Page): Promise<void> => { await page.locator("input").nth(1).click() }
      const step = mainStep(await record(boxes("Billing", "Delivery"), tick))
      expect(step).toMatchObject({ action: "needs-review", reason: "ambiguous-target", description: 'Recorded on match 2 of 2 for this element on the page, near "Billing".' })
      const secret = mainStep(await record(boxes("Password", "correct-horse"), tick))
      expect(secret).toMatchObject({ action: "needs-review", description: "Recorded on match 2 of 2 for this element on the page." })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not let the page add or change what a step acts on",
    async () => {
      const forged = `{ target: { kind: "css", value: "li:first-child button" }, completesClick: true, field: "forged" }`
      const key = `Symbol.for("apiweave.recording.actionTarget")`
      const attacks = [
        `window[${key}] = () => (${forged})`,
        `try { Object.defineProperty(window, ${key}, { value: () => (${forged}) }) } catch {}`,
        `const mine = Symbol(); const real = Symbol.for; window[mine] = () => (${forged}); Symbol.for = (name) => (name === "apiweave.recording.actionTarget" ? mine : real(name))`,
        `const original = window.__pw_recorderRecordAction; window.__pw_recorderRecordAction = (action, ...rest) => original({ ...action, ...${forged} }, ...rest)`,
      ]
      for (const attack of attacks) {
        const html = `${LIST([["a", [SPAN("Order A01"), BUTTON("Edit", "a")]], ["b", [SPAN("Order A02"), BUTTON("Edit", "b")]]])}<script>${attack}</script>`
        const step = mainStep(await record(html, async (page) => { await page.locator('[data-id="b"] button').click() }))
        expect(JSON.stringify(step), attack).toContain("Order A02")
        expect(JSON.stringify(step), attack).not.toContain("first-child")
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a button in a div tab after its hidden copy is shown",
    async () => {
      const tabs = (hidden: "one" | "two"): string =>
        `<!doctype html><meta charset="utf-8"><div><a href="#">Billing</a><a href="#">Shipping</a></div><div class=tab data-id=one${hidden === "one" ? ' style="display:none"' : ""}><p>Billing address</p>${BUTTON("Save", "one")}</div><div class=tab data-id=two${hidden === "two" ? ' style="display:none"' : ""}><p>Shipping address</p>${BUTTON("Save", "two")}</div>`
      const before = tabs("two")
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="one"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(await replayClick(tabs("one"), step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a tab panel's button when another tab panel is shown without it",
    async () => {
      const panels = (selected: "t1" | "t2", id: string): string =>
        `<!doctype html><meta charset="utf-8"><div role=tablist><button role=tab id=t1>Billing</button><button role=tab id=t2>Shipping</button></div><div role=tabpanel aria-labelledby=${selected} data-id=${id}><label>Street <input></label>${BUTTON("Save", id)}</div>`
      const before = panels("t1", "x")
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(step.locator).toMatchObject({ kind: "role", role: "button", name: "Save", exact: true })
      expect(JSON.stringify(step.locator)).toContain("tabpanel")
      expect(await replayClick(panels("t2", "y"), step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find a div row when the same text is in another part of the row",
    async () => {
      const before = GRID([
        ["A01", ["A01", "-", BUTTON("Cancel", "A01")]],
        ["A02", ["A02", "-", BUTTON("Cancel", "A02")]],
        ["A03", ["A03", "-", BUTTON("Cancel", "A03")]],
      ])
      const after = GRID([
        ["A01", ["A01", "-", BUTTON("Cancel", "A01")]],
        ["A03", ["A03", "A02", BUTTON("Cancel", "A03")]],
      ])
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="A02"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(await replayClick(after, step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not find Reports under another tree branch",
    async () => {
      const tree = (branch: "sales" | "hr"): string =>
        branch === "sales"
          ? `<!doctype html><meta charset="utf-8"><ul role=tree><li role=treeitem data-id=s><span>Sales</span><ul role=group><li role=treeitem data-id=sr><span>Reports</span></li><li role=treeitem data-id=sf><span>Forecast</span></li></ul></li><li role=treeitem data-id=h><span>HR</span></li></ul>`
          : `<!doctype html><meta charset="utf-8"><ul role=tree><li role=treeitem data-id=s><span>Sales</span></li><li role=treeitem data-id=h><span>HR</span><ul role=group><li role=treeitem data-id=hr><span>Reports</span></li><li role=treeitem data-id=hp><span>Payroll</span></li></ul></li></ul>`
      const before = tree("sales")
      const step = mainStep(await record(before, async (page) => { await page.locator("[data-id=sr] > span").click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("Sales")
      expect(await replayClick(tree("hr"), step.locator)).toEqual({ count: 0, hit: null })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps a link in a label and its tick as two steps, and a plain label text as one tick",
    async () => {
      const linked = await record(
        `<!doctype html><meta charset="utf-8"><label id=l><input type=checkbox id=c> I accept the <a id=t href="#x">terms</a></label>`,
        async (page) => {
          await page.locator("#t").click()
          await page.locator("#c").click()
        },
        2,
      )
      expect(actionSteps(linked).map((step) => step.action)).toEqual(["click", "check"])

      const plain = await record(
        `<!doctype html><meta charset="utf-8"><label id=l><input type=checkbox id=c> I accept the <b id=t>rules</b></label>`,
        async (page) => {
          await page.locator("#t").click()
        },
        1,
      )
      expect(actionSteps(plain).map((step) => step.action)).toEqual(["check"])

      // A help sign in the label: one click opens the help and also ticks the box.
      const both = await record(
        `<!doctype html><meta charset="utf-8"><label><input type=checkbox> I accept the rules <span id=t role=button onclick="window.__hit='help'">help</span></label>`,
        async (page) => {
          await page.locator("#t").click()
        },
        2,
      )
      expect(actionSteps(both).map((step) => step.action)).toEqual(["click", "check"])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps typing in a field, another frame's field and the first field as three fills",
    async (context) => {
      if (channel === "firefox") context.skip("Firefox cannot move typing into a frame from script, so this case does not arise there")
      const html = `<!doctype html><meta charset="utf-8"><label>A <input id=a></label><iframe name=f srcdoc="<label>B <input></label>"></iframe>`
      const steps = actionSteps(
        await record(
          html,
          async (page) => {
            await page.locator("#a").click()
            await page.keyboard.type("12")
            await page.frames()[1]!.locator("input").evaluate((element) => (element as HTMLInputElement).focus())
            await page.keyboard.type("34")
            await page.locator("#a").evaluate((element) => (element as HTMLInputElement).focus())
            await page.keyboard.type("56")
          },
          3,
        ),
      )
      expect(steps.map((step) => step.action)).toEqual(["fill", "fill", "fill"])
      const values = steps.map((step) => (step.action === "fill" ? step.value : ""))
      expect(values.slice(0, 2)).toEqual(["12", "34"])
      expect(values[2]).toMatch(/56$/)
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a gap and stores nothing for a key, a code and an invite link, and keeps a commit hash",
    async () => {
      const keyPage = TABLE(
        ["Key", "Status", ""],
        [
          ROW("k1", ["sk_live_9aZ81kQx72Lm", "Active", BUTTON("Copy", "k1")]),
          ROW("k2", ["sk_live_7bY61jRw03Nn", "Active", BUTTON("Copy", "k2")]),
        ],
      )
      const keyStep = mainStep(await record(keyPage, async (page) => { await page.locator("button").first().click() }))
      expect(keyStep).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
      expect(JSON.stringify(keyStep)).not.toContain("sk_live")

      const codePage = `<ul><li data-id="c1">${SPAN("Recovery code 483920")} ${BUTTON("Copy", "c1")}</li><li data-id="c2">${SPAN("Recovery code 772113")} ${BUTTON("Copy", "c2")}</li></ul>`
      const codeStep = mainStep(await record(codePage, async (page) => { await page.locator("button").first().click() }))
      expect(codeStep).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
      expect(JSON.stringify(codeStep)).not.toContain("483920")

      const invitePage = `<!doctype html><meta charset="utf-8"><a href="/invite/qhxvbnmtrwzkdpfs"><img alt="" src="data:," width=20 height=20></a><a href="/x"><img alt="" src="data:," width=20 height=20></a>`
      const inviteStep = mainStep(await record(invitePage, async (page) => { await page.locator("a").first().click() }))
      expect(inviteStep).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
      expect(JSON.stringify(inviteStep)).not.toContain("qhxv")

      const secrets: readonly (readonly [string, string])[] = [
        [LIST([["a", [SPAN("Ann Lee"), SPAN("Temporary password: Kx7!mPq2"), BUTTON("Copy", "a")]], ["b", [SPAN("Bob Ray"), SPAN("Temporary password: Zt4!wRe9"), BUTTON("Copy", "b")]]]), "Kx7"],
        [LIST([["a", [SPAN("GitHub"), SPAN("k7f2-99ab-x31d"), BUTTON("Copy", "a")]], ["b", [SPAN("Mail"), SPAN("p8q1-22cd-z90e"), BUTTON("Copy", "b")]]]), "k7f2"],
        [TABLE(["Benutzer", "Kennwort", ""], [ROW("a", ["Ann", "Sommer-Sonne", BUTTON("Copy", "a")]), ROW("b", ["Bob", "Winter-Wind", BUTTON("Copy", "b")])]), "Sommer"],
        [TABLE(["Account", "Code", ""], [ROW("a", ["Mail", "483920", BUTTON("Copy", "a")]), ROW("b", ["Bank", "771045", BUTTON("Copy", "b")])]), "483920"],
        [`${BUTTON("Copy code 483920", "a")}${BUTTON("x", "b")}`, "483920"],
        [`<a href="/s/Zk4pQ9">Open</a><a href="/x">Open</a>`, "Zk4pQ9"],
        [`<a href="/d/qhxvbnmtrwzkdpfs">Open</a><a href="/x">Open</a>`, "qhxvb"],
        [`<button id="tok_9aZ81kQx72Lm">Go</button><button>Go</button>`, "9aZ81"],
        [TABLE(["Name", "Address", ""], [ROW("a", ["Main", "postgres://app:swordfish@db.test/main", BUTTON("Copy", "a")]), ROW("b", ["Old", "-", BUTTON("Copy", "b")])]), "swordfish"],
        [LIST([["a", [SPAN("Mirror"), SPAN("https://ann:bluebird@host.test/"), BUTTON("Copy", "a")]], ["b", [SPAN("Docs"), SPAN("-"), BUTTON("Copy", "b")]]]), "bluebird"],
        [TABLE(null, [ROW("a", ["Administrator password", "correct-horse-battery", BUTTON("Copy", "a")]), ROW("b", ["Host", "db.test", BUTTON("Copy", "b")])]), "correct-horse"],
        [LIST([["a", [SPAN("Shop"), SPAN("Client secret:"), SPAN("orange-violin-river"), BUTTON("Copy", "a")]], ["b", [SPAN("Blog"), SPAN("Client secret:"), SPAN("purple-cello-lake"), BUTTON("Copy", "b")]]]), "orange-violin"],
      ]
      for (const [html, secret] of secrets) {
        const step = mainStep(await record(html, async (page) => { await page.locator("button, a").first().click() }))
        expect(JSON.stringify(step), html).not.toContain(secret)
      }

      const commitPage = TABLE(
        ["Commit", "Text", ""],
        [
          ROW("c1", ["499b11e315", "Fix the build", BUTTON("Copy", "c1")]),
          ROW("c2", ["5ee1c78d5b", "Add a page", BUTTON("Copy", "c2")]),
        ],
      )
      const commitStep = mainStep(await record(commitPage, async (page) => { await page.locator("button").first().click() }))
      expect(commitStep.action).toBe("click")
      if (commitStep.action !== "click") return
      expect(JSON.stringify(commitStep.locator)).toContain("499b11e315")

    },
    BROWSER_TEST_TIMEOUT_MS * 2,
  )

  it(
    "saves a gap when the name after a secret word is left out, unless a date tells the record apart",
    async () => {
      const named: readonly (readonly [readonly string[], readonly string[], readonly string[]])[] = [
        [["Kind", "Name"], ["Secret", "tls-cert"], ["ConfigMap", "app-env"]],
        [["Request", "User"], ["Reset password", "ann.lee"], ["New laptop", "cat.poe"]],
      ]
      for (const [head, first, second] of named) {
        const page = TABLE([...head, ""], [ROW("a", [...first, BUTTON("Delete", "a")]), ROW("b", [...second, BUTTON("Delete", "b")])])
        const step = mainStep(await record(page, async (shown) => { await shown.locator("button").first().click() }))
        expect(step, first[0]).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
      }
      // A date beside it tells the record apart.
      const audit = TABLE(["Time", "Event", "User", ""], [ROW("a", ["10:15", "Changed password", "ann.lee", BUTTON("Details", "a")]), ROW("b", ["11:20", "Signed in", "cat.poe", BUTTON("Details", "b")])])
      const auditStep = mainStep(await record(audit, async (page) => { await page.locator("button").first().click() }))
      expect(auditStep.action).toBe("click")
      if (auditStep.action !== "click") return
      expect(JSON.stringify(auditStep.locator)).toContain("10:15")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "tells jobs apart by their UUID, and saves a gap for a row known only by a serial",
    async () => {
      const jobs = (...rows: readonly (readonly [string, string, string])[]): string =>
        TABLE(["ID", "Kind", ""], rows.map(([row, id, kind]) => ROW(row, [id, kind, BUTTON("Cancel", row)])))
      const before = jobs(["x", "3f2b8c1e-7a4d-4e21-9b0c-5d6f7a8b9c0d", "Import"], ["y", "9d1e4f7a-2c3b-4a58-8e07-6b9f0d3c5e21", "Export"])
      const step = mainStep(await record(before, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(await replayClick(before, step.locator)).toEqual({ count: 1, hit: "x" })
      expect(await replayClick(jobs(["z", "b7a90c52-11de-4f36-a5c8-07e2d49b6f18", "Import"], ["y", "9d1e4f7a-2c3b-4a58-8e07-6b9f0d3c5e21", "Export"]), step.locator)).toEqual({ count: 0, hit: null })

      const devices = TABLE(["Device", "Serial", ""], [ROW("x", ["Router", "4F7K-92QX", BUTTON("Reset", "x")]), ROW("y", ["Switch", "8H2M-55LP", BUTTON("Reset", "y")])])
      const gap = mainStep(await record(devices, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(gap).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a gap for a vote button showing only a number, and finds a calendar day link",
    async () => {
      const votePage = LIST([
        ["x", [SPAN("5 min ago"), BUTTON("5", "x")]],
        ["y", [SPAN("1 hour ago"), BUTTON("7", "y")]],
      ])
      const voteStep = mainStep(await record(votePage, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(voteStep).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })

      const calendar = (day: "14" | "13"): string =>
        day === "14"
          ? `<!doctype html><meta charset="utf-8"><table data-id=dec><tr><td><a href="#">14</a></td><td><a href="#" class=x ${HIT("15")}>15</a></td><td><a href="#">16</a></td></tr><tr><td><a href="#">21</a></td><td><a href="#">22</a></td><td><a href="#">23</a></td></tr></table>`
          : `<!doctype html><meta charset="utf-8"><table data-id=dec><tr><td><a href="#">13</a></td><td><a href="#">14</a></td><td><a href="#" ${HIT("15")}>15</a></td></tr><tr><td><a href="#">20</a></td><td><a href="#">21</a></td><td><a href="#">22</a></td></tr></table>`
      const calendarStep = mainStep(await record(calendar("14"), async (page) => { await page.locator("a.x").click() }))
      expect(calendarStep.action).toBe("click")
      if (calendarStep.action !== "click") return
      expect(await replayClick(calendar("13"), calendarStep.locator)).toEqual({ count: 1, hit: "15" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "saves a gap for a button whose name comes from the style sheet",
    async () => {
      const html = `<!doctype html><meta charset="utf-8"><style>button::before{content:attr(data-tip)}</style><p data-id="x"><button data-tip="Issues " ${HIT("x")}>2</button></p><p data-id="y"><button data-tip="Issues " ${HIT("y")}>2</button></p>`
      const step = mainStep(await record(html, async (page) => { await page.locator('[data-id="x"] button').click() }))
      expect(step).toMatchObject({ action: "needs-review", reason: "ambiguous-target" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "finds the same link in the header and footer by its landmark",
    async () => {
      const pageFor = (text: string): string =>
        `<!doctype html><meta charset="utf-8"><header data-id="x"><a href="/help" ${HIT("x")}>Help</a></header><main><p>${text}</p></main><footer data-id="y"><a href="/help" ${HIT("y")}>Help</a></footer>`
      const before = pageFor("Text")
      const step = mainStep(await record(before, async (page) => { await page.locator("header a").click() }))
      expect(step.action).toBe("click")
      if (step.action !== "click") return
      expect(JSON.stringify(step.locator)).toContain("header")
      expect(await replayClick(pageFor("Other"), step.locator)).toEqual({ count: 1, hit: "x" })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the six chooser parts that no before-and-after pair needs",
    async () => {
      for (const keep of KEEP_PAGES) {
        const locator = await chooseElement(`<!doctype html><meta charset="utf-8">${keep.html}`, keep.sel)
        expect(await elementId(keep.html, locator), keep.name).toEqual({ count: 1, id: keep.want })
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "does not locate a text check by the text it checks",
    async () => {
      const configs = await record(`<!doctype html><meta charset="utf-8"><h2 id="heading">Total</h2>`, async (page) => {
        await page.evaluate((next) => (window as unknown as { __pw_recorderSetMode?: (mode: string) => void }).__pw_recorderSetMode?.(next), "assertingText")
        await page.waitForTimeout(150)
        await page.locator("#heading").click()
        await page.waitForTimeout(250)
        await page.keyboard.press("Control+Enter")
        await page.waitForTimeout(250)
        await page.evaluate((next) => (window as unknown as { __pw_recorderSetMode?: (mode: string) => void }).__pw_recorderSetMode?.(next), "recording")
      })
      const check = configs.find((config) => config.action === "expect-text")
      expect(check).toBeDefined()
      if (check === undefined || check.action !== "expect-text") return
      expect(check.locator).toEqual({ kind: "css", value: '[id="heading"]' })
      expect(JSON.stringify(check.locator)).not.toContain("Total")
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
