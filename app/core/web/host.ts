import { randomBytes } from "node:crypto"
import http from "node:http"
import type { Duplex } from "node:stream"
import { WebSocket, WebSocketServer } from "ws"
import { z } from "zod"
import {
  WEB_EVENTS_PATH,
  WEB_EVENTS_PROTOCOL,
  WEB_INVOKE_PATH,
  WEB_NAME_META,
  WEB_OFFERS_META,
  WEB_PROOF_PATH,
  WEB_SESSION_PATH,
  WEB_SIGN_INS_END_META,
  WEB_SIGNED_OUT_PATH,
  WEB_THEME_META,
  type HostFeature,
} from "@shared/constants/webInterface"
import { parseWithBytes, stringifyWithBytes } from "@shared/utils/bytesJson"
import { invokeRequestSchema } from "../ipc/register"
import type { IpcRouter } from "../ipc/router"
import type { InterfaceClient } from "./interface_client"
import { listenOnLoopback, type LoopbackListener } from "./loopback_listener"
import { isOwnUser } from "./peer_user"
import { WebSessionStore, type WebStateStorage } from "./session_store"
import { SIGNED_OUT_CSP, asText, signedInPage, signedOutPage } from "./signed_out_page"
import { appName } from "@shared/utils/appName"
import type { ThemePreference } from "@shared/types/ThemePreference"

const HTTP_PORT = 80
/** Where the interface lives when port 80 is taken or off limits. */
const BACKUP_PORT = 47280

const SIGN_IN_PATH = "/sign-in"
const MAX_BODY_BYTES = 100 * 1024 * 1024
/** A tab this far behind has stopped reading; it reconnects when it wakes. */
const MAX_UNSENT_EVENT_BYTES = 16 * 1024 * 1024

/**
 * The label of the desktop app's address, drawn anew at each start, so that a
 * browser takes each start for a site it has never seen. A fixed text here gives
 * one address that bookmarks keep. Under `.localhost`, which always means this
 * computer and counts as a secure context over plain HTTP.
 */
const desktopLabel = (): string => `apiweave-${randomBytes(6).toString("hex")}`

/** One privileged call over the socket; `id` comes back with its answer. */
const callSchema = z.object({ id: z.number(), channel: z.string(), args: z.array(z.unknown()) })

/** The privileged calls, served to signed-in tabs beside the router. */
interface WebHostCalls {
  readonly call: (client: InterfaceClient, channel: string, args: readonly unknown[]) => Promise<unknown>
  /** The tab closed or lost its connection. */
  readonly closed: (client: InterfaceClient) => void
}

export interface WebHostOptions {
  readonly router: IpcRouter
  readonly calls: WebHostCalls
  /** The renderer bundle, which the desktop window loads too. */
  readonly serveFile: (pathname: string) => Promise<Response>
  readonly state: WebStateStorage
  readonly now?: () => number
  /** Sign-ins are held in memory only, and end with this process. */
  readonly signInsEndWithHost?: boolean
  /** Tried in order before any free port. */
  readonly ports?: readonly number[]
  /** The interface lives at `http://<name>.localhost`. Absent: a new name at each start. */
  readonly name?: string
  /** What a browser that is not signed in is told to do, as plain text. Absent: the desktop app's instructions. */
  readonly signedOutText?: string
  /** What the page may show. Absent: everything, as for the desktop app's browsers. */
  readonly offers?: readonly HostFeature[]
  /** What the host remembers for the page, told to a signed-in one as it starts. Absent: the browser keeps it. */
  readonly remembered?: () => Readonly<Record<string, string>>
  /** The theme written into the page, also for a browser that is not signed in. */
  readonly theme?: () => ThemePreference | undefined
}

/** `<name>.localhost`, for a name that is one label of a host name; throws for any other. */
export function localhostName(name: string): string {
  const label = name.toLowerCase()
  // `xn--` is read as encoded letters, and most of what follows it is no address at all.
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith("xn--")) {
    throw new Error(`"${name}" cannot be a host name: use at most 63 letters, digits and hyphens, with no hyphen first or last`)
  }
  return `${label}.localhost`
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/**
 * The web interface: the renderer bundle and the IPC router over loopback
 * HTTP, for the user's own browser. A signed-in browser is as trusted as the
 * desktop window, so unlike the MCP bridge it is not redacted, and it reaches
 * what the preload bridges do as well as the router.
 *
 * Privileged calls travel over the event socket rather than as requests: they
 * arrive in the order they were made, which a terminal's keystrokes need, and
 * the socket tells main which tab is asking.
 */
export class WebHost {
  private readonly sessions: WebSessionStore
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY_BYTES })
  private readonly tabs = new Map<WebSocket, InterfaceClient>()
  private readonly temporaryTabs = new Set<WebSocket>()
  /** Asked once, when the connection opens. */
  private readonly ownUser = new WeakMap<Duplex, Promise<boolean>>()
  private listener: LoopbackListener | null = null
  /** The host's own name, which every start keeps. */
  private readonly fixedName: string | null
  private hostname = ""

  constructor(private readonly options: WebHostOptions) {
    this.fixedName = options.name === undefined ? null : localhostName(options.name)
    this.sessions = new WebSessionStore(options.state, options.now ?? Date.now, options.signInsEndWithHost)
  }

  async start(): Promise<void> {
    if (this.listener !== null) return
    const saved = this.sessions.port()
    const preferred = this.options.ports ?? [HTTP_PORT, BACKUP_PORT]
    this.hostname = this.fixedName ?? localhostName(desktopLabel())
    this.listener = await listenOnLoopback(saved === null ? preferred : [...preferred, saved], () => this.createServer())
    this.sessions.setPort(this.listener.port)
  }

  /** Closes every connection at once; `signOut` also ends every browser's session. */
  async stop(options: { readonly signOut: boolean }): Promise<void> {
    this.sessions.setSignInRequired(true)
    if (options.signOut) this.sessions.signOutAll()
    const servers = this.listener?.servers ?? []
    this.listener = null
    for (const socket of this.sockets.clients) socket.terminate()
    await Promise.all(
      servers.map((server) => {
        const closed = new Promise((resolve) => server.close(resolve))
        server.closeAllConnections()
        return closed
      }),
    )
  }

  url(): string | null {
    return this.listener === null ? null : this.originOf(this.listener.port)
  }

  get signInRequired(): boolean {
    return this.sessions.automaticSession === null
  }

  setSignInRequired(required: boolean): void {
    if (this.listener === null) throw new Error("The web interface is not running")
    if (required === this.signInRequired) return
    this.sessions.setSignInRequired(required)
    if (required) {
      for (const socket of this.temporaryTabs) socket.terminate()
    }
  }

  /** A link that signs in whichever browser opens it first, for one minute. */
  signInUrl(): string {
    const url = this.url()
    if (url === null) throw new Error("The web interface is not running")
    if (!this.signInRequired) return url
    return `${url}${SIGN_IN_PATH}?code=${this.sessions.createCode()}`
  }

  /** Sends one main → renderer event to every signed-in tab. */
  publish(channel: string, payload: unknown): void {
    if (this.sockets.clients.size === 0) return
    const message = JSON.stringify({ channel, payload })
    for (const socket of this.sockets.clients) deliver(socket, message)
  }

  /** Every tab connected now. */
  clients(): readonly InterfaceClient[] {
    return [...this.tabs.values()]
  }

  private createServer(): http.Server {
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        if (res.headersSent) {
          res.destroy()
          return
        }
        // Only our own messages go out; the router logs why a call failed.
        if (error instanceof HttpError) sendJson(res, error.status, { message: error.message })
        else sendJson(res, 500, { message: `Something went wrong in ${appName()}` })
      })
    })
    server.on("connection", (socket) => this.ownUser.set(socket, isOwnUser(socket)))
    server.on("upgrade", (req, socket, head) => {
      this.upgrade(req, socket, head).catch(() => socket.destroy())
    })
    return server
  }

  // fallow-ignore-next-line complexity -- the route table of the web interface behind its checks of the host and the user; host.test.ts covers it over HTTP.
  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "same-origin")
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    res.setHeader("Cache-Control", "no-store")

    // DNS rebinding: a hostile page can point its own name at 127.0.0.1, and
    // the browser then sends that name as Host. An old bookmark ends here too.
    // The answer never names the address in use.
    if (!this.isOwnHost(req)) {
      res.writeHead(421, { "Content-Type": "text/plain; charset=utf-8" })
      const again = this.options.signedOutText ?? `To open it, choose “Open in browser” in the ${appName()} tray menu or under Settings > Web interface.`
      res.end(`${appName()}'s web interface uses this port under another address. ${again}`)
      return
    }

    if ((await this.ownUser.get(req.socket)) !== true) {
      throw new HttpError(403, `${appName()} answers only programs of the user it runs as`)
    }

    const url = requestUrl(req)
    if (url.pathname === SIGN_IN_PATH) return this.signIn(res, url)
    if (url.pathname === WEB_SIGNED_OUT_PATH) return sendPage(res, 401, SIGNED_OUT_CSP, signedOutPage(this.options.signedOutText, this.options.signInsEndWithHost))
    if (url.pathname === WEB_PROOF_PATH) {
      const proof = this.sessions.prove(url.searchParams.get("session") ?? "", url.searchParams.get("nonce") ?? "")
      if (proof === null) throw new HttpError(401, "This browser is signed out")
      return sendJson(res, 200, { proof })
    }
    if (url.pathname === WEB_SESSION_PATH) {
      if (!this.sessions.isSignedIn(bearerToken(req))) {
        const token = this.sessions.automaticSession
        if (token === null) throw new HttpError(401, "This browser is signed out")
        if (req.method !== "POST" || !this.isOwnOrigin(req)) throw new HttpError(403, "Requests from other sites are refused")
        return sendJson(res, 200, { token })
      }
      // A POST is how a page gets in; only a GET from one that is in tells what the host remembers.
      if (req.method === "GET" && this.options.remembered !== undefined) return sendJson(res, 200, this.options.remembered())
      res.writeHead(204)
      res.end()
      return
    }
    if (url.pathname === WEB_INVOKE_PATH) {
      this.requireSession(req)
      return this.invoke(req, res)
    }
    // The app's own files. All the page among them holds of the user's is the chosen theme.
    if (req.method !== "GET") throw new HttpError(405, "Method not allowed")
    return this.sendFile(res, url.pathname)
  }

  private signIn(res: http.ServerResponse, url: URL): void {
    const token = this.sessions.redeem(url.searchParams.get("code") ?? "")
    if (token === null) {
      // The app sends on a browser that is not signed in already.
      res.writeHead(303, { Location: "/" })
      res.end()
      return
    }
    const { csp, html } = signedInPage(token, randomBytes(16).toString("base64"))
    sendPage(res, 200, csp, html)
  }

  private requireSession(req: http.IncomingMessage): void {
    if (!this.sessions.isSignedIn(bearerToken(req))) throw new HttpError(401, "This browser is signed out")
  }

  private async invoke(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed")
    if (!this.isOwnOrigin(req)) throw new HttpError(403, "Requests from other sites are refused")
    const body = await readBody(req)
    // The body can take minutes to arrive, and the session can end meanwhile.
    this.requireSession(req)
    // JSON drops a call's `payload: undefined`, which the schema wants present.
    const request = invokeRequestSchema.safeParse({ payload: undefined, ...(body as object) })
    if (!request.success) throw new HttpError(400, "Malformed request")
    const { domain, action, payload } = request.data
    sendJson(res, 200, await this.options.router.dispatch({ domain, action, payload }))
  }

  private async sendFile(res: http.ServerResponse, pathname: string): Promise<void> {
    const file = await this.options.serveFile(pathname)
    for (const name of ["Content-Type", "Content-Security-Policy"]) {
      const value = file.headers.get(name)
      if (value !== null) res.setHeader(name, value)
    }
    res.writeHead(file.status)
    const { offers, signInsEndWithHost } = this.options
    if ((offers === undefined && !signInsEndWithHost) || file.headers.get("Content-Type")?.startsWith("text/html") !== true) {
      res.end(Buffer.from(await file.arrayBuffer()))
      return
    }
    const { metas, title } = pageHead(this.options)
    const text = await file.text()
    // Functions, so that a `$` in what the host says is not read as part of the replacement.
    const titled = title === undefined ? text : text.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    res.end(titled.replace("<head>", () => `<head>${metas}`))
  }

  private async upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on("error", () => socket.destroy())
    const allowed =
      (await this.ownUser.get(socket)) === true &&
      this.isOwnHost(req) &&
      this.isOwnOrigin(req) &&
      this.sessions.isSignedIn(socketToken(req)) &&
      requestUrl(req).pathname === WEB_EVENTS_PATH
    if (!allowed) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
      return
    }
    this.sockets.handleUpgrade(req, socket, head, (client) => {
      client.on("error", () => client.terminate())
      this.connect(client, socketToken(req))
    })
  }

  private connect(socket: WebSocket, token: string | undefined): void {
    const tab: InterfaceClient = {
      kind: "tab",
      isOpen: () => socket.readyState === WebSocket.OPEN,
      send: (channel, payload) => deliver(socket, JSON.stringify({ channel, payload })),
    }
    this.tabs.set(socket, tab)
    if (token === this.sessions.automaticSession) this.temporaryTabs.add(socket)
    socket.on("message", (data) => {
      const request = callSchema.safeParse(parseJson(String(data)))
      if (!request.success) {
        socket.close(1008, "Malformed call")
        return
      }
      const { id, channel, args } = request.data
      // A session can end while its tab stays connected.
      const answer = this.sessions.isSignedIn(token)
        ? this.options.calls.call(tab, channel, args)
        : Promise.reject(new Error("This browser is signed out"))
      answer.then(
        (data) => deliver(socket, JSON.stringify({ id, ok: true, data })),
        // Written for the user, as the desktop window shows it too.
        (error: unknown) =>
          deliver(socket, JSON.stringify({ id, ok: false, message: error instanceof Error ? error.message : String(error) })),
      )
    })
    socket.on("close", () => {
      this.tabs.delete(socket)
      this.temporaryTabs.delete(socket)
      this.options.calls.closed(tab)
    })
  }

  private originOf(port: number): string {
    return port === HTTP_PORT ? `http://${this.hostname}` : `http://${this.hostname}:${port}`
  }

  private isOwnHost(req: http.IncomingMessage): boolean {
    const url = this.url()
    return url !== null && req.headers.host === new URL(url).host
  }

  private isOwnOrigin(req: http.IncomingMessage): boolean {
    return req.headers.origin !== undefined && req.headers.origin === this.url()
  }
}

/** What a page is told before it can ask: what its host does, and the theme to paint in. */
function pageHead({ offers, signInsEndWithHost, signedOutText, theme }: WebHostOptions): { readonly metas: string; readonly title?: string } {
  let metas = signInsEndWithHost ? `<meta name="${WEB_SIGN_INS_END_META}" content="${asText(signedOutText ?? "")}">` : ""
  const chosen = theme?.()
  if (chosen !== undefined) metas += `<meta name="${WEB_THEME_META}" content="${asText(chosen)}">`
  if (offers === undefined) return { metas }
  const name = asText(appName())
  metas += `<meta name="${WEB_OFFERS_META}" content="${offers.join(" ")}"><meta name="${WEB_NAME_META}" content="${name}">`
  return { metas, title: name }
}

/** Sends to one tab, or drops a tab that has stopped reading. */
function deliver(socket: WebSocket, message: string): void {
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > MAX_UNSENT_EVENT_BYTES) socket.terminate()
  else socket.send(message)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function requestUrl(req: http.IncomingMessage): URL {
  const url = URL.parse(req.url ?? "/", "http://localhost")
  if (url === null) throw new HttpError(400, "Malformed address")
  return url
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "This is too large to send from the browser")
    chunks.push(chunk)
  }
  try {
    return parseWithBytes(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new HttpError(400, "Malformed request")
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(stringifyWithBytes(body))
}

function sendPage(res: http.ServerResponse, status: number, csp: string, html: string): void {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp })
  res.end(html)
}

function bearerToken(req: http.IncomingMessage): string | undefined {
  const [scheme, token] = req.headers.authorization?.split(" ") ?? []
  return scheme === "Bearer" ? token : undefined
}

function socketToken(req: http.IncomingMessage): string | undefined {
  const [protocol, token] = req.headers["sec-websocket-protocol"]?.split(/, ?/) ?? []
  return protocol === WEB_EVENTS_PROTOCOL ? token : undefined
}
