import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { z } from "zod"
import { WEB_EVENTS_PATH, WEB_INTERFACE_HOST, WEB_INVOKE_PATH } from "@shared/constants/webInterface"
import { parseWithBytes, stringifyWithBytes } from "@shared/utils/bytesJson"
import { IpcRouter } from "../../ipc/router"
import { WebHost, type WebHostOptions } from "../host"

interface Reply {
  readonly status: number
  readonly headers: http.IncomingHttpHeaders
  readonly body: string
}

let host: WebHost
let saved: string | undefined
let now: number
const received: unknown[] = []
const calls = { call: vi.fn<WebHostOptions["calls"]["call"]>(), closed: vi.fn<WebHostOptions["calls"]["closed"]>() }

function createHost(ports: readonly number[] = []): WebHost {
  const router = new IpcRouter()
  router.register("secrets", "set", {
    input: z.object({ sealed: z.instanceof(Uint8Array) }),
    output: z.object({ stored: z.number() }),
    handle: ({ sealed }) => {
      received.push(sealed)
      return { stored: sealed.length }
    },
  })
  router.register("canvasSettings", "get", {
    input: z.object({}).optional(),
    output: z.string(),
    handle: () => "settings",
  })
  router.register("workflows", "list", {
    input: z.unknown(),
    output: z.string(),
    handle: () => {
      throw new Error("ENOENT: C:\\Users\\someone\\apiweave.db")
    },
  })
  return new WebHost({
    router,
    calls,
    ports,
    now: () => now,
    serveFile: async (pathname) => new Response(`file ${pathname}`, { headers: { "Content-Type": "text/html" } }),
    state: { read: () => saved, write: (state) => (saved = state) },
  })
}

const origin = (): string => host.url() ?? ""
const port = (): number => Number(new URL(origin()).port)

/** `http.request`, because `fetch` will not send a chosen Host or Origin. */
function send(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: port(),
        path,
        method: options.method ?? "GET",
        headers: { Host: `${WEB_INTERFACE_HOST}:${port()}`, ...options.headers },
      },
      (res) => {
        let body = ""
        res.on("data", (chunk) => (body += String(chunk)))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on("error", reject)
    req.end(options.body)
  })
}

const signInPath = (): string => host.signInUrl().slice(origin().length)

async function signIn(): Promise<string> {
  const reply = await send(signInPath())
  return reply.headers["set-cookie"]?.[0]?.split(";")[0] ?? ""
}

const invoke = (headers: Record<string, string>): Promise<Reply> =>
  send(WEB_INVOKE_PATH, {
    method: "POST",
    headers,
    body: stringifyWithBytes({ domain: "secrets", action: "set", payload: { sealed: new Uint8Array([0, 128, 255]) } }),
  })

function openEvents(headers: Record<string, string>): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port()}${WEB_EVENTS_PATH}`, {
    headers: { Host: `${WEB_INTERFACE_HOST}:${port()}`, ...headers },
  })
  return new Promise((resolve, reject) => {
    socket.on("open", () => resolve(socket))
    socket.on("error", reject)
  })
}

beforeEach(async () => {
  saved = undefined
  now = 1_000_000
  received.length = 0
  calls.call.mockReset()
  calls.closed.mockReset()
  host = createHost()
  await host.start()
})

afterEach(() => host.stop({ signOut: false }))

describe("WebHost access", () => {
  it("serves nothing but the sign-in message to a browser that is not signed in", async () => {
    const page = await send("/")
    expect(page.status).toBe(401)
    expect(page.body).toContain("Open in browser")
    expect((await invoke({ Origin: origin() })).status).toBe(401)
    await expect(openEvents({ Origin: origin() })).rejects.toThrow("403")
    expect(received).toEqual([])
  })

  it("signs a browser in once per link, with a cookie scripts and other sites cannot use", async () => {
    const path = signInPath()
    const first = await send(path)
    expect(first.status).toBe(303)
    expect(first.headers["set-cookie"]?.[0]).toMatch(/; HttpOnly; SameSite=Lax/)
    expect((await send(path)).status).toBe(401)

    const expired = signInPath()
    now += 60_000
    expect((await send(expired)).status).toBe(401)
  })

  it("refuses another site even when the browser is signed in", async () => {
    const cookie = await signIn()
    // DNS rebinding: the attacker's own name, pointed at this computer.
    expect((await send("/", { headers: { Cookie: cookie, Host: `evil.test:${port()}` } })).status).toBe(421)
    for (const other of ["http://evil.test", `http://localhost:${port()}`, `http://${WEB_INTERFACE_HOST}:1`]) {
      expect((await invoke({ Cookie: cookie, Origin: other })).status).toBe(403)
      await expect(openEvents({ Cookie: cookie, Origin: other })).rejects.toThrow("403")
    }
    expect((await invoke({ Cookie: cookie })).status).toBe(403)
    expect(received).toEqual([])
  })

  it("stores no token a browser could sign in with", async () => {
    const token = (await signIn()).split("=")[1] ?? ""
    expect(token).not.toBe("")
    expect(saved).not.toContain(token)
  })
})

describe("WebHost for a signed-in browser", () => {
  it("serves the app, dispatches calls with their bytes intact, and streams events", async () => {
    const headers = { Cookie: await signIn(), Origin: origin() }
    expect((await send("/", { headers })).body).toBe("file /")

    const reply = await invoke(headers)
    expect(parseWithBytes(reply.body)).toEqual({ ok: true, data: { stored: 3 } })
    expect(received).toEqual([new Uint8Array([0, 128, 255])])

    // A call without a payload, which JSON leaves out altogether.
    const bare = stringifyWithBytes({ domain: "canvasSettings", action: "get", payload: undefined })
    const settings = await send(WEB_INVOKE_PATH, { method: "POST", headers, body: bare })
    expect(parseWithBytes(settings.body)).toEqual({ ok: true, data: "settings" })

    const socket = await openEvents(headers)
    const message = new Promise((resolve) => socket.on("message", (data) => resolve(JSON.parse(String(data)))))
    host.publish("apiweave:run-started", { runId: "r1" })
    expect(await message).toEqual({ channel: "apiweave:run-started", payload: { runId: "r1" } })
  })

  it("answers each privileged call by its id, for the tab that asked, until its sign-in ends", async () => {
    calls.call.mockImplementation(async (_client, channel, args) => {
      if (channel === "git:refused") throw new Error("Sign in first.")
      return args
    })
    const socket = await openEvents({ Cookie: await signIn(), Origin: origin() })
    const ask = (message: unknown): Promise<unknown> => {
      const answer = new Promise((resolve) => socket.once("message", (data) => resolve(JSON.parse(String(data)))))
      socket.send(JSON.stringify(message))
      return answer
    }

    expect(await ask({ id: 1, channel: "git:status", args: ["ws"] })).toEqual({ id: 1, ok: true, data: ["ws"] })
    expect(await ask({ id: 2, channel: "git:refused", args: [] })).toEqual({ id: 2, ok: false, message: "Sign in first." })
    now += 30 * 24 * 60 * 60 * 1000
    expect(await ask({ id: 3, channel: "git:status", args: ["ws"] })).toMatchObject({ id: 3, ok: false })
    expect(calls.call).toHaveBeenCalledTimes(2)

    const [tab] = host.clients()
    socket.close()
    await vi.waitFor(() => expect(calls.closed).toHaveBeenCalledWith(tab))
    expect(host.clients()).toEqual([])
  })

  it("keeps the details of an unexpected error out of the reply", async () => {
    const headers = { Cookie: await signIn(), Origin: origin() }
    const body = stringifyWithBytes({ domain: "workflows", action: "list", payload: undefined })
    const reply = await send(WEB_INVOKE_PATH, { method: "POST", headers, body })
    expect(reply.status).toBe(500)
    expect(parseWithBytes(reply.body)).toEqual({ message: "Something went wrong in APIWeave" })
  })

  it("stays signed in across a restart, until the session expires or the interface is turned off", async () => {
    const headers = { Cookie: await signIn() }
    const samePort = [port()]
    const restart = async (signOut: boolean): Promise<void> => {
      await host.stop({ signOut })
      host = createHost(samePort)
      await host.start()
    }

    await restart(false)
    expect((await send("/", { headers })).status).toBe(200)
    now += 30 * 24 * 60 * 60 * 1000
    expect((await send("/", { headers })).status).toBe(401)

    const again = { Cookie: await signIn() }
    await restart(true)
    expect((await send("/", { headers: again })).status).toBe(401)
  })

  it("moves off a port another program answers on, and signs every browser out", async () => {
    const headers = { Cookie: await signIn() }
    const before = origin()
    const taken = port()
    await host.stop({ signOut: false })

    // On every address, as most servers listen: Windows would still let us bind loopback over it.
    const other = http.createServer((_req, res) => res.end("other"))
    await new Promise<void>((resolve) => other.listen(taken, "0.0.0.0", resolve))
    expect((other.address() as AddressInfo).port).toBe(taken)
    try {
      host = createHost([taken])
      await host.start()
      expect(port()).not.toBe(taken)
      expect(host.previousUrl()).toBe(before)
      expect((await send("/", { headers })).status).toBe(401)
    } finally {
      await new Promise((resolve) => other.close(resolve))
    }
  })
})
