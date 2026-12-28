import http from "node:http"
import type { AddressInfo, Socket } from "node:net"
import { randomUUID, timingSafeEqual } from "node:crypto"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js"
import type { IpcRouter } from "../ipc/router"
import { isOwnUser } from "../web/peer_user"
import type { RunEventBroker } from "../runner/run_event_broker"
import type { McpClientConfig } from "@shared/types/McpClientConfig"
import type { AgentBranchGuard } from "./agent_branch_guard"
import { buildMcpCatalog } from "./catalog"
import { LOOPBACK_HOST, MCP_PATH, MCP_PROOF_PATH, mcpProof, writeJsonFile } from "./launcher/contract"
import { createMcpServer } from "./server"
import { generateToken, loadToken, saveTokenInfo, type McpTokenInfo } from "./token-file"

/** SDK transport type after cast (see host.connect note). */
type Transport = Parameters<McpServer["connect"]>[0]
const SESSION_HEADER = "mcp-session-id"

/** Operational limits (plan §6). Kept small — this is a single-user loopback bridge. */
const DEFAULT_MAX_SESSIONS = 16
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000 // 10 minutes

interface Session {
  readonly transport: StreamableHTTPServerTransport
  readonly server: McpServer
  idleTimer: NodeJS.Timeout | null
  /** In-flight tool/resource requests — idle expiry must not evict mid-wait. */
  inflight: number
  /** Who the branch guard takes this session's caller for; see {@link clientKey}. */
  clientKey: () => string | undefined
}

/** What a client asks to have proved: 32 random bytes in hex, and nothing longer. */
const PROOF_NONCE = /^[0-9a-f]{64}$/

/** An agent's own id for itself across sessions, in the MCP URL's `client` parameter. */
const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/

/** Fixed loopback port (decision #15). Falls back to an ephemeral port on collision. */
export const DEFAULT_MCP_PORT = 47271

export interface McpHostOptions {
  readonly router: IpcRouter
  readonly tokenFilePath: string
  /**
   * Where to write the catalog (`launcher/contract.ts`) on start, for the stdio launcher to
   * answer an agent's handshake before the app is up. The desktop app always
   * passes it; tests of the HTTP transport alone leave it out.
   */
  readonly catalogFilePath?: string
  readonly version: string
  readonly preferredPort?: number
  readonly maxBodyBytes?: number
  /** When supplied, stateful sessions can subscribe to live run updates. */
  readonly broker?: RunEventBroker
  /** Keeps agents' writes on the branch they work on; absent, nothing is guarded. */
  readonly guard?: AgentBranchGuard
  readonly maxSessions?: number
  readonly idleTimeoutMs?: number
}

/**
 * The opt-in loopback MCP server. Off until `start()`. Binds `127.0.0.1` only,
 * requires the per-install bearer token on every request (rotated on demand by
 * {@link McpHost.regenerateToken}) but one: a client may first ask it to prove
 * that it knows the token. On Linux the token is of use only to the user the app
 * runs as, and to root.
 *
 * Two transport modes coexist (Phase 6):
 * - Stateless one-shot: a sessionless, non-initialize POST gets a fresh MCP
 *   server + JSON-response transport per request. This is the documented poll
 *   fallback for `curl`/simple clients and keeps id spaces from colliding.
 * - Stateful session: an `initialize` POST opens a retained, session-scoped
 *   server + transport (keyed by a crypto-random session id) supporting POST
 *   for messages, GET for the server→client SSE stream, and DELETE for teardown.
 *   Only sessions carry resource subscriptions and update notifications.
 */
export class McpHost {
  private readonly router: IpcRouter
  private readonly tokenFilePath: string
  private readonly catalogFilePath: string | undefined
  private readonly version: string
  private readonly preferredPort: number
  private readonly maxBodyBytes: number
  private readonly broker: RunEventBroker | undefined
  private readonly guard: AgentBranchGuard | undefined
  private readonly maxSessions: number
  private readonly idleTimeoutMs: number

  private httpServer: http.Server | null = null
  private token: string | null = null
  private info: McpTokenInfo | null = null
  private readonly sessions = new Map<string, Session>()
  private readonly ownUser = new WeakMap<Socket, Promise<boolean>>()
  // Serializes start()/stop() through a single-flight promise chain so a
  // concurrent start can't create a second server before `httpServer` is
  // assigned, and stop() always closes the server the in-flight start (if
  // any) actually ended up with — no orphaned/untracked listener.
  private lifecycle: Promise<unknown> = Promise.resolve()

  constructor(options: McpHostOptions) {
    this.router = options.router
    this.tokenFilePath = options.tokenFilePath
    this.catalogFilePath = options.catalogFilePath
    this.version = options.version
    this.preferredPort = options.preferredPort ?? DEFAULT_MCP_PORT
    this.maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_MCP_BODY_BYTES
    this.broker = options.broker
    this.guard = options.guard
    this.maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
  }

  isRunning(): boolean {
    return this.httpServer !== null
  }

  /** Number of live stateful sessions — for status UI and lifecycle tests. */
  getSessionCount(): number {
    return this.sessions.size
  }

  /** Client config for the Setup-MCP dialog — the LIVE bound port, never a hardcoded 47271. */
  getConfig(): McpClientConfig | null {
    if (this.info === null) return null
    return {
      url: `http://${LOOPBACK_HOST}:${this.info.port}${MCP_PATH}`,
      token: this.info.token,
      port: this.info.port,
    }
  }

  async start(): Promise<McpTokenInfo> {
    return this.runExclusive(() => this.startLocked())
  }

  async stop(): Promise<void> {
    return this.runExclusive(() => this.stopLocked())
  }

  /**
   * Replace the bearer token, for when the old one may have leaked. The new
   * one is persisted before it takes effect, and every open session — each
   * authenticated with the old token — is closed, so an SSE stream opened
   * with the leaked token stops too. The launcher reads the new token by
   * itself; a client that was given the old one, a launched agent included, has
   * to be given the new one.
   */
  async regenerateToken(): Promise<McpTokenInfo> {
    return this.runExclusive(async () => {
      if (this.info === null) throw new Error("The MCP server is not running")
      this.token = generateToken()
      this.info = { token: this.token, port: this.info.port }
      saveTokenInfo(this.tokenFilePath, this.info)
      for (const session of [...this.sessions.values()]) {
        await this.closeSession(session)
      }
      return this.info
    })
  }

  /** Run `fn` after every previously-queued start/stop has settled, never overlapping. */
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(fn, fn)
    this.lifecycle = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async startLocked(): Promise<McpTokenInfo> {
    if (this.info !== null) return this.info

    // Before listening: a server that cannot describe itself must not start half-way.
    if (this.catalogFilePath !== undefined) {
      writeJsonFile(this.catalogFilePath, await buildMcpCatalog(createMcpServer(this.router, this.version, this.broker)))
    }
    this.token = loadToken(this.tokenFilePath) ?? generateToken()
    const server = http.createServer((req, res) => {
      void this.handle(req, res)
    })

    let port: number
    try {
      port = await listen(server, this.preferredPort)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
        // FLAG 2: never brick on a busy port — take an ephemeral one and record it.
        port = await listen(server, 0)
      } else {
        throw error
      }
    }

    this.httpServer = server
    this.info = { token: this.token, port }
    saveTokenInfo(this.tokenFilePath, this.info)
    return this.info
  }

  private async stopLocked(): Promise<void> {
    const server = this.httpServer
    if (server === null) return
    this.httpServer = null
    this.info = null
    // Close every live session first so no SSE stream keeps the HTTP server's
    // close() waiting and no broker listener outlives the host.
    for (const session of [...this.sessions.values()]) {
      await this.closeSession(session)
    }
    this.sessions.clear()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = URL.parse(req.url ?? "/", `http://${LOOPBACK_HOST}`)
    if (url === null) return json(res, 400, { error: "malformed_address" })
    if (url.pathname !== MCP_PATH && url.pathname !== MCP_PROOF_PATH) {
      return json(res, 404, { error: "not_found" })
    }
    // DNS rebinding: a hostile page can point its own name at 127.0.0.1, and
    // the browser then sends that name — not ours — as Host. Origin alone does
    // not cover it, because a same-origin request from the rebound page needs
    // none. Only the two names this server is actually reachable by pass.
    if (!this.isAllowedHost(req.headers.host)) {
      return json(res, 403, { error: "forbidden_host" })
    }
    if (!isAllowedOrigin(req.headers["origin"])) {
      return json(res, 403, { error: "forbidden_origin" })
    }
    if (url.pathname === MCP_PROOF_PATH) return this.prove(req, res, url)
    // Bearer auth is enforced on every method (POST/GET/DELETE) before any routing.
    if (!this.authorized(req)) {
      return json(res, 401, { error: "unauthorized" })
    }
    // Asked only of a caller that has the token: the lookup is not free, and without
    // the token there is nothing to refuse.
    if (!(await this.isOwnUserConnection(req.socket))) {
      return json(res, 403, { error: "forbidden_user" })
    }

    const sessionId = headerValue(req.headers[SESSION_HEADER])

    if (req.method === "GET" || req.method === "DELETE") {
      await this.handleSessionStream(sessionId, req, res)
      return
    }

    if (req.method !== "POST") {
      return json(res, 405, { error: "method_not_allowed" })
    }

    const read = await this.takeBody(req, res)
    if (read === null) return
    const { body } = read

    // Existing session → route the message to its retained transport.
    if (sessionId) {
      const session = this.sessions.get(sessionId)
      if (!session) return json(res, 404, { error: "unknown_session" })
      await this.handleSessionRequest(session, req, res, body)
      return
    }

    // A sessionless `initialize` opens a stateful session; any other sessionless
    // POST is served as a stateless one-shot (the poll fallback).
    if (isInitializeRequest(body)) {
      await this.handleInitialize(req, res, body, url)
      return
    }
    await this.handleStateless(req, res, body)
  }

  /** The request's body, or null once the caller has been told why it is refused. */
  private async takeBody(req: http.IncomingMessage, res: http.ServerResponse): Promise<{ readonly body: unknown } | null> {
    const refuse = (status: number, error: string): null => {
      json(res, status, { error })
      return null
    }
    if (isOversizedContentLength(req.headers["content-length"], this.maxBodyBytes)) {
      req.resume()
      return refuse(413, "payload_too_large")
    }

    let body: unknown
    try {
      body = await readJson(req, this.maxBodyBytes)
    } catch (error) {
      if (error instanceof Error && error.message === "payload_too_large") return refuse(413, "payload_too_large")
      return refuse(400, "invalid_json")
    }
    // The body can take minutes to arrive, and the token can be regenerated meanwhile.
    return this.authorized(req) ? { body } : refuse(401, "unauthorized")
  }

  /** Needs no token and tells nothing: the answer is of use only to whoever holds the token already. */
  private prove(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" })
    const nonce = url.searchParams.get("nonce")
    if (nonce === null || !PROOF_NONCE.test(nonce)) return json(res, 400, { error: "invalid_nonce" })
    if (this.info === null) return json(res, 503, { error: "stopping" })
    const { remoteAddress: address, remotePort: port } = req.socket
    if (address === undefined || port === undefined) return void res.destroy()
    // The port this server listens on and the client it sees, never ones the request names.
    json(res, 200, { proof: mcpProof(this.info.token, nonce, this.info.port, { address, port }) })
  }

  /**
   * GET (server→client SSE) and DELETE (teardown) only make sense against an
   * established session. Route them or reject as a bad request. The SSE stream
   * stays open, so it never counts as in-flight for idle purposes — otherwise a
   * subscribed session could never be evicted.
   */
  private async handleSessionStream(
    sessionId: string | undefined,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const session = sessionId ? this.sessions.get(sessionId) : undefined
    if (!session) return json(res, 400, { error: "no_session" })
    this.touchSession(session)
    // The client's own goodbye; an idle eviction is not one.
    const leaving = req.method === "DELETE" ? session.clientKey() : undefined
    await session.transport.handleRequest(req, res)
    if (leaving !== undefined) this.forgetClient(leaving)
  }

  /** Stateless one-shot: fresh server + JSON-response transport, torn down when
   *  the response closes. No session id, no subscriptions. */
  private async handleStateless(req: http.IncomingMessage, res: http.ServerResponse, body: unknown): Promise<void> {
    // No memory of the caller, but it still may not switch the branch under another agent.
    const session = this.guard === undefined ? undefined : { guard: this.guard, client: () => undefined }
    const mcp = createMcpServer(this.router, this.version, undefined, session)
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true })
    res.on("close", () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport as unknown as Transport)
    await transport.handleRequest(req, res, body)
  }

  /** Open a retained, session-scoped server for an `initialize` request. */
  private async handleInitialize(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: unknown,
    url: URL,
  ): Promise<void> {
    if (this.sessions.size >= this.maxSessions) {
      return json(res, 503, { error: "too_many_sessions" })
    }

    let transport: StreamableHTTPServerTransport
    const own = idFrom(url, "client")
    // A second session open under one id may be another process, one that
    // inherited its parent's configuration, or the same one reconnecting: it
    // gets a memory of its own, begun from the latest one's.
    const latest = own === undefined ? undefined : this.latestKey(own)
    const named = latest === undefined ? own : `${own}~${randomUUID()}`
    if (latest !== undefined && named !== undefined) this.guard?.fork(latest, named)
    // Which launch this is, for the branch it starts on.
    const launchedAs = idFrom(url, "session") ?? own
    const clientKey = (): string | undefined => named ?? transport.sessionId
    const mcp = createMcpServer(
      this.router,
      this.version,
      this.broker,
      this.guard === undefined ? undefined : { guard: this.guard, client: clientKey, launchedAs },
    )
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      // POST replies stay plain JSON (simple clients); the separate GET SSE
      // stream still carries server→client resource-updated notifications.
      enableJsonResponse: true,
      onsessioninitialized: (id: string) => {
        this.sessions.set(id, session)
        this.touchSession(session)
      },
    })
    const session: Session = { transport, server: mcp, idleTimer: null, inflight: 0, clientKey }
    // Any teardown path (DELETE, client disconnect, our own close) removes the
    // session and clears its idle timer — no orphaned listener or transport.
    transport.onclose = () => {
      const id = transport.sessionId
      if (id !== undefined) this.sessions.delete(id)
      // Known only by its session id, the client cannot come back as itself.
      if (id !== undefined && named === undefined) this.guard?.forget(id)
      if (session.idleTimer) clearTimeout(session.idleTimer)
    }
    await mcp.connect(transport as unknown as Transport)
    await transport.handleRequest(req, res, body)
  }

  /** The key of the newest session open under the client id `own`, if one is. */
  private latestKey(own: string): string | undefined {
    const keys = [...this.sessions.values()].map((session) => session.clientKey())
    return keys.filter((key) => key === own || key?.startsWith(`${own}~`) === true).at(-1)
  }

  /** Drop what the guard remembers of a client that has no other session open. */
  private forgetClient(key: string): void {
    for (const session of this.sessions.values()) {
      if (session.clientKey() === key) return
    }
    this.guard?.forget(key)
  }

  /**
   * Route one request to a retained session while accounting for it in idle
   * cleanup. A bounded run wait (up to 30s) holds its POST open far longer
   * than a metadata read; without the count an idle timer firing mid-wait
   * would evict the session — and abort the wait — from underneath the tool
   * call. The wait's own deadline stays independent of the idle timer.
   */
  private async handleSessionRequest(
    session: Session,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body?: unknown,
  ): Promise<void> {
    session.inflight += 1
    this.touchSession(session)
    try {
      await session.transport.handleRequest(req, res, body)
    } finally {
      session.inflight = Math.max(0, session.inflight - 1)
      // Reset the idle clock from completion, not just from arrival: a wait
      // that held the connection open just proved the session is alive.
      const id = session.transport.sessionId
      if (id !== undefined && this.sessions.get(id) === session) this.touchSession(session)
    }
  }

  /** Reset a session's idle timer; on expiry the transport is closed (which
   *  removes the session via onclose). A session with in-flight requests is
   *  never evicted — the timer is rescheduled instead, so a long wait cannot
   *  be torn down by idle cleanup. */
  private touchSession(session: Session): void {
    if (session.idleTimer) clearTimeout(session.idleTimer)
    session.idleTimer = setTimeout(() => {
      if (session.inflight > 0) {
        this.touchSession(session)
        return
      }
      void this.closeSession(session)
    }, this.idleTimeoutMs)
    // Don't let an idle-timeout timer keep the process alive on quit.
    session.idleTimer.unref?.()
  }

  private async closeSession(session: Session): Promise<void> {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer)
      session.idleTimer = null
    }
    await session.transport.close()
    await session.server.close()
  }

  private isAllowedHost(host: string | undefined): boolean {
    if (host === undefined || this.info === null) return false
    const port = this.info.port
    return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`
  }

  /** Asked once for each connection. */
  private isOwnUserConnection(socket: Socket): Promise<boolean> {
    let verdict = this.ownUser.get(socket)
    if (verdict === undefined) this.ownUser.set(socket, (verdict = isOwnUser(socket)))
    return verdict
  }

  private authorized(req: http.IncomingMessage): boolean {
    if (this.token === null) return false
    const header = req.headers["authorization"]
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return false
    return safeEqual(header.slice("Bearer ".length), this.token)
  }
}

/** An id from the MCP URL, when it is one we take. */
function idFrom(url: URL, name: "client" | "session"): string | undefined {
  const value = url.searchParams.get(name)
  return value !== null && CLIENT_ID.test(value) ? value : undefined
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.removeListener("listening", onListening)
      reject(err)
    }
    const onListening = (): void => {
      server.removeListener("error", onError)
      const address = server.address() as AddressInfo | null
      resolve(address?.port ?? port)
    }
    server.once("error", onError)
    server.once("listening", onListening)
    server.listen(port, LOOPBACK_HOST)
  })
}

const DEFAULT_MAX_MCP_BODY_BYTES = 10 * 1024 * 1024 // 10MB

function isOversizedContentLength(value: string | undefined, maxBodyBytes: number): boolean {
  if (value === undefined) return false
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > maxBodyBytes
}

function readJson(req: http.IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let received = 0
    let tooLarge = false
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return
      received += chunk.length
      if (received > maxBodyBytes) {
        tooLarge = true
        reject(new Error("payload_too_large"))
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      if (tooLarge) return
      const raw = Buffer.concat(chunks).toString("utf8")
      if (raw.length === 0) {
        resolve(undefined)
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch (error) {
        reject(error instanceof Error ? error : new Error("invalid json"))
      }
    })
    req.on("error", reject)
  })
}

/** A single header value (Node lower-cases keys; a duplicated header is an array). */
function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string" && value.length > 0) return value
  return undefined
}

/** Native MCP clients normally omit Origin; browser-like callers must be local. */
function isAllowedOrigin(origin: string | string[] | undefined): boolean {
  if (origin === undefined) return true
  if (Array.isArray(origin)) return false
  try {
    const parsed = new URL(origin)
    if (parsed.protocol === "app:" && parsed.hostname === "local" && parsed.port === "") return true
    return parsed.protocol === "http:" && (parsed.hostname === LOOPBACK_HOST || parsed.hostname === "localhost")
  } catch {
    return false
  }
}

function json(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(payload))
}

/** Constant-time token compare (length mismatch is an immediate miss). */
function safeEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}
