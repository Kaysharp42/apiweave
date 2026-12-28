import { randomBytes, timingSafeEqual } from "node:crypto"
import http from "node:http"
import type { Socket } from "node:net"
import { Readable } from "node:stream"
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js"
import { MCP_PROOF_PATH, mcpProof } from "./contract"

/** How long the app may take to answer with its proof, unless the caller says otherwise. */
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
 * No proof within the time allowed. Like any other missing proof, nothing was sent. But the app may
 * only be busy, so on an open session this is no reason to give the session up.
 */
export class LateProof extends Unproven {
  public constructor(port: number, limitMs: number) {
    super(port)
    this.message = `APIWeave did not answer on port ${port} within ${limitMs / 1000} seconds, so this call was not sent. It may be busy: try again.`
  }
}

/**
 * `fetch` for the app's MCP server, and the only thing that holds the token on the way out. Another
 * program can be listening on a port the app has left, so each request opens a connection, has the
 * other end prove that it knows the token, and is then sent over that same connection or not at all.
 */
export function provenFetch(token: string, proofTimeoutMs: () => number = () => PROOF_TIMEOUT_MS): FetchLike {
  return async (url, init = {}) => {
    const target = new URL(url)
    const signal = init.signal ?? undefined
    // At most one connection, kept after the proof so that the request can follow on it.
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
    try {
      const proven = await prove(agent, target, token, proofTimeoutMs(), signal)
      const headers = { ...Object.fromEntries(new Headers(init.headers)), authorization: `Bearer ${token}` }
      const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const request = http.request(target, { agent, method: init.method ?? "GET", headers, signal })
        request.once("socket", (socket) => {
          // Nothing is written before `end`, so another connection gets nothing.
          if (socket === proven) return void request.end(init.body ?? undefined)
          reject(new Unproven(Number(target.port)))
          request.destroy()
        })
        request.once("response", (response) => {
          response.once("close", () => agent.destroy())
          resolve(response)
        })
        request.on("error", reject)
      })
      return new Response(Readable.toWeb(response) as ReadableStream, {
        status: response.statusCode ?? 0,
        headers: response.headers as Record<string, string>,
      })
    } catch (error) {
      agent.destroy()
      // A request its caller gave up is reported as `fetch` reports it, so that nothing tries it again.
      if (signal?.aborted) throw signal.reason
      // As `fetch` reports it, with the socket's error as the cause.
      throw error instanceof Unproven ? error : new TypeError("fetch failed", { cause: error })
    }
  }
}

/** The connection whose other end answered a fresh nonce with the right proof for this very connection. */
function prove(agent: http.Agent, target: URL, token: string, limitMs: number, signal: AbortSignal | undefined): Promise<Socket> {
  const port = Number(target.port)
  const nonce = randomBytes(32).toString("hex")
  return new Promise((resolve, reject) => {
    const request = http.request(new URL(`${MCP_PROOF_PATH}?nonce=${nonce}`, target), { agent, signal })
    // Rejected first and destroyed bare: an error handed to `destroy` can surface on a socket nothing listens to.
    const refuse = (error: Unproven = new Unproven(port)): void => {
      clearTimeout(timer)
      reject(error)
      request.destroy()
    }
    // Over the whole answer: a program that sends it a byte at a time gets no longer.
    const timer = setTimeout(() => refuse(new LateProof(port, limitMs)), limitMs)
    const fail = (error: NodeJS.ErrnoException): void => {
      clearTimeout(timer)
      // Nobody listening is not the same as somebody answering wrongly.
      reject(error.code === "ECONNREFUSED" ? error : new Unproven(port))
    }
    request.on("error", fail)
    request.once("response", (response) => {
      const { socket } = response
      const { localAddress: address, localPort } = socket
      let body = ""
      response.setEncoding("utf8")
      response.on("error", fail)
      response.on("data", (chunk: string) => {
        body += chunk
        if (body.length > MAX_PROOF_BYTES) refuse()
      })
      response.once("end", () => {
        clearTimeout(timer)
        const named = address !== undefined && localPort !== undefined
        if (named && response.statusCode === 200 && holds(body, mcpProof(token, nonce, port, { address, port: localPort }))) resolve(socket)
        else reject(new Unproven(port))
      })
    })
    request.end()
  })
}

function holds(body: string, expected: string): boolean {
  let proof: unknown
  try {
    proof = (JSON.parse(body) as { proof?: unknown } | null)?.proof
  } catch {
    return false
  }
  if (typeof proof !== "string") return false
  const given = Buffer.from(proof)
  return given.length === expected.length && timingSafeEqual(given, Buffer.from(expected))
}
