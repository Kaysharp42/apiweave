import type { Page } from "playwright-core"
import type { BrowserNeedsReviewReason } from "@shared/types/BrowserNeedsReviewReason"
import type { Write } from "./fixture_server"

export interface Fixture {
  readonly name: string
  readonly path: string
  readonly steps: number
  readonly html: (order: readonly string[]) => string
  /** POST paths that answer with a page, for a fixture whose form posts back to itself or to its save address. */
  readonly post?: Readonly<Record<string, (body: URLSearchParams) => string>>
  readonly drive: (page: Page) => Promise<void>
  readonly expected: readonly Write[]
  /** The CLI exit code a replay is expected to return; defaults to a passing run. */
  readonly expectedExitCode?: number
  /** The needs-review reasons recording is expected to produce, in order; defaults to none. */
  readonly expectedNeedsReview?: readonly BrowserNeedsReviewReason[]
}

const POST_SCRIPT = `
const post = (path, body) => {
  const xhr = new XMLHttpRequest()
  xhr.open("POST", path, false)
  if (body !== undefined) {
    xhr.setRequestHeader("content-type", "application/json")
    xhr.send(JSON.stringify(body))
  } else {
    xhr.send()
  }
}
`

const DEFAULT_ROWS = ["A01", "A02", "A03"] as const

const rowA02: Fixture = {
  name: "rowA02",
  path: "/rows",
  steps: 1,
  html: (order) => {
    const ids = order.length > 0 ? order : DEFAULT_ROWS
    const rows = ids.map((id) => `<tr><td>${id}</td><td><button type="button">Edit</button></td></tr>`).join("")
    return `<!doctype html><meta charset="utf-8"><title>Orders</title>
<table><thead><tr><th>Order</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table>
<script>(() => {
  ${POST_SCRIPT}
  for (const button of document.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      const row = button.closest("tr")
      const id = row === null ? "" : (row.querySelector("td")?.textContent ?? "").trim()
      post("/rows/" + encodeURIComponent(id))
    })
  }
})()</script>`
  },
  drive: async (page) => {
    await page.locator("tr", { hasText: "A02" }).getByRole("button", { name: "Edit" }).click()
  },
  expected: [{ path: "/rows/A02", row: "A02", body: null }],
}

const canvasZone: Fixture = {
  name: "canvasZone",
  path: "/canvas",
  steps: 1,
  html: () => `<!doctype html><meta charset="utf-8"><title>Canvas zone</title>
<style>body{margin:0}canvas{display:block}</style>
<canvas width="240" height="100"></canvas>
<script>(() => {
  ${POST_SCRIPT}
  const canvas = document.querySelector("canvas")
  canvas.addEventListener("click", (event) => {
    post("/zone", { zone: event.offsetX < 80 ? "left" : "other" })
  })
})()</script>`,
  drive: async (page) => {
    const box = await page.locator("canvas").boundingBox()
    if (box === null) throw new Error("canvas has no bounding box")
    await page.mouse.click(box.x + 20, box.y + 50)
  },
  expected: [{ path: "/zone", row: null, body: { zone: "left" } }],
}

const pageEscape: Fixture = {
  name: "pageEscape",
  path: "/escape",
  steps: 1,
  html: () => `<!doctype html><meta charset="utf-8"><title>Escape</title>
<h1>Review</h1><p>Press Escape to close.</p>
<script>(() => {
  ${POST_SCRIPT}
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") post("/close")
  })
})()</script>`,
  drive: async (page) => {
    await page.keyboard.press("Escape")
  },
  expected: [{ path: "/close", row: null, body: null }],
}

const imageMap: Fixture = {
  name: "imageMap",
  path: "/map",
  steps: 1,
  expectedExitCode: 1,
  expectedNeedsReview: ["image-map"],
  html: () => `<!doctype html><meta charset="utf-8"><title>Image map</title>
<style>body{margin:0}img{display:block;width:200px;height:100px}</style>
<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="Map" width="200" height="100" usemap="#zones">
<map name="zones"><area shape="rect" coords="0,0,200,100" href="#" alt="Zone A"></map>
<script>(() => {
  ${POST_SCRIPT}
  document.querySelector("area").addEventListener("click", (event) => {
    event.preventDefault()
    post("/map/A")
  })
})()</script>`,
  drive: async (page) => {
    const box = await page.locator("img").boundingBox()
    if (box === null) throw new Error("image map has no bounding box")
    await page.mouse.click(box.x + 20, box.y + 20)
  },
  expected: [{ path: "/map/A", row: null, body: null }],
}

const selectNone: Fixture = {
  name: "selectNone",
  path: "/select-none",
  steps: 2,
  expectedExitCode: 1,
  expectedNeedsReview: ["unsupported-action"],
  html: () => `<!doctype html><meta charset="utf-8"><title>Select none</title>
<label for="tags">Tags</label>
<select id="tags" multiple><option value="a">A</option><option value="b">B</option><option value="c">C</option></select>
<script>(() => {
  ${POST_SCRIPT}
  const select = document.getElementById("tags")
  select.addEventListener("change", () => {
    const values = Array.from(select.selectedOptions).map((option) => option.value)
    post("/selected", values)
  })
})()</script>`,
  drive: async (page) => {
    await page.getByLabel("Tags").selectOption(["a", "b"])
    await page.getByLabel("Tags").selectOption([])
  },
  expected: [
    { path: "/selected", row: null, body: ["a", "b"] },
    { path: "/selected", row: null, body: [] },
  ],
}

const postbackPage = (country: string): string => {
  const countries = ["AA", "BB"].map((code) => `<option${code === country ? " selected" : ""}>${code}</option>`).join("")
  const cities = (country === "BB" ? ["", "North", "Harbor"] : ["", "South", "Harbor"])
    .map((city) => `<option>${city}</option>`)
    .join("")
  return `<!doctype html><meta charset="utf-8"><title>Postback</title>
<form method="post" action="/postback"><label for="country">Country</label><select id="country" name="country" onchange="this.form.submit()">${countries}</select></form>
<form method="post" action="/save"><input type="hidden" name="country" value="${country}"><label for="city">City</label><select id="city" name="city">${cities}</select><button>Send</button></form>`
}

const postback: Fixture = {
  name: "postback",
  path: "/postback",
  steps: 3,
  html: () => postbackPage("AA"),
  post: {
    "/postback": (body) => postbackPage(body.get("country") === "BB" ? "BB" : "AA"),
    "/save": () => `<!doctype html><meta charset="utf-8"><title>Saved</title><h1>Saved</h1>`,
  },
  drive: async (page) => {
    await page.getByLabel("Country").selectOption("BB")
    await page.getByLabel("City").selectOption("Harbor")
    await page.getByRole("button", { name: "Send" }).click()
  },
  expected: [{ path: "/save", row: null, body: "country=BB&city=Harbor" }],
}

export const FIXTURES: readonly Fixture[] = [rowA02, canvasZone, pageEscape, imageMap, selectNone, postback]
