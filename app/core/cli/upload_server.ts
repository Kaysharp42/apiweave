import { ReadableStream } from "node:stream/web"
import { setTimeout as sleep } from "node:timers/promises"
import type { Dispatcher, RequestInit, Response } from "undici"
import { z } from "zod"
import { version } from "../../package.json"
import { SafeHttp, describeNetworkError } from "../runner/safe_http"

/** The upload is done with: 0 nothing to fix, 2 the server or the file says no, 4 it did not get there. */
export class UploadEnd extends Error {
  public constructor(public readonly exit: 0 | 2 | 4, message: string) {
    super(message)
  }
}

export interface UploadTiming {
  /** How long one request is tried again after it first failed. */
  readonly retryForMs: number
  /** The first pause between two tries; each next one is twice as long, up to `maxPauseMs`. */
  readonly pauseMs: number
  readonly maxPauseMs: number
  /** How long the whole command may take. */
  readonly totalMs: number
  readonly importMs: number
  readonly pollMs: number
  readonly requestMs: number
  readonly partMs: number
}

export const UPLOAD_TIMING: UploadTiming = {
  retryForMs: 5 * 60_000,
  pauseMs: 1000,
  maxPauseMs: 30_000,
  totalMs: 30 * 60_000,
  importMs: 60_000,
  pollMs: 1000,
  requestMs: 60_000,
  partMs: 10 * 60_000,
}

const MAX_ANSWER_BYTES = 1024 * 1024
const CERTIFICATE_CODE = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)/

/** A problem document (RFC 9457), of which every part may be missing: a proxy answers too. */
const ProblemSchema = z.object({
  code: z.string().optional().catch(undefined),
  title: z.string().optional().catch(undefined),
  detail: z.string().optional().catch(undefined),
  requestId: z.string().optional().catch(undefined),
})

export interface Answer {
  readonly status: number
  readonly ok: boolean
  /** Undefined when the answer is not JSON. */
  readonly body: unknown
  readonly location: string | null
}

export interface RequestContent {
  /** Built anew for every try: it says when it was sent. */
  readonly json?: () => unknown
  readonly part?: { readonly bytes: Buffer; readonly sha256: string }
  readonly signal: AbortSignal
}

export const problemOf = (answer: Answer): z.infer<typeof ProblemSchema> => ProblemSchema.safeParse(answer.body).data ?? {}

/** What an answer that is not a success means for the bundle. */
export function refusal(answer: Answer): UploadEnd {
  if (answer.status >= 300 && answer.status < 400) {
    return new UploadEnd(2, `refused: the server redirects to ${answer.location ?? "another address"}. The token is not sent there; give --server the server's own address`)
  }
  const { code, title, detail, requestId } = problemOf(answer)
  const why = `${detail ?? title ?? "no reason given"}${requestId === undefined ? "" : ` [request ${requestId}]`}`
  // A read-only server takes nothing, and that must not fail the job.
  if (code === "server_read_only") {
    return new UploadEnd(0, `not sent, the server takes no uploads at the moment (${code}): ${why.replace(/\.$/, "")}. Keep the file to upload it later`)
  }
  if (answer.status === 401) return new UploadEnd(2, `refused: the server does not accept the token in APIWEAVE_TOKEN: ${why}`)
  if (answer.status === 404 && code === undefined) return new UploadEnd(2, "refused: there is no upload API at this address. Check --server")
  return new UploadEnd(2, `refused (${code ?? `HTTP ${answer.status}`}): ${why}`)
}

export interface UploadServer {
  readonly timing: UploadTiming
  request(method: Method, route: string, content: RequestContent): Promise<Answer>
}

type Method = "GET" | "POST" | "PUT"

/** Why a request is worth another try, and how long the server asks to wait. */
interface Failure {
  readonly reason: string
  readonly waitMs: number
}

interface Connection {
  readonly base: string
  readonly token: string
  readonly dispatcher: Dispatcher
  readonly timing: UploadTiming
}

/** The pause after try number `tries`: doubling to a limit, spread so that the jobs of one pipeline do not come back together, and on top of what the server asks. */
export function pauseBefore(tries: number, askedMs: number, { pauseMs, maxPauseMs }: Pick<UploadTiming, "pauseMs" | "maxPauseMs">, random = Math.random()): number {
  return askedMs + Math.min(pauseMs * 2 ** (tries - 1), maxPauseMs) * (0.5 + random / 2)
}

/**
 * The upload endpoints of one server. A request is tried again after a network
 * error, 408, 429 and 5xx. Redirects are never followed, so the token goes
 * nowhere else.
 */
export function createUploadServer(connection: Connection, notice: (message: string) => void): UploadServer {
  const { timing } = connection
  const http = new SafeHttp()
  // 0 once the server has been given up on: what is left gets one try each.
  let retryForMs = timing.retryForMs
  return {
    timing,
    async request(method, route, content) {
      let failingSince: number | undefined
      for (let tries = 1; ; tries += 1) {
        content.signal.throwIfAborted()
        const tried = await attempt(http, connection, method, route, content)
        if ("status" in tried) return tried
        failingSince ??= Date.now()
        const wait = pauseBefore(tries, tried.waitMs, timing)
        if (Date.now() + wait - failingSince > retryForMs) {
          retryForMs = 0
          throw new UploadEnd(4, `not sent, gave up trying: ${tried.reason}`)
        }
        notice(`${tried.reason}; trying again`)
        await sleep(wait, undefined, { signal: content.signal })
      }
    },
  }
}

/** One try: the answer, or why it is worth another. */
async function attempt(http: SafeHttp, connection: Connection, method: Method, route: string, content: RequestContent): Promise<Answer | Failure> {
  const { base, timing } = connection
  // Outside the try: an error here is ours, and another try would meet it again.
  const init = initOf(method, connection, content)
  try {
    const response = await http.safeFetch(`${base}${route}`, init, { followRedirects: false, timeoutMs: content.part ? timing.partMs : timing.requestMs })
    const { answer, truncated } = await readAnswer(http, response)
    // Whatever such an answer holds, the next one may be better.
    if (answer.status === 408 || answer.status === 429 || answer.status >= 500) return { reason: serverFailure(answer), waitMs: retryAfterMs(response) }
    if (truncated) throw new UploadEnd(2, "refused: the server's answer is larger than 1 MB. Check --server")
    return answer
  } catch (error) {
    if (content.signal.aborted || error instanceof UploadEnd) throw error
    return { reason: networkFailure(error, base), waitMs: 0 }
  }
}

function initOf(method: Method, { token, dispatcher }: Connection, { json, part, signal }: RequestContent): RequestInit {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, "user-agent": `apiweave-cli/${version}`, accept: "application/json" }
  const init: RequestInit = { method, headers, signal, dispatcher }
  if (json !== undefined) {
    headers["content-type"] = "application/json"
    init.body = JSON.stringify(json())
  }
  if (part !== undefined) {
    headers["content-type"] = "application/octet-stream"
    headers["content-digest"] = `sha-256=:${part.sha256}:`
    headers["content-length"] = String(part.bytes.length)
    // As a stream, because fetch copies a buffer it is given.
    init.body = ReadableStream.from([part.bytes])
    init.duplex = "half"
  }
  return init
}

async function readAnswer(http: SafeHttp, response: Response): Promise<{ readonly answer: Answer; readonly truncated: boolean }> {
  const { text, truncated } = await http.readTextCapped(response, MAX_ANSWER_BYTES)
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  return { answer: { status: response.status, ok: response.status >= 200 && response.status < 300, body, location: response.headers.get("location") }, truncated }
}

function serverFailure(answer: Answer): string {
  const { code, detail } = problemOf(answer)
  return `the server answered ${answer.status}${code === undefined ? "" : ` (${code})`}${detail === undefined ? "" : `: ${detail}`}`
}

/** Throws for a certificate the CLI does not trust: another try meets the same one. */
function networkFailure(error: unknown, base: string): string {
  const reason = describeNetworkError(error, base) ?? `the server did not answer (${error instanceof Error ? error.message : String(error)})`
  if (CERTIFICATE_CODE.test(errorCode(error))) throw new UploadEnd(4, `not sent: ${reason}. For a private certificate authority use --ca-cert <file>`)
  return reason
}

/** The code of the system or TLS error underneath, which `fetch` puts in `cause`. */
function errorCode(error: unknown): string {
  for (let current = error; current instanceof Error; current = current.cause) {
    const { code } = current as { code?: unknown }
    if (typeof code === "string") return code
  }
  return ""
}

/** `Retry-After`, in seconds or as a date. */
function retryAfterMs(response: Response): number {
  const value = response.headers.get("retry-after")
  if (value === null) return 0
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return ms > 0 ? ms : 0
}
