import { once } from "node:events"
import http, { type ClientRequest, type IncomingHttpHeaders } from "node:http"
import https from "node:https"
import { pipeline, type Duplex } from "node:stream"
import type { TLSSocket } from "node:tls"
import { isOwnUser } from "../../web/peer_user"
import type { BrowserProxy } from "./session"

/** A loopback proxy that adds the real proxy's login and refuses upstream 407s. */
export interface ProxyRelay {
  readonly server: string
  close(): void
  /** An upstream proxy answered 407; sticky for the relay's life. */
  loginRefused(): boolean
  /** Whether the latest upstream proxy connection attempt failed before it connected. */
  proxyUnreachable(): boolean
  /** Monotonic counts of upstream refusals and failed attempts, to check what one navigation raised. */
  state(): { readonly refused: number; readonly unreachable: number }
}

/** Room for large SSO/intranet headers; Node's 16 KB default made the relay answer 431 itself. */
const MAX_HEADER_SIZE = 256 * 1024

const HOP_BY_HOP = new Set(
  "connection keep-alive proxy-authenticate proxy-authorization proxy-connection te trailer transfer-encoding upgrade".split(" "),
)

function connectionTokens(headers: IncomingHttpHeaders): ReadonlySet<string> {
  const raw = headers["connection"]
  return new Set((Array.isArray(raw) ? raw.join(",") : raw ?? "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean))
}

/** Raw headers for one hop: no hop-by-hop headers, no Connection-nominated ones, then `extra`. */
function filterHeaders(raw: readonly string[], tokens: ReadonlySet<string>, extra: readonly (readonly [string, string])[] = []): string[] {
  const out: string[] = []
  for (let index = 0; index < raw.length; index += 2) {
    const name = raw[index] ?? ""
    const lower = name.toLowerCase()
    if (HOP_BY_HOP.has(lower) || tokens.has(lower)) continue
    out.push(name, raw[index + 1] ?? "")
  }
  for (const [name, value] of extra) out.push(name, value)
  return out
}

/** Copy one direction; let the peer flush after a clean end, else destroy it. */
function bridge(from: Duplex, to: Duplex): void {
  from.pipe(to)
  const stop = (): void => {
    if (from.readableEnded && !to.writableFinished) to.once("finish", () => to.destroy())
    else to.destroy()
  }
  from.once("close", stop)
  from.once("error", () => to.destroy())
}

/** Start a loopback proxy for a proxy that has a username and password. */
export async function startProxyRelay(proxy: BrowserProxy, ca?: readonly string[]): Promise<ProxyRelay> {
  let upstreamUrl: URL
  try {
    upstreamUrl = new URL(proxy.server)
  } catch {
    throw new Error("the proxy must be an http:// or https:// URL")
  }
  if (upstreamUrl.protocol !== "http:" && upstreamUrl.protocol !== "https:") throw new Error("the proxy must be an http:// or https:// URL")
  const upstreamHost = upstreamUrl.hostname.replace(/^\[|\]$/g, "")
  const upstreamPort = Number(upstreamUrl.port === "" ? (upstreamUrl.protocol === "https:" ? 443 : 80) : upstreamUrl.port)
  const authorization = `Basic ${Buffer.from(`${proxy.username ?? ""}:${proxy.password ?? ""}`).toString("base64")}`
  const agent = upstreamUrl.protocol === "https:" ? new https.Agent({ keepAlive: true }) : new http.Agent({ keepAlive: true })
  // Do not reuse idle sockets: a kept-alive upstream may close one before the next request, and a POST cannot be replayed.
  agent.on("free", (socket) => socket.destroy())
  const sockets = new Set<Duplex>()
  const requests = new Set<ClientRequest>()
  let refused = false
  let unreachable = false
  let refusedCount = 0
  let unreachableCount = 0
  let closing = false

  const track = (socket: Duplex): void => {
    if (closing) return void socket.destroy()
    if (sockets.has(socket)) return
    sockets.add(socket)
    socket.once("close", () => sockets.delete(socket))
    socket.on("error", () => socket.destroy())
  }

  const upstreamRequest = (options: http.RequestOptions): ClientRequest => {
    const common: http.RequestOptions = {
      host: upstreamHost,
      port: upstreamPort,
      maxHeaderSize: MAX_HEADER_SIZE,
      agent: options.method === "CONNECT" ? false : agent,
      ...options,
    }
    const request = upstreamUrl.protocol === "https:"
      ? https.request({ ...common, ...(ca === undefined ? {} : { ca: [...ca] }) })
      : http.request(common)
    requests.add(request)
    request.once("close", () => requests.delete(request))
    // Upstream sockets are never reused, so each request gets a fresh connection state.
    request.once("socket", (socket) => {
      track(socket)
      let connected = false
      const onConnect = (): void => { connected = true; unreachable = false }
      if (upstreamUrl.protocol === "https:") (socket as TLSSocket).once("secureConnect", onConnect)
      else socket.once("connect", onConnect)
      socket.on("error", () => {
        if (!connected) {
          unreachable = true
          unreachableCount += 1
        }
      })
    })
    return request
  }

  // Any user of the computer can connect to a loopback port, and the relay adds the proxy login.
  const ownUser = new WeakMap<Duplex, Promise<boolean>>()
  /** Nothing is answered or connected before it is known that the connection is this user's. */
  const forOwnUser = (socket: Duplex, serve: () => void): void => {
    void ownUser.get(socket)?.then((own) => {
      if (!own) socket.destroy()
      else if (!socket.destroyed) serve()
    })
  }

  const server = http.createServer({ maxHeaderSize: MAX_HEADER_SIZE }, (request, response) => forOwnUser(request.socket, () => {
    const url = request.url ?? ""
    if (!/^http:\/\//i.test(url)) {
      request.socket.destroy()
      return
    }
    const bodyless = request.headers["content-length"] === undefined
      && request.headers["transfer-encoding"] === undefined
      && !["GET", "HEAD", "DELETE", "OPTIONS"].includes(request.method ?? "")
    const headers = filterHeaders(request.rawHeaders, connectionTokens(request.headers), [["proxy-authorization", authorization], ...(bodyless ? [["content-length", "0"] as const] : [])])
    let answered = false
    const upstream = upstreamRequest({ method: request.method, path: url, headers })
    response.on("close", () => { if (!response.writableFinished) upstream.destroy() })
    request.on("aborted", () => upstream.destroy())
    request.on("error", () => upstream.destroy())
    upstream.on("error", () => { if (!answered && !response.destroyed) response.destroy() })
    upstream.on("response", (upstreamResponse) => {
      answered = true
      if (upstreamResponse.statusCode === 407) {
        refused = true
        refusedCount += 1
        upstreamResponse.destroy()
        upstream.destroy()
        response.destroy()
        return
      }
      const status = upstreamResponse.statusCode ?? 502
      const responseHeaders = filterHeaders(upstreamResponse.rawHeaders, connectionTokens(upstreamResponse.headers))
      try {
        response.writeHead(status, upstreamResponse.statusMessage, responseHeaders)
      } catch {
        upstreamResponse.destroy()
        response.destroy()
        return
      }
      // Do not use flushHeaders(): it re-encodes raw non-ASCII header bytes (UTF-8 becomes double-encoded).
      response.write(Buffer.alloc(0))
      pipeline(upstreamResponse, response, () => upstream.destroy())
    })
    upstream.on("close", () => {
      request.unpipe(upstream)
      request.resume()
    })
    request.pipe(upstream)
  }))

  server.on("connect", (request, clientSocket, clientHead) => forOwnUser(clientSocket, () => {
    const target = request.url ?? ""
    if (target === "") {
      clientSocket.destroy()
      return
    }
    const upstream = upstreamRequest({ method: "CONNECT", path: target, headers: ["host", target, "proxy-authorization", authorization] })
    let answered = false
    const reject = (): void => {
      if (answered || clientSocket.destroyed) return
      answered = true
      clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
    }
    upstream.on("connect", (upstreamResponse, upstreamSocket, upstreamHead) => {
      if (upstreamResponse.statusCode !== 200) {
        if (upstreamResponse.statusCode === 407) {
          refused = true
          refusedCount += 1
        }
        upstreamSocket.destroy()
        reject()
        return
      }
      if (closing || clientSocket.destroyed) {
        upstreamSocket.destroy()
        clientSocket.destroy()
        return
      }
      answered = true
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      if (upstreamHead.length > 0) clientSocket.write(upstreamHead)
      if (clientHead.length > 0) upstreamSocket.write(clientHead)
      bridge(clientSocket, upstreamSocket)
      bridge(upstreamSocket, clientSocket)
    })
    upstream.on("error", () => clientSocket.destroy())
    upstream.on("close", () => { if (!answered && !clientSocket.destroyed) reject() })
    clientSocket.on("close", () => { if (!answered) upstream.destroy() })
    upstream.end()
  }))

  server.requestTimeout = 0
  server.on("clientError", (_error, socket) => socket.destroy())
  server.on("connection", (socket) => {
    track(socket)
    // Asked as the connection arrives, while the kernel still lists both of its ends.
    ownUser.set(socket, isOwnUser(socket))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  server.on("error", () => undefined)
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("the proxy relay did not listen on a port")

  const close = (): void => {
    if (closing) return
    closing = true
    for (const request of [...requests]) request.destroy()
    for (const socket of [...sockets]) socket.destroy()
    requests.clear()
    sockets.clear()
    agent.destroy()
    server.close()
  }
  return {
    server: `http://127.0.0.1:${address.port}`,
    close,
    loginRefused: () => refused,
    proxyUnreachable: () => unreachable,
    state: () => ({ refused: refusedCount, unreachable: unreachableCount }),
  }
}
