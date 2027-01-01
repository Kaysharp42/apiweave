import { setImmediate as nextTurn } from "node:timers/promises"
import type { CookieJar } from "tough-cookie"
import type { SentCookie } from "@shared/types/SentCookie"
import { Headers, fetch, type Dispatcher, type Headers as UndiciHeaders, type RequestInit, type Response } from "undici"
import { KEEP_ALIVE_THRESHOLD_MS, NetworkDispatchers, type NetworkConfig, type TlsClientOptions } from "./network"

/**
 * The outbound HTTP client for the runner (HTTP request nodes) and URL imports.
 *
 * APIWeave is a desktop user agent: it sends the request the user authored,
 * wherever they pointed it — localhost, a LAN box, anything. There is no
 * network policy to configure, the same way there is none in Postman or curl.
 * A target blocklist belongs to a *server-side* runner, where an attacker
 * supplies the URL; here the user owns the machine, the workflow and a shell,
 * so a blocklist only ever blocked the user from their own dev services.
 *
 * What this class still does is protect the *process* from a remote endpoint:
 * http(s) only, a deadline that keeps enforcing while the caller reads the
 * body, a bounded redirect chain that never carries credentials to another
 * origin or downgrades HTTPS, and `readBodyCapped` so an unbounded or
 * slow-trickling body cannot exhaust memory.
 */
const ALLOWED_SCHEMES = new Set(["http", "https"])
export const MAX_REDIRECT_HOPS = 5

export class SafeUrlError extends Error {
  public override readonly name = "SafeUrlError"
  public constructor(message: string) {
    super(message)
  }
}

export type SafeHttpOptions = {
  readonly maxRedirectHops?: number
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  /** Proxy, trusted CAs and client certificates; `configure` replaces it. */
  readonly network?: NetworkConfig
}

/**
 * What a caller says about its request. Not the connections: `safeFetch` takes those from its own network
 * settings. `never`, not only left out: without it a variable typed `RequestInit` would still be accepted.
 */
export type SafeRequestInit = Omit<RequestInit, "dispatcher"> & { readonly dispatcher?: never }

export type SafeFetchOptions = {
  /** Follow 3xx redirects (default true). `false` returns the redirect response as-is. */
  readonly followRedirects?: boolean
  /** Verify the TLS certificate chain (default true). Per-node opt-out for self-signed dev endpoints. */
  readonly rejectUnauthorized?: boolean
  /** Override the default response/body timeout. Set to zero only for a caller-managed stream lifetime. */
  readonly timeoutMs?: number
  /**
   * The run's cookie jar. Each hop sends the cookies it holds for that URL
   * (RFC 6265 domain, path, Secure and expiry matching) and stores what the
   * response sets, so a cookie set by a 302 reaches the next hop. A cookie the
   * request names itself wins over the jar's cookie of the same name.
   */
  readonly cookieJar?: CookieJar
  /**
   * Called before each hop is sent with the names of the cookies that hop
   * carries and where each came from (the jar, or the request's own Cookie
   * header) — whether or not a jar is in use. Never the values.
   */
  readonly onCookiesSent?: (cookies: readonly SentCookie[]) => void
  /** Called for each hop the client accepts, with the request that goes out. It carries real credentials. */
  readonly onSend?: (request: OutgoingRequest) => void
  /** Asked before each hop that carries the body, with the origin it goes to; rejects to keep the body from it. */
  readonly beforeBody?: (origin: string) => Promise<void>
  /** What a redirect that leaves the origin must not take along, beside Authorization, Cookie and Proxy-Authorization. */
  readonly originBound?: OriginBound
}

export type OriginBound = {
  /** Whether this request header is a credential. The name is in lower case. */
  readonly isCredentialHeader: (name: string, value: string) => boolean
  /** Whether this parameter, whose value the query just sent held, is a credential. */
  readonly isCredentialParam: (name: string, value: string) => boolean
  /** Told each header or parameter left behind: its name, never its value, and the origin it did not reach. */
  readonly onWithheld: (name: string, origin: string) => void
}

/** One hop as it goes out: after cookies and redirects, with the client's own default headers. */
export type OutgoingRequest = {
  readonly url: string
  readonly method: string
  /** Names may be in any case. */
  readonly headers: Readonly<Record<string, string>>
  readonly body: RequestInit["body"]
  /** Set once there is a connection and the request is being written to it. */
  started: boolean
}

export class SafeHttp {
  private readonly maxRedirectHops: number
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private network: NetworkDispatchers
  /** Set only on a `restrictedTo` view: the hosts (with port) any hop may reach, and those it may reach unencrypted. */
  private allowed: { readonly hosts: ReadonlySet<string>; readonly plain: ReadonlySet<string> } | undefined

  public constructor(opts: SafeHttpOptions = {}) {
    this.maxRedirectHops = opts.maxRedirectHops ?? MAX_REDIRECT_HOPS
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.timeoutMs = opts.timeoutMs ?? 30_000
    this.network = new NetworkDispatchers(opts.network)
  }

  /**
   * Switch to a new network config for the next request. Requests already
   * sent finish on the old connection pools, which close once they drain —
   * not awaited, since an SSE listener without a deadline may hold one open
   * for as long as its run lasts.
   */
  public configure(config: NetworkConfig): void {
    const previous = this.network
    this.network = new NetworkDispatchers(config)
    previous.close().catch(() => undefined)
  }

  /** Throws unless this client may reach `host` (with port) this way: always on an unrestricted client. Also gates gRPC, which does not go through `safeFetch`. */
  public assertHostAllowed(host: string, encrypted: boolean): void {
    if (this.allowed === undefined) return
    if (!this.allowed.hosts.has(host)) {
      throw new SafeUrlError(`Refused: ${host} is not among the hosts this run was allowed to reach`)
    }
    if (!encrypted && !this.allowed.plain.has(host)) {
      throw new SafeUrlError(`Refused: this run was allowed to reach ${host} only over an encrypted connection`)
    }
  }

  /** TLS settings (CAs, client certificate, and verification after the network-wide setting) for a connection to `url` made outside undici, such as gRPC. */
  public tlsOptionsFor(url: string, rejectUnauthorized: boolean): TlsClientOptions {
    return this.network.tlsOptionsFor(url, rejectUnauthorized)
  }

  /** The proxy a connection to `target` (`host:port`) goes through, or undefined; gRPC asks, having no undici request. */
  public proxyFor(target: string): string | undefined {
    return this.network.proxyFor(target)
  }

  /**
   * This client, refusing every request and redirect hop to a host (with
   * port) that `destinations` (`scheme://host`, as `requestDestinations` lists
   * them) does not name, and every unencrypted one to a host named only as
   * encrypted. The view inherits from this instance through its
   * prototype, so it shares the connection pools and sees a later `configure`.
   */
  public restrictedTo(destinations: Iterable<string>): SafeHttp {
    const hosts = new Set<string>()
    const plain = new Set<string>()
    for (const destination of destinations) {
      // One without a scheme is a workflow's text that is no address: nothing can be sent there.
      const [, secure, host] = /^(?:http|ws|grpc)(s?):\/\/(.*)$/s.exec(destination) ?? []
      if (host === undefined) continue
      hosts.add(host)
      if (!secure) plain.add(host)
    }
    const restricted = Object.create(this) as SafeHttp
    restricted.allowed = { hosts, plain }
    return restricted
  }

  /** Close the connection pools, once the requests on them have ended. */
  public close(): Promise<void> {
    return this.network.close()
  }

  /** Cut the connections, also those with a request on them: for a program that is stopping. */
  public destroy(): Promise<void> {
    return this.network.destroy()
  }

  /**
   * The dispatcher (proxy, trusted CAs, client certificate) for a request to
   * `url` (an http(s) URL). Exposed so
   * a non-fetch protocol (WebSocket) can reuse the same network settings.
   * A network-wide `rejectUnauthorized: false` turns verification off for
   * every caller, whatever it passed.
   */
  public dispatcherFor(url: string, rejectUnauthorized: boolean): Dispatcher {
    return this.network.dispatcherFor(url, rejectUnauthorized)
  }

  // -------------------- Pure validation (no I/O) --------------------

  /** Pure check — parses as a URL, http(s) scheme, non-empty host. */
  public isSafeUrl(url: string): boolean {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return false
    }
    if (!ALLOWED_SCHEMES.has(parsed.protocol.replace(":", "").toLowerCase())) return false
    return stripIpv6Brackets(parsed.hostname).length > 0
  }

  /** Throw `SafeUrlError` if `url` is not a requestable http(s) URL. */
  public validateUrl(url: string): void {
    if (!this.isSafeUrl(url)) {
      throw new SafeUrlError(`Not a requestable http(s) URL: ${url}`)
    }
  }

  /**
   * Throw `SafeUrlError` if `url` is not a connectable ws(s) URL, or names a
   * host this view was not allowed to reach. WebSocket nodes call it before
   * connecting, since they do not go through `safeFetch`.
   */
  public validateWebSocketUrl(url: string): void {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new SafeUrlError(`Not a WebSocket (ws:// or wss://) URL: ${url}`)
    }
    if ((parsed.protocol !== "ws:" && parsed.protocol !== "wss:") || stripIpv6Brackets(parsed.hostname).length === 0) {
      throw new SafeUrlError(`Not a WebSocket (ws:// or wss://) URL: ${url}`)
    }
    this.assertHostAllowed(parsed.host, parsed.protocol === "wss:")
  }

  /** True if a redirect from `currentUrl` to `nextUrl` is permitted. Resolves relative redirects. */
  public checkRedirectAllowed(currentUrl: string, nextUrl: string): boolean {
    if (!nextUrl) return false
    let target: string
    try {
      const parsed = new URL(nextUrl)
      if (parsed.protocol && parsed.host) {
        target = parsed.toString()
      } else {
        target = new URL(nextUrl, new URL(currentUrl)).toString()
      }
    } catch {
      try {
        target = new URL(nextUrl, new URL(currentUrl)).toString()
      } catch {
        return false
      }
    }
    return this.isSafeUrl(target)
  }

  // -------------------- HTTP wrappers (undici-based) --------------------

  /**
   * Execute an HTTP request with a deadline and a bounded redirect chain.
   * Redirects follow the fetch spec: a 303 (or a 301/302 answering a POST)
   * becomes a bodiless GET, credentials never cross to another origin, and an
   * HTTPS request is never downgraded to HTTP.
   */
  // fallow-ignore-next-line complexity -- one pass over the redirect hops, in the order the checks must run; CRAP is a coverage estimate.
  public async safeFetch(url: string, init: SafeRequestInit = {}, opts: SafeFetchOptions = {}): Promise<Response> {
    this.validateUrl(url)
    // Compose our timeout with the caller's signal so node-level timeouts and
    // external cancellation aren't dropped. The timeout signal is never cleared,
    // so it keeps enforcing while the caller reads the body — undici aborts the
    // body stream if the signal fires, closing the "slow/endless body" gap.
    const signal = composeAbortSignal(opts.timeoutMs ?? this.timeoutMs, init.signal)
    const followRedirects = opts.followRedirects ?? true
    const maxHops = followRedirects ? this.maxRedirectHops : 0
    let requestInit: RequestInit = { ...init, redirect: "manual", signal }
    let currentUrl = url
    for (let hop = 0; hop <= maxHops; hop++) {
      const { host, protocol } = new URL(currentUrl)
      this.assertHostAllowed(host, protocol === "https:")
      if (opts.beforeBody && requestInit.body != null) {
        await opts.beforeBody(new URL(currentUrl).origin)
        // The user may have been asked, and the time to answer is not the request's.
        requestInit = { ...requestInit, signal: composeAbortSignal(opts.timeoutMs ?? this.timeoutMs, init.signal) }
      }
      // The last thing before the send that takes time.
      await seeClosedConnections()
      const jar = opts.cookieJar
      // Per hop: a redirect to another host may need another client certificate, or bypass the proxy.
      const dispatcher = this.network.dispatcherFor(currentUrl, opts.rejectUnauthorized ?? true)
      const { init: hopInit, sent } = withJarCookies(requestInit, jar, currentUrl)
      opts.onCookiesSent?.(sent)
      const via = opts.onSend ? watched(dispatcher, hopInit, currentUrl, opts.onSend) : dispatcher
      const ledTo = hop === 0 ? undefined : currentUrl
      const response = await this.fetchImpl(currentUrl, { ...hopInit, dispatcher: via }).catch((error: unknown) => {
        throw atHop(error, ledTo)
      })
      if (jar) storeCookies(jar, response, currentUrl)
      const hopResult = this.resolveHop(currentUrl, response, followRedirects, hop)
      if (hopResult.done) {
        if (ledTo !== undefined) redirectedTo.set(hopResult.response, ledTo)
        return hopResult.response
      }
      await response.body?.cancel()
      requestInit = redirectInit(requestInit, response.status, currentUrl, hopResult.nextUrl, opts.originBound)
      currentUrl = redirectUrl(currentUrl, hopResult.nextUrl, opts.originBound)
    }
    throw new SafeUrlError(`Too many redirects (>${this.maxRedirectHops}) — last URL: ${currentUrl}`)
  }

  /** One redirect-chain step: either the final response, or the next URL to follow. */
  private resolveHop(
    currentUrl: string,
    response: Response,
    followRedirects: boolean,
    hop: number,
  ): { done: true; response: Response } | { done: false; nextUrl: string } {
    if (response.status < 300 || response.status >= 400 || !followRedirects) return { done: true, response }
    const location = response.headers.get("location")
    if (!location) return { done: true, response }
    if (!this.checkRedirectAllowed(currentUrl, location)) {
      throw new SafeUrlError(`Redirect to an unrequestable URL after ${hop + 1} hop(s): ${location}`)
    }
    const nextUrl = new URL(location, currentUrl).toString()
    if (new URL(currentUrl).protocol === "https:" && new URL(nextUrl).protocol === "http:") {
      throw new SafeUrlError(`${HTTPS_DOWNGRADE_MESSAGE}: ${nextUrl}`)
    }
    return { done: false, nextUrl }
  }

  /** GET — no redirect following, validates the URL once. */
  public async safeGet(url: string, init: SafeRequestInit = {}): Promise<Response> {
    return this.safeFetch(url, { ...init, method: "GET", redirect: "manual" })
  }

  /**
   * Read a response body, capped at `maxBytes`. A malicious or compromised
   * endpoint can otherwise return an unbounded or slow-trickling body and
   * exhaust memory/CPU; this stops pulling bytes off the stream (and cancels
   * the underlying connection) the moment the cap is hit instead of buffering
   * the whole thing. A truncated read keeps the first `maxBytes` bytes.
   */
  public async readBodyCapped(response: Response, maxBytes: number): Promise<{ bytes: Buffer; truncated: boolean }> {
    const reader = response.body?.getReader()
    if (!reader) {
      const bytes = Buffer.from(await response.arrayBuffer())
      return bytes.byteLength > maxBytes ? { bytes: bytes.subarray(0, maxBytes), truncated: true } : { bytes, truncated: false }
    }

    const chunks: Buffer[] = []
    let received = 0
    let truncated = false
    for (;;) {
      const { done, value } = await reader.read().catch((error: unknown) => {
        throw bodyFailure(error, response)
      })
      if (done) break
      received += value.byteLength
      if (received > maxBytes) {
        truncated = true
        const overflow = received - maxBytes
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength - overflow))
        await reader.cancel()
        break
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
    return { bytes: Buffer.concat(chunks), truncated }
  }

  /** `readBodyCapped`, decoded as UTF-8. */
  public async readTextCapped(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
    const { bytes, truncated } = await this.readBodyCapped(response, maxBytes)
    return { text: bytes.toString("utf-8"), truncated }
  }
}

/**
 * undici closes a kept connection itself, {@link KEEP_ALIVE_THRESHOLD_MS} before the server said it would.
 * That is enough while the program is never held that long. It can be held twice over: while an answer
 * arrives, so that undici's timer starts late, and again before the next send. So half of it for each.
 */
const UNREAD_LIMIT_MS = KEEP_ALIVE_THRESHOLD_MS / 2

/** The loop has read its sockets at some time after this one. */
let readSince = Number.NEGATIVE_INFINITY
let looking = false

/**
 * A server may close a kept connection while the program is busy. undici then writes the next request on it
 * before the close has been read, and the request fails. So a send first waits for the loop to read its
 * sockets, unless it is known to have done so within {@link UNREAD_LIMIT_MS}. Not every time: waiting sends
 * requests out in bunches, and cost a load run a third of its throughput. Nothing is sent twice.
 */
export async function seeClosedConnections(): Promise<void> {
  if (performance.now() - readSince >= UNREAD_LIMIT_MS) await lookAtSockets()
  else if (!looking) void lookAtSockets()
}

/** The loop reads its sockets between the two immediates. */
async function lookAtSockets(): Promise<void> {
  looking = true
  await nextTurn()
  const armed = performance.now()
  await nextTurn()
  readSince = armed
  looking = false
}

export const HTTPS_DOWNGRADE_MESSAGE = "Refused redirect from HTTPS to HTTP"

/** Every message `describeNetworkError` returns starts with this. */
export const NETWORK_ERROR_PREFIX = "Network error: "

/**
 * Response headers as a name → value record. Set-Cookie is the one header that
 * cannot be comma-joined (an Expires date contains a comma), and `forEach`
 * would keep only the last one, so every Set-Cookie is kept, one per line —
 * a header value can never contain a newline itself.
 */
export function toHeaderRecord(headers: UndiciHeaders): Record<string, string> {
  const record: Record<string, string> = {}
  headers.forEach((value, key) => {
    record[key] = value
  })
  const setCookies = headers.getSetCookie()
  if (setCookies.length > 0) record["set-cookie"] = setCookies.join("\n")
  return record
}

const TLS_ERROR_CODE = /CERT|SELF_SIGNED|ERR_TLS|ERR_SSL|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/

/** The address of the hop a redirect led to, by the response it gave or the failure it ended in. */
const redirectedTo = new WeakMap<object, string>()

/** `error`, noted as coming from `hop` when a redirect led there. */
function atHop(error: unknown, hop: string | undefined): unknown {
  if (hop !== undefined && error instanceof Error) redirectedTo.set(error, hop)
  return error
}

/** A failure while the body of `response` was read, noted with the server that sent it. */
export function bodyFailure(error: unknown, response: Response): unknown {
  return atHop(error, redirectedTo.get(response))
}

/**
 * A readable cause for a failed request, or null when `error` is not a
 * network failure. undici reports every connection failure as `TypeError:
 * fetch failed` and puts the system error (with its `code`) in `cause`, so the
 * chain is walked to the first error that carries one.
 */
export function describeNetworkError(error: unknown, url: string): string | null {
  // The server that failed: after a redirect it is not the one `url` names.
  const hop = error instanceof Error ? redirectedTo.get(error) : undefined
  let host: string
  try {
    host = new URL(hop ?? url).host
  } catch {
    host = url
  }
  for (let current: unknown = error, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth++) {
    const code = (current as { code?: unknown }).code
    if (typeof code !== "string") continue
    const detail = describeErrorCode(code, host, current.message)
    return `${NETWORK_ERROR_PREFIX}${hop === undefined ? "" : "after a redirect, "}${detail} (${code})`
  }
  return null
}

function describeErrorCode(code: string, host: string, message: string): string {
  switch (code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `could not resolve host ${host}`
    case "ECONNREFUSED":
      return `connection refused by ${host}`
    case "ECONNRESET":
    case "EPIPE":
    case "UND_ERR_SOCKET":
      return `connection to ${host} was closed unexpectedly`
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return `connecting to ${host} timed out`
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return `${host} is unreachable`
    default:
      return TLS_ERROR_CODE.test(code) ? `TLS handshake with ${host} failed: ${message}` : message
  }
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1)
  }
  return hostname
}

/**
 * `init` with the jar's cookies for `url` added to its Cookie header. The
 * jar's cookies are added per hop and never written back into the init the
 * redirect chain carries, so a cross-origin hop drops the user's own Cookie
 * header and still gets the jar's cookies for the new host.
 */
function withJarCookies(init: RequestInit, jar: CookieJar | undefined, url: string): { readonly init: RequestInit; readonly sent: readonly SentCookie[] } {
  const headers = new Headers(init.headers)
  const own = headers.get("cookie")
  const ownNames = new Set((own ?? "").split(";").map((pair) => pair.split("=")[0]!.trim()))
  const sentOwn = [...ownNames].filter((name) => name !== "").map((name): SentCookie => ({ name, source: "node" }))
  const fromJar = (jar?.getCookiesSync(url) ?? []).filter((cookie) => !ownNames.has(cookie.key))
  const sent = [...fromJar.map((cookie): SentCookie => ({ name: cookie.key, source: "jar" })), ...sentOwn]
  if (fromJar.length === 0) return { init, sent }
  headers.set("cookie", [...fromJar.map((cookie) => cookie.cookieString()), ...(own ? [own] : [])].join("; "))
  return { init: { ...init, headers }, sent }
}

/**
 * `dispatcher` wrapped to report one hop to `onSend`. Only there is the request
 * final: `fetch` has added its default headers, and a request it refuses never
 * arrives. The wrapper shares the dispatcher's connection pools.
 */
function watched(
  dispatcher: Dispatcher,
  init: RequestInit,
  url: string,
  onSend: (request: OutgoingRequest) => void,
): Dispatcher {
  return dispatcher.compose((dispatch) => (options, handler) => {
    const request: OutgoingRequest = {
      url,
      method: (init.method ?? "GET").toUpperCase(),
      // `fetch` passes its headers as a name to value record.
      headers: { ...(options.headers as Record<string, string>) },
      body: init.body,
      started: false,
    }
    onSend(request)
    const start = handler.onRequestStart?.bind(handler)
    handler.onRequestStart = (controller, context) => {
      request.started = true
      start?.(controller, context)
    }
    return dispatch(options, handler)
  })
}

/** Store every Set-Cookie of `response`; one the jar refuses (another domain, a public suffix) is dropped. */
function storeCookies(jar: CookieJar, response: Response, url: string): void {
  for (const setCookie of response.headers.getSetCookie()) {
    jar.setCookieSync(setCookie, url, { ignoreError: true })
  }
}

const CREDENTIAL_HEADERS = ["authorization", "cookie", "proxy-authorization"]
const BODY_HEADERS = ["content-type", "content-length", "content-encoding", "content-language", "content-location"]

/**
 * The request to send to `nextUrl` after a `status` redirect, per the fetch
 * spec's HTTP-redirect fetch: 303 turns anything but GET/HEAD into a bodiless
 * GET, and so does 301/302 for a POST; 307/308 resend the method and body.
 */
function redirectInit(init: RequestInit, status: number, currentUrl: string, nextUrl: string, bound: OriginBound | undefined): RequestInit {
  const method = (init.method ?? "GET").toUpperCase()
  const headers = new Headers(init.headers)
  const next: RequestInit = { ...init, headers }
  if ((status === 303 && method !== "GET" && method !== "HEAD") || ((status === 301 || status === 302) && method === "POST")) {
    next.method = "GET"
    delete next.body
    for (const name of BODY_HEADERS) headers.delete(name)
  }
  dropCredentials(headers, currentUrl, nextUrl, bound)
  return next
}

/**
 * Credentials the user attached (Authorization, Cookie, Proxy-Authorization
 * and what `bound` calls one) are for the origin they named and are dropped
 * when the redirect leaves it. What only `bound` calls one stays on the usual
 * upgrade of its host to HTTPS. Dropped from the headers the chain carries, so
 * a redirect back does not get them again.
 */
function dropCredentials(headers: Headers, currentUrl: string, nextUrl: string, bound: OriginBound | undefined): void {
  const { origin } = new URL(nextUrl)
  if (new URL(currentUrl).origin === origin) return
  const upgrade = isHttpsUpgrade(currentUrl, nextUrl)
  for (const [name, value] of [...headers]) {
    if (!CREDENTIAL_HEADERS.includes(name) && (upgrade || bound?.isCredentialHeader(name, value) !== true)) continue
    headers.delete(name)
    bound?.onWithheld(name, origin)
  }
}

/**
 * The same host name going from HTTP on port 80 to HTTPS on port 443: not
 * another party, as Python's `requests` has it too.
 */
export function isHttpsUpgrade(from: string, to: string): boolean {
  const before = new URL(from)
  const after = new URL(to)
  // A scheme's default port reads as "".
  return before.protocol === "http:" && after.protocol === "https:" && before.hostname === after.hostname && before.port === "" && after.port === ""
}

/**
 * The address to request next. A server that redirects elsewhere often copies
 * the query along, an API key in it too: such a parameter is taken out when the
 * origin changes (the HTTPS upgrade aside). Only a value the query just sent
 * held can be a copy: the rest, a sign-in's `client_id` or a signed download
 * address, is the server's own and stays as it wrote it.
 */
function redirectUrl(currentUrl: string, nextUrl: string, bound: OriginBound | undefined): string {
  const next = new URL(nextUrl)
  if (bound === undefined || new URL(currentUrl).origin === next.origin || isHttpsUpgrade(currentUrl, nextUrl)) return nextUrl
  const sent = new Set(new URL(currentUrl).searchParams.values())
  const pairs = next.search.slice(1).split("&")
  const kept = pairs.filter((pair) => {
    const [name, value] = [...new URLSearchParams(pair)][0] ?? []
    if (name === undefined || !sent.has(value!) || !bound.isCredentialParam(name, value!)) return true
    bound.onWithheld(name, next.origin)
    return false
  })
  if (kept.length === pairs.length) return nextUrl
  next.search = kept.join("&")
  return next.toString()
}

/**
 * Compose the caller's signal with our own deadline so node-level timeouts and
 * external cancellation aren't dropped. The timeout signal is never cleared,
 * so it keeps enforcing while the caller reads the body — undici aborts the
 * body stream if the signal fires, closing the "slow/endless body" gap.
 *
 * SSE listeners with an event finish rule can deliberately wait without a
 * deadline. Their AbortController still owns cancellation; never create an
 * `AbortSignal.timeout(0)`, which aborts immediately rather than meaning none.
 */
function composeAbortSignal(timeoutMs: number, callerSignal: AbortSignal | null | undefined): AbortSignal {
  const signals: AbortSignal[] = []
  if (timeoutMs > 0) signals.push(AbortSignal.timeout(timeoutMs))
  if (callerSignal) signals.push(callerSignal)
  return signals.length === 1 ? signals[0]! : AbortSignal.any(signals)
}
