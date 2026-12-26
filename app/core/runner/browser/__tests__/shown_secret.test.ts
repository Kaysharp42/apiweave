// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { Browser, Page } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { capturePage, showsSensitive } from "../capture"
import { FootageRecorder } from "../footage"
import { launchChannel } from "../launch_channel"
import * as shownSecret from "../shown_secret"

/** Set to a folder to keep the screenshots and look at them. */
const KEEP = process.env["APIWEAVE_KEEP_SHOTS"]

interface Shown {
  readonly name: string
  readonly secret: string
  /** The text in the element with id `s`, or its box, is where the secret is on screen. An element with id `o` is never painted. */
  readonly html: string
}

const SHOWN: readonly Shown[] = [
  { name: "placeholder", secret: "hunter2-key", html: `<input id="s" placeholder="hunter2-key" style="width:300px;font-size:24px">` },
  { name: "split over elements", secret: "hunter2", html: `<p><span id="s"><b>hun</b><i>ter2</i></span> is the key</p>` },
  { name: "split over blocks", secret: "hunter2", html: `<div style="width:200px"><div id="s">hun</div> <div>ter2</div> <div id="o">other</div></div>` },
  { name: "other case", secret: "hunter2", html: `<p><span id="s">HunTER2</span></p>` },
  { name: "other case by CSS", secret: "swordfish", html: `<p><span id="s" style="text-transform:lowercase">SWORDFISH</span></p>` },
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
  { name: "split in a frame", secret: "hunter2", html: `<iframe style="width:300px;height:60px;border:0" srcdoc="<body style=margin:0><span id=s><b>HUN</b><i>ter2</i></span></body>"></iframe>` },
  { name: "SVG text split over spans", secret: "hunter2", html: `<svg width="300" height="60"><text id="s" x="10" y="30" font-size="24"><tspan>hun</tspan><tspan>ter2</tspan></text></svg>` },
  { name: "split around what is not displayed", secret: "hunter2", html: `<p><span id="s"><b>hun</b><i style="display:none">zz</i><u>ter2</u></span></p>` },
  { name: "upper case by CSS", secret: "SWORDFISH", html: `<p><span id="s" style="text-transform:uppercase">swordfish</span></p>` },
  { name: "capitals by CSS", secret: "Swordfish", html: `<p><span id="s" style="text-transform:capitalize">swordfish</span></p>` },
  { name: "spaces that collapse to almost nothing", secret: "a    b", html: `<pre id="s" style="width:200px">a    b</pre>` },
  { name: "alt of an image button", secret: "hunter2", html: `<input id="s" type="image" src="data:," alt="hunter2" width="200" height="40">` },
  { name: "group label of an open list", secret: "hunter2", html: `<select size="4" style="width:200px"><optgroup id="s" label="hunter2"><option>x</option></optgroup></select>` },
  // Elements the page can make that are not what they look like to a script.
  {
    name: "made in another document",
    secret: "hunter2",
    html: `<iframe style="width:0;height:0;border:0"></iframe><div id="box"></div><script>const p=document.querySelector("iframe").contentDocument.createElement("p");p.id="s";p.textContent="hunter2";document.getElementById("box").append(p)</script>`,
  },
  {
    name: "text made in another document",
    secret: "hunter2",
    html: `<iframe style="width:0;height:0;border:0"></iframe><div id="s"></div><script>const t=document.querySelector("iframe").contentDocument.createTextNode("hunter2");document.getElementById("s").append(t)</script>`,
  },
  {
    name: "a field made in another document",
    secret: "hunter2",
    html: `<iframe style="width:0;height:0;border:0"></iframe><div id="box"></div><script>const i=document.querySelector("iframe").contentDocument.createElement("input");i.id="s";i.value="hunter2";document.getElementById("box").append(i)</script>`,
  },
  { name: "built-ins the page replaced", secret: "hunter2", html: `<script>class Element{};Array.prototype.join=()=>""</script><p id="s">hunter2</p>` },
  {
    name: "form fields named like properties",
    secret: "hunter2",
    html: `<div style="height:200px"><form style="width:40px;white-space:nowrap"><span id="s" style="display:contents">key: hunter2</span>${["childNodes", "nodeType", "localName", "namespaceURI", "shadowRoot", "parentNode", "assignedSlot", "clientWidth", "getClientRects", "getBoundingClientRect", "closest"].map((name) => `<input name="${name}" hidden>`).join("")}</form></div>`,
  },
  { name: "a painted form with fields named like methods", secret: "hunter2", html: `<form id="s" style="width:200px">hunter2<input name="setAttribute" hidden><input name="removeAttribute" hidden></form>` },
  {
    name: "images and forms named like the document's own",
    secret: "hunter2",
    html: `<form name="body"></form><img name="documentElement" alt=""><img name="createRange" alt=""><div style="height:200px"><div id="s" style="width:40px;white-space:nowrap">key: hunter2</div></div>`,
  },
  { name: "a body without a box", secret: "hunter2", html: `<style>body{display:contents}</style><span id="s">hunter2</span>` },
  // Text that reaches past the box it belongs to.
  { name: "lines below a low box", secret: "hunter2", html: `<div style="height:200px"><div id="s" style="height:20px">one<br>two<br>hunter2</div></div>` },
  { name: "lines above a low box", secret: "hunter2", html: `<div style="padding:80px 0"><div id="s" style="height:20px;display:flex;flex-direction:column;justify-content:flex-end"><div style="display:contents">hunter2<br>two<br>three</div></div></div>` },
  { name: "text pulled out to the left", secret: "hunter2", html: `<div style="padding:20px 200px"><div id="s" style="text-indent:-100px">hunter2</div></div>` },
  { name: "past a box without boxes of its own", secret: "hunter2", html: `<div style="height:200px"><div style="width:40px;white-space:nowrap"><span id="s" style="display:contents">key: hunter2</span></div></div>` },
  { name: "past a shadow host", secret: "hunter2", html: `<div style="height:200px"><div id="s" style="width:40px;white-space:nowrap"><template shadowrootmode="open">key: hunter2</template></div></div>` },
  {
    name: "past a box inside a shadow root",
    secret: "hunter2",
    html: `<div style="height:200px"><div id="s"><template shadowrootmode="open"><div style="width:10px;white-space:nowrap">hunter2</div></template></div></div>`,
  },
  {
    name: "slotted into a box that leaves a clipping host",
    secret: "hunter2",
    html: `<div style="height:200px"><div style="width:40px;height:20px;overflow:hidden"><template shadowrootmode="open"><div style="position:absolute;width:30px;white-space:nowrap"><slot></slot></div></template><div id="s" style="width:20px">key: hunter2</div></div></div>`,
  },
  {
    name: "positioned out of a clipping box",
    secret: "hunter2",
    html: `<div style="height:200px"><div style="width:40px;height:20px;overflow:hidden"><div id="s" style="position:absolute;width:30px;white-space:nowrap">key: hunter2</div></div></div>`,
  },
  {
    name: "fixed out of a clipping box",
    secret: "hunter2",
    html: `<div style="height:200px"><div style="position:relative;width:40px;height:20px;overflow:hidden"><div style="position:absolute"><div id="s" style="position:fixed;width:30px;white-space:nowrap">key: hunter2</div></div></div></div>`,
  },
  {
    name: "past an inline form with overflow set",
    secret: "hunter2",
    html: `<div style="height:200px"><form style="display:inline;overflow:hidden"><span id="s" style="display:inline-block;width:20px;white-space:nowrap">key: hunter2</span><input name="clientWidth" hidden></form></div>`,
  },
  { name: "past a body with its overflow hidden", secret: "hunter2", html: `<style>body{overflow:hidden;width:50px}</style><div id="s" style="white-space:nowrap">key: hunter2</div>` },
  { name: "below a box that cuts one axis only", secret: "hunter2", html: `<div style="height:200px"><div id="s" style="overflow-x:clip;height:20px;width:300px">one<br>two<br>hunter2</div></div>` },
  { name: "in the clip margin of a box", secret: "hunter2", html: `<div style="height:200px"><div id="s" style="overflow:clip;overflow-clip-margin:200px;width:30px;white-space:nowrap">key hunter2</div></div>` },
  { name: "split around what is hidden", secret: "hunter2", html: `<p><span id="s"><b>hun</b><i style="visibility:hidden">zz</i><u>ter2</u></span></p>` },
  { name: "lower case by CSS", secret: "admin", html: `<p><span id="s" style="text-transform:lowercase">ADMIN</span></p>` },
  // Too plain to be looked for across elements, but one without a box is part of the one around it.
  { name: "split by an element without a box", secret: "password", html: `<p id="s">pass<span style="display:contents">word</span></p>` },
  // What must not make the paint grow.
  { name: "spaces kept past the box", secret: "hunter2", html: `<div id="s" style="width:100px;white-space:pre">hunter2${" ".repeat(60)}</div><p id="o">below</p>` },
  { name: "a tight line height", secret: "hunter2", html: `<h1 id="s" data-box style="line-height:.8;font-size:60px">hunter2</h1><p id="o" style="margin-top:80px">below</p>` },
  { name: "a line past the window's right edge", secret: "hunter2", html: `<style>body{margin:0}</style><pre id="s">key: hunter2 ${"x".repeat(200)}</pre><p id="o">below</p>` },
  { name: "lines past the window's lower edge", secret: "hunter2", html: `<p id="o">above</p><div id="s" style="height:500px;line-height:30px">hunter2${"<br>line".repeat(20)}</div>` },
]

const MOVING = "No screenshot: a secret on this page was moving or changing, so it could not be covered."
const STYLED = "No screenshot: a secret on this page is drawn by the page's style (::before or ::after), so it could not be covered."
const ZOOMED = "No screenshot: the page is zoomed, so a secret on it could not be covered."

/** An element, and a style given to it just before the picture: a move at a moment a test can count on. Firefox does not always advance an animation between two reads. */
type Move = readonly [selector: string, property: string, value: string]

/** Pages where the picture cannot be painted with certainty, so none is kept, and what the step says. */
const LEFT_OUT: readonly (Shown & { readonly note: string; readonly move?: Move })[] = [
  {
    name: "moving by CSS", note: MOVING, move: ["#s", "margin-left", "37px"],
    secret: "hunter2",
    html: `<style>@keyframes m{to{transform:translateX(600px)}}</style><div id="s" style="width:100px;animation:m 1s linear infinite alternate">hunter2</div>`,
  },
  {
    name: "moving by script", note: MOVING, move: ["#s", "margin-top", "37px"],
    secret: "hunter2",
    html: `<div id="s" style="position:absolute;left:0">hunter2</div><script>const move=t=>{document.getElementById("s").style.left=(t/3%600)+"px";requestAnimationFrame(move)};requestAnimationFrame(move)</script>`,
  },
  { name: "::before content", note: STYLED, secret: "hunter2", html: `<style>#s::before{content:"hunter2"}</style><p><span id="s"></span></p>` },
  { name: "::before content with escapes", note: STYLED, secret: 'pa"ss\\word-1', html: String.raw`<style>#s::before{content:"pa\"ss\\word-1"}</style><p><span id="s"></span></p>` },
  { name: "::after with attr()", note: STYLED, secret: "hunter2", html: `<style>#s::after{content:"key " attr(data-k)}</style><p><span id="s" data-k="hunter2"></span></p>` },
  { name: "::before beside its element", note: STYLED, secret: "hunter2", html: `<style>#s::before{content:"hunter2";margin-left:-250px}</style><div id="s" style="margin-left:300px"></div>` },
  { name: "a zoomed page", note: ZOOMED, secret: "hunter2", html: `<style>html{zoom:1.5}</style><p id="s" style="margin:80px 0 0 200px">hunter2</p>` },
  {
    name: "text moving in a box that stays", note: MOVING, move: ["#s", "text-indent", "650px"],
    secret: "hunter2",
    html: `<style>@keyframes t{to{text-indent:600px}}</style><div id="s" style="animation:t 1s linear infinite alternate">hunter2</div>`,
  },
  {
    name: "a painted box that changes around still text", note: MOVING, move: ["body > div", "height", "370px"],
    secret: "hunter2",
    html: `<style>@keyframes h{to{height:60px}}</style><div style="height:300px;animation:h 1s linear infinite alternate"><div id="s" style="width:10px;white-space:nowrap">hunter2</div></div>`,
  },
  {
    name: "a moving frame", note: MOVING, move: ["iframe", "margin-top", "37px"],
    secret: "hunter2",
    html: `<style>@keyframes m{to{transform:translateX(500px)}}</style><iframe style="width:200px;height:60px;border:0;animation:m 1s linear infinite alternate" srcdoc="<p>hunter2</p>"></iframe>`,
  },
  { name: "a text field on a zoomed page", note: ZOOMED, secret: "hunter2", html: `<style>html{zoom:1.5}</style><input value="hunter2">` },
  {
    name: "the placeholder of an empty password field on a zoomed page",
    note: ZOOMED,
    secret: "hunter2",
    html: `<style>html{zoom:1.5}</style><input type="password" placeholder="hunter2">`,
  },
  {
    name: "text past every box",
    note: "No screenshot: a secret on this page reaches past every box that could cover it.",
    secret: "hunter2",
    html: `<div style="overflow-x:clip;height:20px;width:300px">one<br>two<br>three<br>hunter2</div>`,
  },
]

const PASSWORD = `<input id="s" type="password" value="hunter2" style="font-size:24px">`
const SLIDE = `<style>@keyframes m{to{transform:translateX(500px)}}</style>`

/** Login pages: each takes what else the form holds, and says why a secret shown there costs the picture. */
const LOGINS: readonly { readonly name: string; readonly page: (also: string) => string; readonly note: string; readonly move?: Move }[] = [
  { name: "zoomed", page: (also) => `<style>html{zoom:1.5}</style><form>${PASSWORD}${also}</form>`, note: ZOOMED },
  { name: "sliding in", page: (also) => `${SLIDE}<form style="animation:m 1s linear infinite alternate">${PASSWORD}${also}</form>`, note: MOVING, move: ["form", "margin-top", "37px"] },
  {
    name: "in a sliding frame",
    page: (also) =>
      `${SLIDE}<iframe style="width:260px;height:120px;border:0;animation:m 1s linear infinite alternate" srcdoc='${PASSWORD}${also}'></iframe>`,
    note: MOVING,
    move: ["iframe", "margin-top", "37px"],
  },
]

/** Capture `page`, running `first` just before the picture is taken. */
async function captureAfter(page: Page, secret: string, first: () => Promise<unknown>) {
  const take = page.screenshot.bind(page)
  const spy = vi.spyOn(page, "screenshot").mockImplementation(async (options) => {
    await first()
    return take(options)
  })
  try {
    return await capturePage(page, [secret])
  } finally {
    spy.mockRestore()
  }
}

async function captureMoving(page: Page, secret: string, move: Move | undefined) {
  if (move === undefined) return capturePage(page, [secret])
  const [selector, property, value] = move
  return captureAfter(page, secret, () =>
    page.locator(selector).evaluate((element, [property, value]) => (element as HTMLElement).style.setProperty(property!, value!, "important"), [property, value]),
  )
}

/** Run `turn` at one moment of the capture of `page`. */
async function captureTurning(page: Page, when: "after the read" | "after the paint" | "at the picture") {
  const turn = () => page.locator("#s").evaluate((field) => ((field as HTMLInputElement).type = "text"))
  if (when === "at the picture") return captureAfter(page, "hunter2", turn)
  const read = shownSecret.findInFrame
  const spy = vi.spyOn(shownSecret, "findInFrame").mockImplementation(async (frame, values) => {
    const found = await read(frame, values)
    if (when === "after the read") await turn()
    else {
      const paint = found.shown.evaluateHandle.bind(found.shown)
      found.shown.evaluateHandle = async (pageFunction, arg) => {
        const painted = await paint(pageFunction, arg)
        await turn()
        return painted
      }
    }
    return found
  })
  try {
    return await capturePage(page, ["hunter2"])
  } finally {
    spy.mockRestore()
  }
}

/** Not on screen as it is, so only looked for: what 1.7.0 dropped footage for still does. */
const UNSEEN: readonly Shown[] = [
  { name: "not displayed", secret: "hunter2", html: `<div style="display:none">hunter2</div>` },
  { name: "an option that shows its label", secret: "hunter2", html: `<select><option label="x">hunter2</option></select>` },
]

/** Short and common secrets, and text that is only like a secret. None of it may be painted. */
const SECRETS = ["admin", "Test", "1234", "password", "hunter2", "swordfish", "correct horse battery"]
const HARMLESS = `<h1>ADMIN Admin</h1><p>test TEST <span style="text-transform:uppercase">Password</span> PassWord forgot Password?</p>
<p>ad<b>m</b>in 12 34 <b>12</b><b>34</b> hunter 3.0 hunter <b>3</b> Swordfish correct horse</p>
<nav><a>1</a><a>2</a><a>3</a><a>4</a></nav>
<style>p::after{content:" Admin"}</style><input placeholder="Admin TEST"><select><option>Password</option></select><img src="data:," alt="TEST">
<div>hun</div><div style="display:none">x</div><div>ter</div>
<div style="display:none">hun</div><div style="display:none">ter2</div><script type="application/json">"hunter2"</script>
<img src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/>" alt="hunter2"><select><option>one</option><option>hun</option><option>ter2</option></select>`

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
 * Where the text in `#s` is drawn inside the window, in its shadow root too; the
 * box of `#s` when no text is drawn there, as for a field or an image, or when it
 * is marked `data-box` because its letters' rectangles reach past what they draw. Walked
 * with a tree walker, which a page's form fields cannot mislead.
 */
async function placesOf(page: Page, id: string): Promise<{ x: number; y: number; width: number; height: number }[]> {
  const textRects = (root: Element): { x: number; y: number; width: number; height: number }[] => {
    const rects: DOMRect[] = []
    const range = new Range()
    const shadowOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(HTMLElement.prototype), "shadowRoot")!.get!
    const collect = (from: Node): void => {
      const walker = document.createTreeWalker(from)
      for (let node: Node | null = walker.currentNode; node !== null; node = walker.nextNode()) {
        if (node instanceof Text) {
          if (node.data.trim() === "" || node.parentElement?.localName === "option") continue
          // Only what draws: not hidden text, and not the spaces at either end.
          if (node.parentElement !== null && getComputedStyle(node.parentElement).visibility === "hidden") continue
          range.setStart(node, node.data.search(/\S/))
          range.setEnd(node, node.data.trimEnd().length)
          rects.push(...Array.from(range.getClientRects()))
        } else if (node instanceof HTMLElement) {
          const shadow = shadowOf.call(node) as ShadowRoot | null
          if (shadow !== null) collect(shadow)
        }
      }
    }
    if (!root.hasAttribute("data-box")) collect(root)
    return (rects.length > 0 ? rects : [HTMLElement.prototype.getBoundingClientRect.call(root)])
      .map(({ left, top, right, bottom }) => ({
        x: Math.max(left, 0),
        y: Math.max(top, 0),
        width: Math.min(right, innerWidth) - Math.max(left, 0),
        height: Math.min(bottom, innerHeight) - Math.max(top, 0),
      }))
      .filter((rect) => rect.width > 3 && rect.height > 3)
  }
  for (const frame of page.frames()) {
    if ((await frame.locator(id).count()) === 0) continue
    const inside = await frame.locator(id).evaluate(textRects)
    const holder = frame === page.mainFrame() ? { x: 0, y: 0 } : (await (await frame.frameElement()).boundingBox())!
    return inside.map((rect) => ({ ...rect, x: rect.x + holder.x, y: rect.y + holder.y }))
  }
  return []
}

/** What becomes of the footage of a step that brings `html` onto the page: "kept", or why not. */
async function footageOf(html: string, secrets: readonly string[]) {
  const page = await openPage("<h1>start</h1>")
  try {
    const recorder = await FootageRecorder.start(page)
    await recorder.begin(secrets)
    await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body><h1>next</h1>${html}`)}`)
    await page.locator("h1").first().click()
    await page.waitForTimeout(300)
    const ended = await recorder.end(secrets)
    return typeof ended === "function" ? "kept" : ended
  } finally {
    await page.close()
  }
}

describe("a secret shown on a page", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it.each(SHOWN)("is painted over and keeps no footage: $name", async ({ name, secret, html }) => {
    if (channel === undefined) return
    const page = await openPage(html)
    try {
      const places = await placesOf(page, "#s")
      expect(places.length).toBeGreaterThan(0)
      const { screenshot } = await capturePage(page, [secret])
      expect(screenshot).toBeDefined()
      if (KEEP !== undefined) writeFileSync(join(KEEP, `${channel}-${name.replace(/\W+/g, "-")}.jpg`), screenshot!)
      for (const share of await paint(screenshot!, places)) expect(share).toBeGreaterThan(0.97)
      for (const share of await paint(screenshot!, await placesOf(page, "#o"))) expect(share).toBeLessThan(0.1)
      expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
      expect(await showsSensitive(page, [secret])).toBe(true)
      expect(await footageOf(html, [secret])).toBe("secret_on_page")
    } finally {
      await page.close()
    }
  })

  it.each(LEFT_OUT)("leaves the screenshot out: $name", async ({ secret, html, note, move }) => {
    if (channel === undefined) return
    const page = await openPage(html)
    try {
      const capture = await captureMoving(page, secret, move)
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe(note)
      expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
      expect(await footageOf(html, [secret])).toBe("secret_on_page")
    } finally {
      await page.close()
    }
  })

  it.each(UNSEEN)("keeps no footage of what it does not show: $name", async ({ secret, html }) => {
    if (channel === undefined) return
    expect(await footageOf(html, [secret])).toBe("secret_on_page")
  })

  it("paints the option of an open list where it is drawn", async () => {
    // Only Chromium draws an open list in the page.
    if (channel === undefined || channel === "firefox") return
    const page = await openPage(`<style>select,::picker(select){appearance:base-select}</style><select><option>one</option><option id="s">hunter2</option></select>`)
    try {
      await page.locator("select").click()
      await expect.poll(() => page.locator("#s").isVisible()).toBe(true)
      const { screenshot } = await capturePage(page, ["hunter2"])
      const box = await page.locator("#s").boundingBox()
      expect((await paint(screenshot!, [box!]))[0]).toBeGreaterThan(0.9)
    } finally {
      await page.close()
    }
  })

  it("does not count a frame it cannot read in time as clean", async () => {
    if (channel === undefined) return
    const spy = vi.spyOn(shownSecret, "findInFrame").mockReturnValue(new Promise(() => undefined))
    const page = await openPage("<h1>nothing here</h1>")
    try {
      expect(await showsSensitive(page, ["hunter2"])).toBeNull()
      const capture = await capturePage(page, ["hunter2"])
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe("No screenshot: the page could not be checked for secrets in time.")
      expect(await footageOf("<p>nothing</p>", ["hunter2"])).toBeNull()
    } finally {
      spy.mockRestore()
      await page.close()
    }
  })

  it("does not read a page with more text than it can compare", async () => {
    if (channel === undefined) return
    const page = await openPage("<h1>log</h1><pre></pre>")
    const fill = (length: number) => page.locator("pre").evaluate((element, length) => (element.textContent = "line ".repeat(length / 5)), length)
    try {
      await fill(4_000_000)
      expect(await showsSensitive(page, ["hunter2"])).toBe(false)
      await fill(5_000_005)
      expect(await showsSensitive(page, ["hunter2"])).toBeNull()
      const capture = await capturePage(page, ["hunter2"], { screenshot: true, ariaSnapshot: "x" })
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe("No screenshot: the page shows too much text to check for secrets.")
    } finally {
      await page.close()
    }
  })

  it("keeps no screenshot when a painted frame cannot tell where it is", async () => {
    if (channel === undefined) return
    const page = await openPage(`<iframe srcdoc="<p>hunter2</p>"></iframe>`)
    try {
      expect((await capturePage(page, ["hunter2"])).screenshot).toBeDefined()
      const spy = vi.spyOn(page.frames()[1]!, "frameElement").mockRejectedValue(new Error("no element"))
      try {
        const capture = await capturePage(page, ["hunter2"])
        expect(capture.screenshot).toBeUndefined()
        expect(capture.note).toBe("No screenshot: the page could not be checked for secrets in time.")
      } finally {
        spy.mockRestore()
      }
    } finally {
      await page.close()
    }
  })

  it("keeps no screenshot when it finds more marks than it set", async () => {
    if (channel === undefined) return
    const page = await openPage(`<p data-apiweave-sensitive>its own</p><p>hunter2</p>`)
    try {
      const capture = await capturePage(page, ["hunter2"])
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe("No screenshot: what had to be covered on this page could not be found again.")
    } finally {
      await page.close()
    }
  })

  it.each(LOGINS)("keeps the picture of a login page that is $name, until the password is also shown as text", async ({ page: html, note, move }) => {
    if (channel === undefined) return
    for (const [also, expected] of [["", undefined], ["<p>hunter2</p>", note]] as const) {
      const page = await openPage(html(also))
      try {
        const capture = await captureMoving(page, "hunter2", move)
        expect(capture.note).toBe(expected)
        expect(capture.screenshot !== undefined).toBe(expected === undefined)
        expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
        // A typed password still costs the step's moving pictures.
        expect(await showsSensitive(page, ["hunter2"])).toBe(true)
      } finally {
        await page.close()
      }
    }
  })

  it("takes the same picture whatever was typed, also where a style asks for the text", async () => {
    if (channel === undefined) return
    const pictures: (Buffer | undefined)[] = []
    for (const value of ["hunter2", "WMWMWMW"]) {
      const page = await openPage(
        `<style>html{zoom:1.5}input{-webkit-text-security:none!important}</style><input type="password" value="${value}" style="font-size:24px">`,
      )
      try {
        pictures.push((await capturePage(page, [value])).screenshot)
      } finally {
        await page.close()
      }
    }
    expect(pictures[0]).toBeDefined()
    expect(pictures[0]!.equals(pictures[1]!)).toBe(true)
  })

  it.each(["after the read", "after the paint"] as const)("paints a password field the page turns into a text field %s", async (when) => {
    if (channel === undefined) return
    const page = await openPage(PASSWORD)
    try {
      const { screenshot } = await captureTurning(page, when)
      expect(await page.locator("#s").getAttribute("type")).toBe("text")
      expect((await paint(screenshot!, [(await page.locator("#s").boundingBox())!]))[0]).toBeGreaterThan(0.97)
    } finally {
      await page.close()
    }
  })

  it.each([
    ["at the picture", "still", PASSWORD, MOVING],
    ["after the read", "zoomed", `<style>html{zoom:1.5}</style>${PASSWORD}`, ZOOMED],
    ["after the paint", "zoomed", `<style>html{zoom:1.5}</style>${PASSWORD}`, MOVING],
    ["after the paint", "sliding in", `${SLIDE}<form style="animation:m 1s linear infinite alternate">${PASSWORD}</form>`, MOVING],
  ] as const)("keeps no picture when a password field turns into a text field %s on a page that is %s", async (when, state, html, note) => {
    if (channel === undefined) return
    const page = await openPage(html)
    // Sliding: move it at the picture as well, as for the pages left out above.
    const take = page.screenshot.bind(page)
    if (state === "sliding in") {
      page.screenshot = async (options) => {
        await page.locator("form").evaluate((form) => form.style.setProperty("margin-top", "37px", "important"))
        return take(options)
      }
    }
    try {
      const capture = await captureTurning(page, when)
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe(note)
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
      expect(await footageOf(HARMLESS, SECRETS)).toBe("kept")
    } finally {
      await page.close()
    }
  })
})
