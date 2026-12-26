// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Browser, Page } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { capturePage, showsSensitive } from "../capture"
import { FootageRecorder } from "../footage"
import { launchChannel } from "../launch_channel"

/** Set to a folder to keep the screenshots and look at them. */
const KEEP = process.env["APIWEAVE_KEEP_SHOTS"]

interface Shown {
  readonly name: string
  readonly secret: string
  /** The element with id `s` is where the secret is on screen. */
  readonly html: string
}

const SHOWN: readonly Shown[] = [
  { name: "placeholder", secret: "hunter2-key", html: `<input id="s" placeholder="hunter2-key" style="width:300px;font-size:24px">` },
  { name: "split over elements", secret: "hunter2", html: `<p><span id="s"><b>hun</b><i>ter2</i></span> is the key</p>` },
  { name: "split over blocks", secret: "hunter2", html: `<div id="s" style="width:200px"><div>hun</div><div>ter2</div></div>` },
  { name: "other case", secret: "hunter2", html: `<p><span id="s">HunTER2</span></p>` },
  { name: "other case by CSS", secret: "swordfish", html: `<p><span id="s" style="text-transform:lowercase">SWORDFISH</span></p>` },
  { name: "::before content", secret: "hunter2", html: `<style>#s::before{content:"hunter2"}</style><p><span id="s"></span></p>` },
  { name: "::after with attr()", secret: "hunter2", html: `<style>#s::after{content:"key " attr(data-k)}</style><p><span id="s" data-k="hunter2"></span></p>` },
  { name: "alt of a missing image", secret: "hunter2", html: `<img id="s" src="data:," alt="hunter2" width="200" height="40">` },
  { name: "other spaces", secret: "correct horse battery", html: `<p><span id="s">correct&nbsp;horse<br> batte\u200bry</span></p>` },
  { name: "a short phrase with &nbsp;", secret: "my pw", html: `<p><span id="s">my&nbsp;pw</span></p>` },
  { name: "CRLF shown with LF", secret: "alpha\r\nbravo", html: `<pre id="s" style="width:200px">alpha\nbravo</pre>` },
  { name: "chosen option", secret: "hunter2", html: `<select id="s" style="font-size:24px"><option>none</option><option selected>hunter2</option></select>` },
  { name: "display:contents", secret: "hunter2", html: `<div style="padding:20px"><span id="s" style="display:contents">hunter2</span></div>` },
  { name: "text wider than its box", secret: "hunter2", html: `<div style="padding:20px"><div id="s" style="width:40px;white-space:nowrap;font-size:24px">key: hunter2</div></div>` },
  {
    name: "split in a shadow root around a slot",
    secret: "hunter2",
    html: `<div id="s" style="width:200px"><template shadowrootmode="open"><b>hun</b><slot></slot></template><i>ter2</i></div>`,
  },
  { name: "split in a frame", secret: "hunter2", html: `<iframe id="s" style="width:300px;height:60px;border:0" srcdoc="<body style=margin:0><b>HUN</b><i>ter2</i></body>"></iframe>` },
  { name: "SVG text split over spans", secret: "hunter2", html: `<svg width="300" height="60"><text id="s" x="10" y="30" font-size="24"><tspan>hun</tspan><tspan>ter2</tspan></text></svg>` },
]

/** Pages where the picture cannot be painted with certainty, so none is kept. */
const LEFT_OUT: readonly Shown[] = [
  {
    name: "moving by CSS",
    secret: "hunter2",
    html: `<style>@keyframes m{to{transform:translateX(600px)}}</style><div id="s" style="width:100px;animation:m 1s linear infinite alternate">hunter2</div>`,
  },
  {
    name: "moving by script",
    secret: "hunter2",
    html: `<div id="s" style="position:absolute;left:0">hunter2</div><script>const move=t=>{document.getElementById("s").style.left=(t/3%600)+"px";requestAnimationFrame(move)};requestAnimationFrame(move)</script>`,
  },
  { name: "generated text wider than its box", secret: "hunter2", html: `<style>#s::before{content:"hunter2"}</style><div id="s" style="width:20px"></div>` },
  { name: "generated text placed away", secret: "hunter2", html: `<style>#s::before{content:"hunter2";position:absolute;top:200px}</style><div id="s">x</div>` },
]

/** Short and common secrets, and text that is only like a secret. None of it may be painted. */
const SECRETS = ["admin", "Test", "1234", "password", "hunter2", "swordfish", "correct horse battery"]
const HARMLESS = `<h1>ADMIN Admin</h1><p>test TEST <span style="text-transform:uppercase">Password</span> PassWord forgot Password?</p>
<p>ad<b>m</b>in 12 34 <b>12</b><b>34</b> hunter 3.0 hunter <b>3</b> Swordfish correct horse</p>
<nav><a>1</a><a>2</a><a>3</a><a>4</a></nav>
<style>p::after{content:" Admin"}</style><input placeholder="Admin TEST"><select><option>Password</option></select><img src="data:," alt="TEST">
<div>hun</div><div style="display:none">x</div><div>ter</div>`

let channel: BrowserChannel | undefined
let browser: Browser | undefined
let checker: Page

beforeAll(async () => {
  channel = await findTestBrowser()
  if (channel === undefined) return
  browser = await launchChannel(channel, { headless: true })
  checker = await browser.newPage()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await browser?.close()
})

async function openPage(html: string): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 800, height: 400 } })
  // `setContent` does not attach a declarative shadow root, a loaded page does.
  await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body>${html}`)}`)
  return page
}

/** For each place, how much of it is the paint's magenta, from 0 to 1. */
async function paint(shot: Buffer, places: readonly { x: number; y: number; width: number; height: number }[]): Promise<number[]> {
  return checker.evaluate(
    async ({ data, places }) => {
      const image = new Image()
      image.src = `data:image/jpeg;base64,${data}`
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d")!
      context.drawImage(image, 0, 0)
      return places.map(({ x, y, width, height }) => {
        // A pixel in from each edge, which compression blurs.
        const pixels = context.getImageData(Math.ceil(x) + 1, Math.ceil(y) + 1, Math.floor(width) - 2, Math.floor(height) - 2).data
        let magenta = 0
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! > 200 && pixels[i + 1]! < 70 && pixels[i + 2]! > 200) magenta++
        return magenta / (pixels.length / 4)
      })
    },
    { data: shot.toString("base64"), places },
  )
}

/**
 * Where the text in `#s` is drawn, in its shadow root or frame too; the box of
 * `#s` when no text is drawn there, as for a field, an image or CSS content.
 */
async function placesOf(page: Page): Promise<{ x: number; y: number; width: number; height: number }[]> {
  const textRects = (root: Element): { x: number; y: number; width: number; height: number }[] => {
    const rects: DOMRect[] = []
    const range = document.createRange()
    const collect = (from: Node): void => {
      if (from instanceof HTMLOptionElement) return
      if (from.nodeType === Node.TEXT_NODE) {
        range.selectNodeContents(from)
        if (from.textContent!.trim() !== "") rects.push(...Array.from(range.getClientRects()))
      }
      if (from instanceof Element && from.shadowRoot !== null) collect(from.shadowRoot)
      from.childNodes.forEach(collect)
    }
    collect(root)
    return (rects.length > 0 ? rects : [root.getBoundingClientRect()])
      .filter((rect) => rect.width > 3)
      .map(({ x, y, width, height }) => ({ x, y, width, height }))
  }
  const frame = page.frames()[1]
  if (frame === undefined) return page.locator("#s").evaluate(textRects)
  const holder = (await (await frame.frameElement()).boundingBox())!
  const inside = await frame.locator("body").evaluate(textRects)
  return inside.map((rect) => ({ ...rect, x: rect.x + holder.x, y: rect.y + holder.y }))
}

/** Whether a step that brings `html` onto the page keeps its footage. */
async function footageKept(html: string, secrets: readonly string[]): Promise<boolean> {
  const page = await openPage("<h1>start</h1>")
  try {
    const recorder = await FootageRecorder.start(page)
    await recorder.begin(secrets)
    await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body><h1>next</h1>${html}`)}`)
    await page.locator("h1").first().click()
    await page.waitForTimeout(300)
    return (await recorder.end(secrets)) !== null
  } finally {
    await page.close()
  }
}

describe("a secret shown on a page", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it.each(SHOWN)("is painted over and keeps no footage: $name", async ({ name, secret, html }) => {
    if (channel === undefined) return
    const page = await openPage(html)
    try {
      const places = await placesOf(page)
      expect(places.length).toBeGreaterThan(0)
      const { screenshot } = await capturePage(page, [secret])
      expect(screenshot).toBeDefined()
      if (KEEP !== undefined) writeFileSync(join(KEEP, `${channel}-${name.replace(/\W+/g, "-")}.jpg`), screenshot!)
      for (const share of await paint(screenshot!, places)) expect(share).toBeGreaterThan(0.97)
      expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
      expect(await showsSensitive(page, [secret])).toBe(true)
      expect(await footageKept(html, [secret])).toBe(false)
    } finally {
      await page.close()
    }
  })

  it.each(LEFT_OUT)("leaves the screenshot out: $name", async ({ secret, html }) => {
    if (channel === undefined) return
    const page = await openPage(html)
    try {
      const capture = await capturePage(page, [secret])
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe("The screenshot could not be taken.")
      expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
      expect(await footageKept(html, [secret])).toBe(false)
    } finally {
      await page.close()
    }
  })

  it("paints no more than the box that cuts off a long secret", async () => {
    if (channel === undefined) return
    const secret = "hunter2-".repeat(20)
    const page = await openPage(`<div style="width:300px;overflow:auto"><pre id="s">${secret}</pre></div><h1 style="margin-top:100px">below</h1>`)
    try {
      const { screenshot } = await capturePage(page, [secret])
      const box = await page.locator("div").boundingBox()
      const below = await page.locator("h1").boundingBox()
      const shares = await paint(screenshot!, [{ ...box!, height: box!.height - 20 }, below!])
      expect(shares[0]).toBeGreaterThan(0.97)
      expect(shares[1]).toBeLessThan(0.1)
    } finally {
      await page.close()
    }
  })

  it("leaves a page with only similar text as it is", async () => {
    if (channel === undefined) return
    const page = await openPage(HARMLESS)
    try {
      const plain = await capturePage(page, [])
      const checked = await capturePage(page, SECRETS)
      if (KEEP !== undefined) writeFileSync(join(KEEP, `${channel}-harmless.jpg`), checked.screenshot!)
      expect(checked.screenshot!.equals(plain.screenshot!)).toBe(true)
      expect(await showsSensitive(page, SECRETS)).toBe(false)
      expect(await footageKept(HARMLESS, SECRETS)).toBe(true)
    } finally {
      await page.close()
    }
  })
})
