// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type { Browser, Frame, Locator, Page } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { capturePage, pageAddress, rememberSecretField } from "../capture"
import { launchChannel } from "../launch_channel"

const SHOWN_SECRET = "tok-visible-5519"
const SHADOW_SECRET = "tok-shadow-8823"
const FRAME_SECRET = "tok-in-frame-4417"
const FRAME_PASSWORD = "frame-password-9931"

/** The secret on show twice — as text and in a field — with plenty of other text around it. */
const PAGE = `<!doctype html><title>Keys</title>
<h1>Keys</h1>
<p>Your token is <b id="shown">${SHOWN_SECRET}</b> — keep it safe.</p>
<label for="f">Token</label><input id="f" value="${SHOWN_SECRET}" style="width:300px">
<p>Unrelated text that stays visible.</p>`

/** A web-component UI: the secret is a text node inside an open shadow root, put there by the test. */
const SHADOW_PAGE = `<!doctype html><title>Shadow</title>
<h1>Keys</h1>
<div id="host"></div>
<p>Unrelated text that stays visible.</p>`

/** The secret in a frame rather than the page, which is what a page-level locator cannot reach. */
const FRAMED_PAGE = `<!doctype html><title>Framed</title>
<h1>Keys</h1>
<iframe id="inner" style="width:400px;height:120px;border:0" srcdoc="<p>Your token is <b>${FRAME_SECRET}</b></p>"></iframe>
<p>Unrelated text that stays visible.</p>`

/** A password field in a frame: Playwright's page-level password locator does not enter one. */
const FRAMED_PASSWORD_PAGE = `<!doctype html><title>Framed password</title>
<h1>Keys</h1>
<iframe id="inner" style="width:400px;height:120px;border:0" srcdoc="<input type=password value=${FRAME_PASSWORD} style=width:300px>"></iframe>`

let channel: BrowserChannel | undefined
let browser: Browser | undefined
let page: Page
let silentServer: Server | undefined
let silentServerPort = 0
let frameRequested: () => void = () => undefined
let requestedFrame = new Promise<void>((resolve) => {
  frameRequested = resolve
})

beforeAll(async () => {
  channel = await findTestBrowser()
  if (channel === undefined) return
  silentServer = createServer((request, response) => {
    if (request.url === "/busy-frame") {
      frameRequested()
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><h1>working</h1><script>const end=Date.now()+2600;while(Date.now()<end){}</script>`)
      return
    }
    if (request.url === "/closed-shadow") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          `<!doctype html><title>Closed shadow</title><h1>Closed</h1><div id="host"></div><script>const root=document.getElementById("host").attachShadow({mode:"closed"});const frame=document.createElement("iframe");frame.src="http://localhost:${silentServerPort}/busy-frame";frame.style="width:400px;height:150px";root.append(frame)</script>`,
        )
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => silentServer!.listen(0, "127.0.0.1", resolve))
  silentServerPort = (silentServer.address() as AddressInfo).port
  browser = await launchChannel(channel, { headless: true })
  page = await browser.newPage({ viewport: { width: 800, height: 400 } })
  await page.setContent(PAGE)
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await browser?.close()
  silentServer?.closeAllConnections()
  if (silentServer !== undefined) await new Promise<void>((resolve) => silentServer!.close(() => resolve()))
})

/** A page of its own, so a test's content cannot disturb the shared page. */
async function openPage(html: string): Promise<Page> {
  const created = await browser!.newPage({ viewport: { width: 800, height: 400 } })
  await created.setContent(html)
  return created
}

describe("capturePage", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it("paints over what shows a sensitive value, and leaves the page as it was", async (context) => {
    if (channel === undefined) context.skip()
    const plain = await capturePage(page, [])
    const masked = await capturePage(page, [SHOWN_SECRET])
    expect(plain.screenshot).toBeDefined()
    expect(masked.screenshot).toBeDefined()
    expect(masked.screenshot!.equals(plain.screenshot!)).toBe(false)
    // The marks used to find those elements are gone again.
    expect(await page.locator("[data-apiweave-sensitive]").count()).toBe(0)
    // The snapshot is masked before capturePage returns it and before it is capped.
    expect(masked.ariaSnapshot).not.toContain(SHOWN_SECRET)
    expect(masked.ariaSnapshot).toContain("<SECRET>")
  })

  it("does not paint over anything for a value the page does not show, or one too short to mask", async (context) => {
    if (channel === undefined) context.skip()
    const plain = await capturePage(page, [])
    const unrelated = await capturePage(page, ["not-on-this-page", "Key"])
    expect(unrelated.screenshot!.equals(plain.screenshot!)).toBe(true)
  })

  it("leaves the screenshot out when not asked for", async (context) => {
    if (channel === undefined) context.skip()
    const capture = await capturePage(page, [SHOWN_SECRET], { screenshot: false })
    expect(capture.screenshot).toBeUndefined()
    expect(capture.note).toBeUndefined()
    expect(capture.ariaSnapshot).toContain("Keys")
  })

  it("keeps the ARIA snapshot it is given instead of reading the page again", async (context) => {
    if (channel === undefined) context.skip()
    const given = await capturePage(page, [], { screenshot: false, ariaSnapshot: "- generic: already read" })
    expect(given.ariaSnapshot).toBe("- generic: already read")
    expect(given.note).toBeUndefined()
    // An empty given snapshot is no snapshot: the page is read as before.
    const read = await capturePage(page, [], { screenshot: false, ariaSnapshot: "" })
    expect(read.ariaSnapshot).toContain("Keys")
  })

  it("paints over a secret shown inside an open shadow root", async (context) => {
    if (channel === undefined) context.skip()
    const shadow = await openPage(SHADOW_PAGE)
    try {
      await shadow.evaluate((secret: string) => {
        const host = document.querySelector("#host")
        const root = host instanceof HTMLElement ? host.attachShadow({ mode: "open" }) : null
        if (root === null) return
        const shown = document.createElement("p")
        shown.textContent = `Your token is ${secret}`
        root.append(shown)
      }, SHADOW_SECRET)
      // A CSS locator pierces an open shadow root, which is why one mark locator
      // per frame is enough to paint over what is inside one.
      await shadow.evaluate(() => {
        document.querySelector("#host")?.shadowRoot?.querySelector("p")?.setAttribute("data-apiweave-sensitive", "0")
      })
      expect(await shadow.locator("[data-apiweave-sensitive]").count()).toBe(1)
      await shadow.evaluate(() => {
        document.querySelector("#host")?.shadowRoot?.querySelector("p")?.removeAttribute("data-apiweave-sensitive")
      })
      const plain = await capturePage(shadow, [])
      const masked = await capturePage(shadow, [SHADOW_SECRET])
      expect(masked.screenshot).toBeDefined()
      expect(masked.screenshot!.equals(plain.screenshot!)).toBe(false)
      // The mark inside the shadow tree was cleared too.
      expect(await shadow.locator("[data-apiweave-sensitive]").count()).toBe(0)
    } finally {
      await shadow.close()
    }
  })

  it("paints over a secret shown inside an iframe", async (context) => {
    if (channel === undefined) context.skip()
    const framed = await openPage(FRAMED_PAGE)
    try {
      // The secret is in the frame, past the reach of a page-level locator.
      expect(await framed.locator(`text=${FRAME_SECRET}`).count()).toBe(0)
      expect(await framed.frames()[1]!.locator(`text=${FRAME_SECRET}`).count()).toBe(1)
      const plain = await capturePage(framed, [])
      const masked = await capturePage(framed, [FRAME_SECRET])
      expect(masked.screenshot).toBeDefined()
      expect(masked.screenshot!.equals(plain.screenshot!)).toBe(false)
      // Every frame was left as it was.
      for (const frame of framed.frames()) expect(await frame.locator("[data-apiweave-sensitive]").count()).toBe(0)
    } finally {
      await framed.close()
    }
  })

  it("paints over a password field inside an iframe", async (context) => {
    if (channel === undefined) context.skip()
    const framed = await openPage(FRAMED_PASSWORD_PAGE)
    try {
      // A page-level password locator does not enter the frame; the frame's does.
      expect(await framed.locator('input[type="password" i]').count()).toBe(0)
      expect(await framed.frames()[1]!.locator('input[type="password" i]').count()).toBe(1)
      // The password rule needs no value, so a plain screenshot of the same page
      // is what an unmasked capture would look like.
      const unmasked = await framed.screenshot({ type: "jpeg", quality: 70 })
      const capture = await capturePage(framed, [])
      expect(capture.screenshot).toBeDefined()
      expect(capture.screenshot!.equals(unmasked)).toBe(false)
    } finally {
      await framed.close()
    }
  })
  it("keeps the screenshot when an iframe failed to load, and paints over a secret field", async (context) => {
    if (channel === undefined) context.skip()
    const failed = await openPage(
      `<!doctype html><title>Failed frame</title><label for="f">Token</label><input id="f" value="${SHOWN_SECRET}" style="width:300px"><iframe src="http://127.0.0.1:1/" style="width:200px;height:80px;border:0"></iframe><p>Unrelated text that stays visible.</p>`,
    )
    try {
      const plain = await capturePage(failed, [])
      const masked = await capturePage(failed, [SHOWN_SECRET])
      expect(plain.screenshot).toBeDefined()
      expect(masked.screenshot).toBeDefined()
      expect(masked.screenshot!.equals(plain.screenshot!)).toBe(false)
      expect(await failed.locator("[data-apiweave-sensitive]").count()).toBe(0)
    } finally {
      await failed.close()
    }
  })

  it("takes no screenshot when a remembered secret field does not answer", async (context) => {
    if (channel === undefined) context.skip()
    const stuck = await openPage(PAGE)
    try {
      const unanswered = { count: () => new Promise<number>(() => undefined) } as unknown as Locator
      rememberSecretField(stuck, unanswered)
      const capture = await capturePage(stuck, [])
      expect(capture.screenshot).toBeUndefined()
      expect(capture.note).toBe("No screenshot: the page could not be checked for secrets in time.")
    } finally {
      await stuck.close()
    }
  })

  it("takes no screenshot when a silent frame inside a closed shadow root cannot be masked, and removes its mark", async (context) => {
    if (channel === undefined) context.skip()
    requestedFrame = new Promise<void>((resolve) => {
      frameRequested = resolve
    })
    const closed = await browser!.newPage({ viewport: { width: 800, height: 400 } })
    try {
      await closed.goto(`http://127.0.0.1:${silentServerPort}/closed-shadow`, { waitUntil: "commit" })
      await Promise.race([
        requestedFrame,
        new Promise<void>((_, reject) => setTimeout(() => reject(new Error("the frame was not requested")), 5_000)),
      ])
      await closed.waitForTimeout(150)
      const frame = closed.frames().find((candidate) => candidate !== closed.mainFrame())
      expect(frame).toBeDefined()
      const capture = await capturePage(closed, [], { screenshot: true, ariaSnapshot: "- heading \"Closed\"" })
      expect(capture.screenshot).toBeUndefined()
      // While the inner frame loads, the outer one answers on some computers and not on others.
      expect([
        "No screenshot: the page could not be checked for secrets in time.",
        "No screenshot: what had to be covered on this page could not be found again.",
      ]).toContain(capture.note)
      const element = await frame!.frameElement()
      try {
        expect(await element.evaluate((node) => node.hasAttribute("data-apiweave-sensitive"))).toBe(false)
      } finally {
        await element.dispose().catch(() => undefined)
      }
    } finally {
      await closed.close().catch(() => undefined)
    }
  })

  it("treats a detached frame as gone, not silent, and still takes the screenshot", async () => {
    const passwordLocator = {} as Locator
    const mainFrame = {
      evaluate: async () => true,
      locator: () => passwordLocator,
      isDetached: () => false,
    } as unknown as Frame
    const frameElement = vi.fn(() => Promise.reject(new Error("Frame was detached")))
    const detachedFrame = {
      evaluate: async () => {
        throw new Error("Frame was detached")
      },
      isDetached: () => true,
      parentFrame: () => mainFrame,
      frameElement,
    } as unknown as Frame
    const stub = {
      context: () => ({ browser: () => null }),
      url: () => "http://example.test/",
      frames: () => [mainFrame, detachedFrame],
      mainFrame: () => mainFrame,
      screenshot: async () => Buffer.from([1, 2, 3]),
    } as unknown as Page
    const capture = await capturePage(stub, [], { screenshot: true, ariaSnapshot: '- heading "x"' })
    expect(capture.screenshot).toBeDefined()
    expect(capture.note).toBeUndefined()
    expect(frameElement).not.toHaveBeenCalled()
  })

  it("reads a Firefox page's error answer and address from the same document, or reports the address unknown at the limit", async () => {
    const failed = "http://race-user:race-pass@failed.test/path?token=race-marker"
    const good = "https://good.test/after"
    let attempts = 0
    const raced = {
      context: () => ({ browser: () => ({ browserType: () => ({ name: () => "firefox" }) }) }),
      isClosed: () => false,
      url: () => failed,
      evaluate: () => {
        attempts += 1
        if (attempts === 1) return Promise.reject(new Error("Execution context was destroyed, most likely because of a navigation"))
        return Promise.resolve({ failed: false, url: good })
      },
    } as unknown as Page
    expect(await pageAddress(raced)).toBe(good)
    expect(attempts).toBe(2)

    vi.useFakeTimers()
    try {
      const silent = {
        context: () => ({ browser: () => ({ browserType: () => ({ name: () => "firefox" }) }) }),
        isClosed: () => false,
        url: () => good,
        evaluate: () => new Promise(() => undefined),
      } as unknown as Page
      const pending = pageAddress(silent)
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(pending).resolves.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
