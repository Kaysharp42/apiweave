import http from "node:http"
import net from "node:net"
import type { AddressInfo } from "node:net"

const LOOPBACK_V4 = "127.0.0.1"
const LOOPBACK_V6 = "::1"
const PROBE_TIMEOUT_MS = 500
const FREE_PORT_ATTEMPTS = 5

export interface LoopbackListener {
  readonly port: number
  readonly servers: readonly http.Server[]
}

/**
 * Listens on the first of `ports` this computer can give us, else on any free
 * one. Loopback only, on both addresses: a browser may try either for a
 * `.localhost` name, and one left to another program would open that program.
 */
export async function listenOnLoopback(
  ports: readonly number[],
  createServer: () => http.Server,
): Promise<LoopbackListener> {
  const candidates = [...new Set(ports), ...Array.from({ length: FREE_PORT_ATTEMPTS }, () => 0)]
  let lastError: unknown
  for (const port of candidates) {
    // Windows lets us bind 127.0.0.1 over a program on 0.0.0.0, silently
    // taking its localhost traffic, so ask whether anyone answers first.
    if (port !== 0 && (await isAnswered(port))) continue
    try {
      return await bindBoth(port, createServer)
    } catch (error) {
      // EACCES: ports below 1024 on macOS and Linux, and ranges Windows reserves.
      if (!hasCode(error, "EADDRINUSE", "EACCES")) throw error
      lastError = error
    }
  }
  throw lastError
}

async function bindBoth(port: number, createServer: () => http.Server): Promise<LoopbackListener> {
  const v4 = createServer()
  const bound = await listen(v4, port, LOOPBACK_V4)
  const v6 = createServer()
  try {
    await listen(v6, bound, LOOPBACK_V6)
    return { port: bound, servers: [v4, v6] }
  } catch (error) {
    if (hasCode(error, "EADDRNOTAVAIL", "EAFNOSUPPORT")) return { port: bound, servers: [v4] }
    await new Promise((resolve) => v4.close(resolve))
    throw error
  }
}

function listen(server: http.Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => {
      server.removeListener("error", reject)
      resolve((server.address() as AddressInfo).port)
    })
  })
}

async function isAnswered(port: number): Promise<boolean> {
  const answers = await Promise.all([LOOPBACK_V4, LOOPBACK_V6].map((host) => connects(port, host)))
  return answers.includes(true)
}

function connects(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const settle = (answered: boolean): void => {
      socket.destroy()
      resolve(answered)
    }
    socket.setTimeout(PROBE_TIMEOUT_MS, () => settle(false))
    socket.once("connect", () => settle(true))
    socket.once("error", () => settle(false))
  })
}

function hasCode(error: unknown, ...codes: readonly string[]): boolean {
  return codes.includes((error as NodeJS.ErrnoException).code ?? "")
}