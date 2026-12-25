// The local site and API the release checks run against. Node built-ins only.
import { createServer } from "node:http"
import { PASSWORD } from "./check-cli-cases.mjs"

const html = (body) => `<!doctype html><meta charset="utf-8"><title>Fixture</title>${body}`
const FORM = html(`<h1>Order</h1><p id="shown">Shown</p><p id="hidden" hidden>Hidden</p>
<button>Save</button><button>Save</button>
<form action="/submitted"><label>When <input type="date" name="when"></label>
<label>Amount <input type="range" name="amount" min="0" max="100"></label>
<label>Name <input name="name"></label><label>Password <input type="password" name="pw"></label>
<label>Size <select name="size"><option>Small</option><option>Large</option></select></label>
<label><input type="checkbox" name="gift"> Gift</label><button>Send</button></form>`)
const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** What the server received, so the server judges the browser steps and not the page's own script. */
function submittedPage(query) {
  const received = ["when", "amount", "name", "size", "gift"].map((key) => query.get(key) ?? "")
  // Only the verdict on the password: the page is captured and scanned for leaks.
  received.push(query.get("pw") === PASSWORD ? "password ok" : "password wrong")
  return html(`<h1>${escapeHtml(received.join(" | "))}</h1>`)
}

let hung = () => {}

function handle(request, response) {
  const url = new URL(request.url, "http://fixture")
  const send = (status, type, body) => response.writeHead(status, { "content-type": type }).end(body)
  const json = (status, value) => send(status, "application/json", JSON.stringify(value))
  switch (url.pathname) {
    case "/form": return send(200, "text/html", FORM)
    case "/submitted": return send(200, "text/html", submittedPage(url.searchParams))
    case "/api/item": return json(200, { id: 7, name: "Widget", signature: request.headers["x-signature"] ?? null })
    case "/api/echo": return json(200, { seen: request.headers["x-check"] ?? null })
    case "/api/500": return json(500, { error: "broken" })
    case "/api/hang": return hung()
    case "/api/slow": return void setTimeout(() => json(200, {}), 5_000).unref()
    default: return json(404, { error: "not found" })
  }
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${server.address().port}`
}

/**
 * `baseUrl` answers; `closedUrl` is a port that was free a moment ago, where nothing does.
 * `onHang` is told when a request to `/api/hang` arrives, which is never answered.
 */
export async function startFixtureServer() {
  const server = createServer(handle)
  const baseUrl = await listen(server)
  const unused = createServer()
  const closedUrl = `${await listen(unused)}/`
  await new Promise((resolve) => unused.close(resolve))
  const close = () => {
    server.closeAllConnections()
    server.close()
  }
  return { baseUrl, closedUrl, close, onHang: (listener) => (hung = listener) }
}
