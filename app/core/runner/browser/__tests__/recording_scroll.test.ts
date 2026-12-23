// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording } from "../recording"
import { BrowserSession } from "../session"
import { runBrowserStep, type BrowserStepContext } from "../step"
import { waitForRecordingMode } from "./support/recording_mode"

type ClickConfig = Extract<BrowserNodeData, { action: "click" }>
type FillConfig = Extract<BrowserNodeData, { action: "fill" }>

const ps = (count: number, label = "Field"): string =>
  Array.from(
    { length: count },
    (_, index) => `<p style="height:30px;margin:6px 0"><label>${label} ${index} <input></label></p>`,
  ).join("")

const drop = (id: string, count = 4): string =>
  `<button id=${id} data-testid=${id}>Pick ${id}</button><div id=${id}h style="position:relative"></div><script>{
    const button = document.getElementById("${id}")
    const holder = document.getElementById("${id}h")
    let list = null
    const close = (event) => {
      if (list && !(event && list.contains(event.target))) { list.remove(); list = null }
    }
    document.addEventListener("scroll", close, true)
    button.onclick = () => {
      list = document.createElement("div")
      list.setAttribute("role", "listbox")
      list.style.cssText = "position:absolute;z-index:9;background:#fff;height:130px;overflow:auto;border:1px solid"
      for (let index = 0; index < ${count}; index += 1) {
        const option = document.createElement("div")
        option.setAttribute("role", "option")
        option.style.height = "30px"
        option.textContent = "${id} option " + index
        option.onclick = () => { button.textContent = option.textContent; close(); picked.textContent += option.textContent + ";" }
        list.append(option)
      }
      holder.append(list)
    }
  }</script>`

/** A fixed header that gets lower once the page is scrolled; its menu is drawn in the body and closes on scroll. */
const HEADER_MENU = `<!doctype html><body style="margin:8px"><p id=picked data-testid=picked style="position:fixed;right:0;top:0"></p>
<div id=header style="position:fixed;top:0;left:0;right:0;height:74px;background:#eee"><button id=m data-testid=m style="margin-top:34px">Account</button></div>${ps(60)}<script>
    let menu = null
    const close = () => { menu?.remove(); menu = null }
    addEventListener("scroll", () => {
      close()
      header.style.height = scrollY > 50 ? "50px" : "74px"
      m.style.marginTop = scrollY > 50 ? "10px" : "34px"
    })
    m.onclick = () => {
      menu = document.createElement("div")
      menu.style.cssText = "position:absolute;background:#fff;left:20px;top:" + (scrollY + m.getBoundingClientRect().bottom + 4) + "px"
      menu.innerHTML = "<button id=s>Settings</button>"
      menu.firstChild.onclick = () => { picked.textContent = "Settings"; close() }
      document.body.append(menu)
    }
  </script></body>`

const PAGES: Readonly<Record<string, string>> = {
  "/header": HEADER_MENU,
  "/two": `<!doctype html><body style="margin:8px"><p id=picked data-testid=picked style="position:fixed;right:0;top:0"></p><div id=box style="height:420px;width:500px;overflow:auto">${ps(30)}${drop("first")}${ps(3, "Mid")}${drop("second")}${ps(12, "After")}</div></body>`,
  "/marks": `<!doctype html><body style="margin:8px"><button id=top data-testid=top>Top</button><div id=box style="height:400px;width:500px;overflow:auto">${ps(20)}<button id=t data-testid=t>Target</button><input id=i data-testid=i>${ps(20)}</div></body>`,
  "/field": `<!doctype html><body style="margin:8px"><div id=box style="height:400px;width:500px;overflow:auto">${ps(20)}<label for=i>Field <input id=i data-testid=i></label>${ps(20)}</div></body>`,
  "/hint": `<!doctype html><body style="margin:8px"><p id=picked data-testid=picked style="position:fixed;right:0;top:0"></p><div style="height:4px"></div><div id=box style="height:420px;width:500px;overflow:auto;position:relative;overflow-anchor:none">${ps(10)}<p id=hint style="margin:0;height:0"></p><label>Country <input id=c data-testid=c role=combobox autocomplete=off></label><div style="position:relative"><div id=h style="position:absolute;top:0;background:#fff"></div></div>${ps(2)}</div><script>
    let active = -1
    const close = () => { h.innerHTML = ""; active = -1 }
    box.addEventListener("scroll", close)
    c.oninput = () => {
      hint.style.height = "50px"
      h.innerHTML = ["France", "Finland", "Fiji", "Faroe", "Falklands", "Micronesia"].map((x) => '<div role=option style="height:30px">' + x + "</div>").join("")
    }
    c.onkeydown = (event) => {
      const options = [...h.children]
      if (event.key === "ArrowDown" && options.length) { active = Math.min(options.length - 1, active + 1); event.preventDefault() }
      if (event.key === "Enter" && options[active]) { picked.textContent = options[active].textContent; close() }
    }
  </script></body>`,
}

const REPLAY_CONTEXT: BrowserStepContext = {
  resolve: (text) => text.replace("{{secrets.K}}", "s3cret"),
  assertHostAllowed: () => undefined,
  maskValue: () => undefined,
  mask: (text) => text,
  regexTest: async (pattern, text) => new RegExp(pattern).test(text),
  setVariable: () => undefined,
}

let channel: BrowserChannel | undefined
let server: Server
let base = ""

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    const page = PAGES[path]
    if (page === undefined) response.writeHead(404).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

async function boxOf(page: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator(selector).first().boundingBox({ timeout: 3_000 })
  if (box === null) throw new Error(`no box for ${selector}`)
  return box
}

async function wheelOver(page: Page, selector: string, deltaY: number, turns = 6): Promise<void> {
  const box = await boxOf(page, selector)
  await page.mouse.move(box.x + Math.min(40, box.width / 2), box.y + Math.min(80, box.height / 2))
  for (let turn = 0; turn < turns; turn += 1) {
    await page.mouse.wheel(0, deltaY / turns)
    await page.waitForTimeout(40)
  }
  await page.waitForTimeout(400)
}

async function wheelUntilVisible(page: Page, over: string, selector: string, low: number, high: number): Promise<void> {
  const box = await boxOf(page, over)
  await page.mouse.move(box.x + Math.min(40, box.width / 2), box.y + Math.min(40, box.height / 2))
  for (let turn = 0; turn < 80; turn += 1) {
    const target = await page.locator(selector).first().boundingBox({ timeout: 300 }).catch(() => null)
    if (target !== null && target.y >= low && target.y + target.height <= high) return
    await page.mouse.wheel(0, 40)
    await page.waitForTimeout(40)
  }
  throw new Error(`never in view: ${selector}`)
}

async function press(page: Page, selector: string): Promise<void> {
  const box = await boxOf(page, selector)
  await page.mouse.click(box.x + Math.min(15, box.width / 2), box.y + box.height / 2)
  await page.waitForTimeout(800)
}

async function record(path: string, drive: (page: Page) => Promise<void>): Promise<BrowserNodeData[]> {
  if (channel === undefined) throw new Error("A browser is required")
  const sent = new Map<string, BrowserNodeData>()
  let next = 0
  const recording = await BrowserRecording.start({
    launch: { headless: true, channel },
    startUrl: `${base}${path}`,
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set(),
    newStepId: () => `scroll-${++next}`,
    listener: {
      step: (step) => void sent.set(step.stepId, step.config),
      warning: () => undefined,
      ended: () => undefined,
    },
    throttleMs: 20,
  })
  try {
    const page = recording.page
    if (page === null) throw new Error("recording started without a page")
    await waitForRecordingMode(page, 5_000)
    await drive(page)
    await page.waitForTimeout(700)
  } finally {
    await recording.stop()
  }
  return [...sent.values()]
}

function clickWhere(
  steps: readonly BrowserNodeData[],
  matches: (locator: BrowserLocator) => boolean,
): ClickConfig | undefined {
  return steps.find((step): step is ClickConfig => step.action === "click" && matches(step.locator))
}

const locatorIs = (id: string, name?: string) => (locator: BrowserLocator): boolean =>
  "value" in locator ? locator.value === id || locator.value === name : locator.kind === "role" && locator.name === name

async function replay(steps: readonly BrowserNodeData[]): Promise<{ error?: string; picked: string }> {
  if (channel === undefined) throw new Error("A browser is required")
  const session = new BrowserSession({ headless: true, channel })
  let error: string | undefined
  let picked = ""
  try {
    await session.run(async (pages) => {
      for (const step of steps) {
        const outcome = await runBrowserStep(pages, step, REPLAY_CONTEXT)
        if (!outcome.passed) {
          error = outcome.error
          return
        }
      }
      await pages.page.waitForTimeout(100)
      picked = (await pages.page.locator("#picked").textContent()) ?? ""
    })
  } finally {
    await session.close()
  }
  return { ...(error === undefined ? {} : { error }), picked }
}

describe("recorded scroll place", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it("marks only the first dropdown after one scroll and replays both picks", async () => {
    const steps = await record("/two", async (page) => {
      const box = await boxOf(page, "#box")
      await wheelUntilVisible(page, "#box", "#first", box.y + 40, box.y + 160)
      await press(page, "#first")
      await press(page, "[role=option]:text-is('first option 1')")
      await press(page, "#second")
      await press(page, "[role=option]:text-is('second option 2')")
    })

    const first = clickWhere(steps, locatorIs("first", "Pick first"))
    const second = clickWhere(steps, locatorIs("second", "Pick second"))
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(typeof first?.scrollTo).toBe("number")
    expect(first?.scrollTo).toBeGreaterThanOrEqual(0)
    expect(first?.scrollTo).toBeLessThanOrEqual(1)
    expect(second?.scrollTo).toBeUndefined()
    const marked = steps.filter((step) => "scrollTo" in step && step.scrollTo !== undefined)
    expect(marked).toEqual([first])

    const result = await replay(steps)
    expect(result.error).toBeUndefined()
    expect(result.picked).toBe("first option 1;second option 2;")
  })

  it("marks one wheel turn, but not a script scroll or focus()", async () => {
    const wheeled = await record("/marks", async (page) => {
      await page.evaluate(() => {
        document.getElementById("box")!.scrollTop = 560
      })
      await page.waitForTimeout(300)
      await wheelOver(page, "#box", 100)
      await press(page, "#t")
    })
    const wheelClick = clickWhere(wheeled, locatorIs("t", "Target"))
    expect(wheelClick).toBeDefined()
    expect(typeof wheelClick?.scrollTo).toBe("number")

    const scripted = await record("/marks", async (page) => {
      await page.evaluate(() => {
        document.getElementById("box")!.scrollTop = 560
      })
      await page.waitForTimeout(300)
      await press(page, "#t")
    })
    expect(clickWhere(scripted, locatorIs("t", "Target"))?.scrollTo).toBeUndefined()

    const focused = await record("/marks", async (page) => {
      await page.evaluate(() => {
        document.getElementById("t")!.focus()
      })
      await page.waitForTimeout(300)
      await press(page, "#t")
    })
    expect(clickWhere(focused, locatorIs("t", "Target"))?.scrollTo).toBeUndefined()
  })

  it("marks a scrolled field once when the click becomes its fill", async () => {
    const steps = await record("/field", async (page) => {
      await wheelOver(page, "#box", 500)
      await press(page, "#i")
      await page.keyboard.type("abc", { delay: 20 })
      await page.waitForTimeout(500)
    })

    const fills = steps.filter((step): step is FillConfig => step.action === "fill")
    expect(fills).toHaveLength(1)
    expect(typeof fills[0]?.scrollTo).toBe("number")
    expect(clickWhere(steps, locatorIs("i", "Field"))).toBeUndefined()
  })

  it("leaves an item of a fixed header's menu unmarked after the page was scrolled", async () => {
    const steps = await record("/header", async (page) => {
      await page.mouse.move(600, 400)
      await page.mouse.wheel(0, 600)
      await page.waitForFunction(() => scrollY > 50)
      await page.waitForTimeout(400)
      await press(page, "#m")
      await press(page, "#s")
    })

    expect(steps.filter((step) => step.action === "click")).toHaveLength(2)
    expect(steps.filter((step) => "scrollTo" in step && step.scrollTo !== undefined)).toEqual([])
    expect(await replay(steps)).toEqual({ picked: "Settings" })
  })

  it("leaves ArrowDown and Enter unmarked after a scrolled fill and still picks the hint", async () => {
    const steps = await record("/hint", async (page) => {
      const box = await boxOf(page, "#box")
      await page.mouse.move(box.x + 40, box.y + 60)
      for (let turn = 0; turn < 8; turn += 1) {
        await page.mouse.wheel(0, 300)
        await page.waitForTimeout(40)
      }
      await page.waitForTimeout(600)
      await press(page, "#c")
      await page.keyboard.type("f")
      await page.waitForTimeout(700)
      await page.keyboard.press("ArrowDown")
      await page.waitForTimeout(600)
      await page.keyboard.press("Enter")
      await page.waitForTimeout(700)
    })

    const fill = steps.find((step): step is FillConfig => step.action === "fill")
    expect(fill).toBeDefined()
    expect(typeof fill?.scrollTo).toBe("number")
    const presses = steps.filter((step) => step.action === "press")
    expect(presses).toHaveLength(2)
    expect(presses.every((step) => !("scrollTo" in step) || step.scrollTo === undefined)).toBe(true)

    const result = await replay(steps)
    expect(result.error).toBeUndefined()
    expect(result.picked).toBe("France")
  })
})
