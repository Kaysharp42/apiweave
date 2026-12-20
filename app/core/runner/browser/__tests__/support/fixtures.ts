import type { Page } from "playwright-core"
import type { Write } from "./fixture_server"

export interface Fixture {
  readonly name: string
  readonly path: string
  readonly steps: number
  readonly html: (order: readonly string[]) => string
  readonly drive: (page: Page) => Promise<void>
  readonly expected: readonly Write[]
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

export const FIXTURES: readonly Fixture[] = [rowA02, canvasZone, pageEscape]
