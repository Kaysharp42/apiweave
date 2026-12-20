import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { chromium, firefox, type BrowserContext, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { installCanvasObserver, measureCanvas, recordedCanvasPosition } from "../canvas_position"

const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
type Engine = "chromium" | "firefox"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]

const CANVAS_PAGE = `<!doctype html><meta charset="utf-8"><title>Canvas</title>
<style>body{margin:0} canvas{display:block;width:200px;height:100px}</style>
<canvas id="c" width="200" height="100"></canvas>`

const DYNAMIC_PAGE = `<!doctype html><meta charset="utf-8"><title>Dynamic canvas</title>
<style>body{margin:0}</style>
<canvas id="c" width="200" height="100" style="display:block;width:200px;height:100px"
  onclick="this.style.width='300px'"></canvas>`

const IFRAME_PAGE = `<!doctype html><meta charset="utf-8"><title>Outer</title>
<style>body{margin:0}</style>
<iframe id="inner" src="/iframe-inner" style="display:block;width:220px;height:120px;border:0"></iframe>`

const IFRAME_INNER = `<!doctype html><meta charset="utf-8"><title>Inner</title>
<style>body{margin:0} canvas{display:block;width:200px;height:100px}</style>
<canvas id="c" width="200" height="100"></canvas>`

const MEASURE_PAGE = `<!doctype html><meta charset="utf-8"><title>Measure</title>
<style>body{margin:0} canvas,.box{display:block;width:200px;height:100px}</style>
<canvas id="ok"></canvas>
<div id="div" class="box"></div>
<canvas id="transform" class="box" style="transform:translateX(0px)"></canvas>
<canvas id="rotate" class="box" style="rotate:1deg"></canvas>
<canvas id="scale" class="box" style="scale:1"></canvas>
<canvas id="translate" class="box" style="translate:0px 0px"></canvas>
<div style="transform:translateX(0px)"><canvas id="ancestor" class="box"></canvas></div>
<canvas id="zoom" class="box" style="zoom:2"></canvas>
<canvas id="fractional" class="box" style="margin-left:8.8px"></canvas>
<canvas id="hidden" class="box" style="display:none"></canvas>
<div id="host"></div>
<script>
  const host = document.getElementById("host")
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = '<div style="transform:translateX(0px)"><slot></slot></div>'
  const slotted = document.createElement("canvas")
  slotted.id = "slotted"
  slotted.style.cssText = "display:block;width:200px;height:100px"
  host.appendChild(slotted)
</script>`

const PAGES: Readonly<Record<string, string>> = {
  "/canvas": CANVAS_PAGE,
  "/dynamic": DYNAMIC_PAGE,
  "/iframe": IFRAME_PAGE,
  "/iframe-inner": IFRAME_INNER,
}

let channel: BrowserChannel | undefined
let server: Server
let base: string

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

function observerKey(): string {
  return `apiweave.recording.canvas.${Math.random().toString(36).slice(2)}`
}

async function withPage(engine: Engine, run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const browser =
    engine === "chromium"
      ? await chromium.launch({ headless: true, ...(channel === undefined ? {} : { channel }) })
      : await firefox.launch({ headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    await run(page, context)
  } finally {
    await browser.close().catch(() => undefined)
  }
}

async function measure(page: Page, selector: string): Promise<unknown> {
  const handle = await page.locator(selector).elementHandle()
  if (handle === null) throw new Error(`missing element ${selector}`)
  try {
    return await measureCanvas(handle, 1_000)
  } finally {
    await handle.dispose()
  }
}

describe.each(ENGINES)("%s canvas position", (engine) => {
  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
  })

  it(
    "measures a plain canvas and refuses other elements, transforms, zoom, fractional origins and hidden canvases",
    async () => {
      await withPage(engine, async (page) => {
        await page.setContent(MEASURE_PAGE, { waitUntil: "load" })
        expect(await measure(page, "#ok")).toEqual({ width: 200, height: 100 })
        expect(await measure(page, "#div")).toEqual({ reason: "not-canvas" })
        for (const selector of ["#transform", "#rotate", "#scale", "#translate", "#ancestor", "#slotted"]) {
          expect(await measure(page, selector)).toEqual({ reason: "transformed" })
        }
        expect(await measure(page, "#zoom")).toEqual({ reason: "zoomed" })
        expect(await measure(page, "#fractional")).toEqual({ reason: "size-unread" })
        expect(await measure(page, "#hidden")).toEqual({ reason: "size-unread" })
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "records the offset and size captured at mousedown before a click handler resizes the canvas",
    async () => {
      await withPage(engine, async (page, context) => {
        const key = observerKey()
        await installCanvasObserver(context, key)
        await page.goto(`${base}/dynamic`, { waitUntil: "load" })
        await page.locator("#c").click({ position: { x: 20, y: 50 } })
        expect(await page.locator("#c").evaluate((element) => (element as HTMLElement).clientWidth)).toBe(300)
        expect(await recordedCanvasPosition(page, "#c", { x: 20, y: 50 }, key, undefined)).toEqual({
          status: "measured",
          x: 20,
          y: 50,
          width: 200,
          height: 100,
        })
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "fails closed for missing, offset-mismatched, ref-mismatched and stale observations",
    async () => {
      await withPage(engine, async (page, context) => {
        const key = observerKey()
        await installCanvasObserver(context, key)
        await page.goto(`${base}/canvas`, { waitUntil: "load" })
        expect(await recordedCanvasPosition(page, "#c", { x: 20, y: 50 }, key, undefined)).toEqual({
          status: "unmeasured",
          x: 20,
          y: 50,
          reason: "size-unread",
        })
        await page.locator("#c").click({ position: { x: 20, y: 50 } })
        expect(await recordedCanvasPosition(page, "#c", { x: 20.6, y: 50 }, key, undefined)).toEqual({
          status: "unmeasured",
          x: 20.6,
          y: 50,
          reason: "size-unread",
        })
        expect(await recordedCanvasPosition(page, "#c", { x: 20, y: 50 }, key, "stale-ref")).toEqual({
          status: "unmeasured",
          x: 20,
          y: 50,
          reason: "size-unread",
        })
        expect(await recordedCanvasPosition(page, "#c", { x: 20, y: 50 }, key, undefined)).toEqual({
          status: "measured",
          x: 20,
          y: 50,
          width: 200,
          height: 100,
        })
        await page.waitForTimeout(3_100)
        expect(await recordedCanvasPosition(page, "#c", { x: 20, y: 50 }, key, undefined)).toEqual({
          status: "unmeasured",
          x: 20,
          y: 50,
          reason: "size-unread",
        })
      })
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "observes a canvas inside an iframe that was already open when the observer was seeded",
    async () => {
      await withPage(engine, async (page, context) => {
        const key = observerKey()
        await page.goto(`${base}/iframe`, { waitUntil: "load" })
        await installCanvasObserver(context, key, page)
        await page.frameLocator("#inner").locator("#c").click({ position: { x: 20, y: 50 } })
        const selector = "iframe#inner >> internal:control=enter-frame >> #c"
        expect(await recordedCanvasPosition(page, selector, { x: 20, y: 50 }, key, undefined)).toEqual({
          status: "measured",
          x: 20,
          y: 50,
          width: 200,
          height: 100,
        })
      })
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
