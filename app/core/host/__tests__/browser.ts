import http from "node:http"
import { WebSocket } from "ws"
import type { ContractResult } from "@shared/contract/errors"
import { WEB_EVENTS_PATH, WEB_EVENTS_PROTOCOL, WEB_INVOKE_PATH, WEB_SESSION_PATH, WEB_SESSION_STORAGE_KEY } from "@shared/constants/webInterface"

export interface Reply {
  readonly status: number
  readonly body: string
  readonly headers: http.IncomingHttpHeaders
}

/** A request as a browser at `origin` sends it. `.localhost` is this computer, which Node does not know. */
export function send(origin: string, path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  const { host, port } = new URL(origin)
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: "127.0.0.1", port: port || 80, path, method: options.method ?? "GET", agent: false, headers: { Host: host, ...options.headers } },
      (response) => {
        let body = ""
        response.on("data", (chunk) => (body += String(chunk)))
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }))
      },
    )
    request.on("error", reject)
    request.end(options.body)
  })
}

/** Signs in with the host's link, and then does what the page does. */
export async function signIn(link: string) {
  const { origin, pathname, search } = new URL(link)
  const page = await send(origin, pathname + search)
  const token = new RegExp(`localStorage\\.setItem\\("${WEB_SESSION_STORAGE_KEY}", "([\\w-]+)"\\)`).exec(page.body)?.[1] ?? ""
  const headers = { Authorization: `Bearer ${token}`, Origin: origin }

  return {
    origin,
    token,
    session: async (): Promise<number> => (await send(origin, WEB_SESSION_PATH, { headers })).status,
    /** A router call. */
    async invoke<T>(domain: string, action: string, payload?: unknown): Promise<T> {
      const reply = await send(origin, WEB_INVOKE_PATH, { method: "POST", headers, body: JSON.stringify({ domain, action, payload }) })
      const result = JSON.parse(reply.body) as ContractResult<T>
      if (!result.ok) throw new Error(result.error.message)
      return result.data
    },
    /** A privileged call, over the socket. */
    call(channel: string, ...args: unknown[]): Promise<unknown> {
      const { host, port } = new URL(origin)
      const socket = new WebSocket(`ws://127.0.0.1:${port || 80}${WEB_EVENTS_PATH}`, [WEB_EVENTS_PROTOCOL, token], { headers: { Host: host, Origin: origin } })
      return new Promise((resolve, reject) => {
        socket.on("error", reject)
        socket.on("open", () => socket.send(JSON.stringify({ id: 1, channel, args })))
        socket.on("message", (data) => {
          const reply = JSON.parse(String(data)) as { id?: number; ok: boolean; data?: unknown; message?: string }
          // Events of the host arrive on the same socket.
          if (reply.id !== 1) return
          socket.close()
          if (reply.ok) resolve(reply.data)
          else reject(new Error(reply.message))
        })
      })
    },
  }
}
