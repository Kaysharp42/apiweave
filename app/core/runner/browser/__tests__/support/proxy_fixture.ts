import http, { type IncomingHttpHeaders, type IncomingMessage, type RequestOptions, type ServerResponse } from "node:http"
import https from "node:https"
import net, { type AddressInfo, type Socket } from "node:net"
import type { TLSSocket } from "node:tls"
import { fixture } from "../../../__tests__/network_test_servers"

export type Proxy = { readonly url: string; close(): Promise<void> }
export interface ProxyOptions {
  readonly https?: boolean; readonly username?: string; readonly password?: string
  readonly respond?: (request: IncomingMessage, response: ServerResponse) => void
}
export type SiteRequest = { readonly url: string; readonly raw: string; readonly clientCertificate: string | null }
export type Site = { readonly port: number; readonly requests: SiteRequest[]; url(host: string, path?: string): string; close(): Promise<void> }
export interface SiteOptions {
  readonly https?: boolean; readonly requireClientCert?: boolean
  readonly handler?: (request: IncomingMessage, response: ServerResponse) => void
}

type Server = http.Server | https.Server
const listen = (server: Server): Promise<number> => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)))
const basic = (o: { username?: string; password?: string }): string | undefined => o.username === undefined || o.username === "" ? undefined : `Basic ${Buffer.from(`${o.username}:${o.password ?? ""}`).toString("base64")}`

function track(server: Server): Set<Socket> {
  const sockets = new Set<Socket>()
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => socket.destroy()) })
  return sockets
}

async function close(server: Server, sockets: Set<Socket>): Promise<void> {
  for (const socket of sockets) socket.destroy()
  sockets.clear(); server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

export function withLogin(url: string, username: string, password: string): string {
  const parsed = new URL(url)
  parsed.username = encodeURIComponent(username); parsed.password = encodeURIComponent(password)
  return parsed.toString()
}

/** An HTTP(S) upstream proxy; forwards to 127.0.0.1, or lets `respond` answer directly. */
export async function startProxy(options: ProxyOptions = {}): Promise<Proxy> {
  const expected = basic(options)
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    if (expected !== undefined && request.headers["proxy-authorization"] !== expected) return void response.writeHead(407, { "proxy-authenticate": 'Basic realm="P"', "content-length": 0 }).end()
    if (options.respond !== undefined) return options.respond(request, response)
    let target: URL
    try { target = new URL(request.url ?? "") } catch { response.writeHead(400).end(); return }
    const headers = { ...request.headers }
    delete headers["proxy-authorization"]; delete headers["proxy-connection"]
    const upstream = http.request(
      { host: "127.0.0.1", port: Number(target.port === "" ? 80 : target.port), path: `${target.pathname}${target.search}`, method: request.method, headers, agent: false },
      (up) => { response.writeHead(up.statusCode ?? 502, up.rawHeaders); up.pipe(response) },
    )
    upstream.on("error", () => response.destroy())
    request.on("error", () => upstream.destroy())
    response.on("close", () => { if (!response.writableFinished) upstream.destroy() })
    request.pipe(upstream)
  }
  const server = options.https === true
    ? https.createServer({ cert: fixture("server.pem"), key: fixture("server.key"), maxHeaderSize: 1024 * 1024 }, handler)
    : http.createServer({ maxHeaderSize: 1024 * 1024 }, handler)
  const sockets = track(server)
  server.on("connect", (request, client, head) => {
    if (expected !== undefined && request.headers["proxy-authorization"] !== expected) return void client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="P"\r\nContent-Length: 0\r\n\r\n')
    const authority = request.url ?? ""
    const upstream = net.connect(Number(authority.slice(authority.lastIndexOf(":") + 1)), "127.0.0.1")
    sockets.add(upstream); upstream.on("close", () => sockets.delete(upstream))
    const destroy = (): void => { upstream.destroy(); client.destroy() }
    upstream.on("error", destroy); client.on("error", destroy)
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      if (head.length > 0) upstream.write(head)
      upstream.pipe(client); client.pipe(upstream)
    })
  })
  const port = await listen(server)
  return { url: `${options.https === true ? "https" : "http"}://127.0.0.1:${port}`, close: () => close(server, sockets) }
}

/** A loopback origin that records request headers; defaults to a 401 Basic challenge. */
export async function startSite(options: SiteOptions = {}): Promise<Site> {
  const requests: SiteRequest[] = []
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    const socket = request.socket
    const peer = "getPeerCertificate" in socket ? (socket as TLSSocket).getPeerCertificate() : undefined
    const clientCertificate = peer !== null && typeof peer === "object" && "subject" in peer && peer.subject ? String(peer.subject.CN) : null
    requests.push({ url: request.url ?? "", raw: request.rawHeaders.join("\n"), clientCertificate })
    if (options.handler !== undefined) options.handler(request, response)
    else response.writeHead(401, { "www-authenticate": 'Basic realm="R"', "content-type": "text/html" }).end("<title>Denied</title>")
  }
  const server = options.https === true
    ? https.createServer(
        { cert: fixture("server.pem"), key: fixture("server.key"), ...(options.requireClientCert === true ? { ca: fixture("ca.pem"), requestCert: true, rejectUnauthorized: true } : {}) },
        handler,
      )
    : http.createServer(handler)
  const sockets = track(server)
  const port = await listen(server)
  return { port, requests, url: (host, path = "/") => `${options.https === true ? "https" : "http"}://${host}:${port}${path}`, close: () => close(server, sockets) }
}

export function leaked(requests: readonly SiteRequest[], username: string, password: string): boolean {
  const auth = Buffer.from(`${username}:${password}`).toString("base64")
  return requests.some(({ raw }) => raw.includes(username) || raw.includes(password) || raw.includes(auth))
}

/** Raw bytes in and out until the peer closes. */
export function rawRequest(port: number, request: string | Buffer, host = "127.0.0.1"): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host)
    const chunks: Buffer[] = []
    socket.setTimeout(5_000, () => socket.destroy(new Error("raw request timed out")))
    socket.on("connect", () => socket.write(request))
    socket.on("data", (chunk: Buffer) => chunks.push(chunk))
    socket.on("end", () => resolve(Buffer.concat(chunks)))
    socket.on("error", reject)
  })
}

/** One absolute-URL HTTP request through a relay. */
export function requestVia(port: number, path: string, options: Pick<RequestOptions, "method" | "headers"> = {}, body?: Buffer): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const headers = { host: new URL(path).host, ...(body === undefined ? {} : { "content-length": String(body.length) }), ...options.headers }
    const request = http.request({ host: "127.0.0.1", port, path, ...options, headers }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("end", () => { request.destroy(); resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }) })
      response.on("error", reject)
    })
    request.setTimeout(5_000, () => request.destroy(new Error("request timed out")))
    request.on("error", reject)
    request.end(body)
  })
}

export async function unusedPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}
