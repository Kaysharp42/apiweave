import { randomBytes, timingSafeEqual } from "node:crypto"
import http from "node:http"
import type { Socket } from "node:net"
import { Readable } from "node:stream"
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js"
import { MCP_PROOF_PATH, mcpProof } from "./contract"

/** How long the app may take to answer with its proof. */
const PROOF_TIMEOUT_MS = 5_000
/** A proof is under 100 bytes; whatever answers with much more is not the app. */
const MAX_PROOF_BYTES = 1024

/** Something answered on the port without proving that it knows the token. It was sent neither the token nor the request. */
export class Unproven extends Error {
  public constructor(public readonly port: number) {
    super(`The server on port ${port} did not prove that it is APIWeave.`)
  }
}

/**
 * `fetch` for the app's MCP server, and the only thing that holds the token on the way out. Another
 * program can be listening on a port the app has left, so each request opens a connection, has the
 * other end prove that it knows the token, and is then sent over that same connection or not at all.
 */
export function provenFetch(token: string): FetchLike {
  return async (url, init = {}) => {
    const target = new URL(url)
    const signal = init.signal ?? undefined
    // At most one connection, kept after the proof so that the request can follow on it.
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
    try {
      const proven = await prove(agent, target, token, signal)
      const headers = { ...Object.fromEntries(new Headers(init.headers)), authorization: `Bearer ${token}` }
      return await new Promise<Response>((resolve, reject) => {
        const request = http.request(target, { agent, method: init.method ?? "GET", headers, signal })
        request.once("socket", (socket) => {
          // Nothing is written before `end`, so another connection gets nothing.
          if (socket === proven) return void request.end(init.body ?? undefined)
          reject(new Unproven(Number(target.port)))
          request.destroy()
        })
        request.once("response", (response) => {
          response.once("close", () => agent.destroy())
          resolve(asResponse(response))
        })
        request.on("error", reject)
      })
    } catch (error) {
      agent.destroy()
      // As `fetch` reports it, with the socket's error as the cause.
      throw error instanceof Unproven ? error : new TypeError("fetch failed", { cause: error })
    }
  }
}

/** The connection whose other end answered a fresh nonce with the right proof for the port that was called. */
function prove(agent: http.Agent, target: URL, token: string, signal: AbortSignal | undefined): Promise<Socket> {
  const port = Number(target.port)
  const nonce = randomBytes(32).toString("hex")
  const expected = Buffer.from(mcpProof(token, nonce, port))
  return new Promise((resolve, reject) => {
    const request = http.request(new URL(`${MCP_PROOF_PATH}?nonce=${nonce}`, target), { agent, signal })
    // Rejected first and destroyed bare: an error handed to `destroy` can surface on a socket nothing listens to.
    const refuse = (): void => {
      clearTimeout(timer)
      reject(new Unproven(port))
      request.destroy()
    }
    const timer = setTimeout(refuse, PROOF_TIMEOUT_MS)
    const fail = (error: NodeJS.ErrnoException): void => {
      clearTimeout(timer)
      // Nobody listening is not the same as somebody answering wrongly.
      reject(error.code === "ECONNREFUSED" ? error : new Unproven(port))
    }
    request.on("error", fail)
    request.once("response", (response) => {
      const { socket } = response
      let body = ""
      response.setEncoding("utf8")
      response.on("error", fail)
      response.on("data", (chunk: string) => {
        body += chunk
        if (body.length > MAX_PROOF_BYTES) refuse()
      })
      response.once("end", () => {
        clearTimeout(timer)
        if (response.statusCode === 200 && holds(body, expected)) resolve(socket)
        else reject(new Unproven(port))
      })
    })
    request.end()
  })
}

function holds(body: string, expected: Buffer): boolean {
  let proof: unknown
  try {
    proof = (JSON.parse(body) as { proof?: unknown } | null)?.proof
  } catch {
    return false
  }
  if (typeof proof !== "string") return false
  const given = Buffer.from(proof)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function asResponse(response: http.IncomingMessage): Response {
  const status = response.statusCode ?? 0
  // A `Response` of these statuses may not have a body.
  const empty = status === 204 || status === 205 || status === 304
  if (empty) response.resume()
  return new Response(empty ? null : (Readable.toWeb(response) as ReadableStream), {
    status,
    headers: response.headers as Record<string, string>,
  })
}
