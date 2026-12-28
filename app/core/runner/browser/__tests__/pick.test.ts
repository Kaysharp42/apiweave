// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Browser, FrameLocator, Page } from "playwright-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { pickElement } from "../pick"
import type { RecordingValues } from "../recording_values"
import { launchBrowser } from "../session"

const PAGE = `<!doctype html><title>Orders</title><h1>Orders</h1>
<button onclick="document.getElementById('msg').textContent = 'deleted'">Delete order</button>
<button>Key tok-123456</button>
<p><b>hunte</b><button>r22</button></p>
<p id="msg">idle</p>`

const FRAME_PAGE = `<!doctype html><title>Frame</title>
<iframe title="Orders" src="/frame-inner" style="width:500px;height:200px"></iframe>`

const FRAME_INNER = `<!doctype html><title>Inner</title>
<table><thead><tr><th>Order</th><th>Action</th></tr></thead><tbody>
  <tr><td>A01</td><td><button type="button" onclick="window.clicks = (window.clicks ?? 0) + 1">Edit</button></td></tr>
  <tr><td>A02</td><td><button type="button" onclick="window.clicks = (window.clicks ?? 0) + 1">Edit</button></td></tr>
  <tr><td>A03</td><td><button type="button" onclick="window.clicks = (window.clicks ?? 0) + 1">Edit</button></td></tr>
</tbody></table>`

const NO_VALUES: RecordingValues = { env: {}, secrets: {} }

let channel: BrowserChannel | undefined
let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    const html = path === "/frame" ? FRAME_PAGE : path === "/frame-inner" ? FRAME_INNER : PAGE
    response.writeHead(200, { "content-type": "text/html" }).end(html)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

/** Wait until the recorder has actually entered pick mode in the page. */
async function waitForPickMode(page: Page | FrameLocator): Promise<void> {
  await page.locator('body[data-pw-cursor="pointer"]').waitFor({ state: "attached" })
}

/** Move onto `name`'s button and click it, as the user does in pick mode. */
async function clickButton(page: Page, name: string): Promise<void> {
  await waitForPickMode(page)
  const box = await page.getByRole("button", { name }).boundingBox()
  if (box === null) throw new Error(`no ${name} button`)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.click(x, y)
}

describe("pickElement", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  let browser: Browser
  let page: Page

  beforeEach(async (context) => {
    if (channel === undefined) context.skip()
    browser = (await launchBrowser({ channel, headless: true })).browser
    page = await browser.newPage()
    await page.goto(base)
  })

  afterEach(async () => {
    await browser?.close()
  })

  it("picks the element the user clicks, without clicking it", async () => {
    const picking = pickElement(page, NO_VALUES)
    await clickButton(page, "Delete order")
    await expect(picking).resolves.toEqual({
      kind: "locator",
      locator: { kind: "role", role: "button", name: "Delete order", exact: true },
    })
    await expect(page.locator("#msg").textContent()).resolves.toBe("idle")
  })

  it("refuses an element that is one end of a secret the page shows in pieces", async () => {
    const picking = pickElement(page, { env: {}, secrets: { TOKEN: "hunter22" } })
    await clickButton(page, "r22")
    await expect(picking).resolves.toEqual({ kind: "secret" })
  })

  it("refuses an element whose locator would show a secret", async () => {
    const picking = pickElement(page, { env: {}, secrets: { TOKEN: "tok-123456" } })
    await clickButton(page, "Key tok-123456")
    await expect(picking).resolves.toEqual({ kind: "secret" })
  })

  it("is cancelled when the page closes or the pick is called off", async () => {
    const closed = pickElement(page, NO_VALUES)
    await waitForPickMode(page)
    await page.cancelPickLocator()
    await expect(closed).resolves.toEqual({ kind: "cancelled" })

    await page.evaluate(() => {
      document.body.removeAttribute("data-pw-cursor")
    })
    const picking = pickElement(page, NO_VALUES)
    await waitForPickMode(page)
    await page.close()
    await expect(picking).resolves.toEqual({ kind: "cancelled" })
  })

  it("picks a row button inside an iframe with its row and frame, and clicks nothing", async () => {
    await page.goto(`${base}/frame`)
    const frame = page.frameLocator("iframe")
    const picking = pickElement(page, NO_VALUES)
    // A click before pick mode is armed in the frame is an ordinary click, and nothing is ever picked.
    await waitForPickMode(frame)
    const box = await frame
      .getByRole("row")
      .filter({ has: page.getByText("A02", { exact: true }) })
      .getByRole("button")
      .boundingBox()
    if (box === null) throw new Error("no row button")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const outcome = await picking
    expect(outcome).toMatchObject({
      kind: "locator",
      locator: {
        kind: "role",
        role: "button",
        name: "Edit",
        exact: true,
        within: { kind: "role", role: "row", has: [{ text: "A02", column: "Order" }] },
      },
    })
    if (outcome.kind !== "locator") throw new Error("expected a locator")
    expect(outcome.locator.frame).toBeTruthy()
    const inner = page.frame({ url: /\/frame-inner/ })
    if (inner === null) throw new Error("no inner frame")
    await expect(inner.evaluate(() => (globalThis as unknown as { clicks?: number }).clicks ?? 0)).resolves.toBe(0)
  })
})
