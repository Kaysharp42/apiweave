import { createHash, createHmac } from "node:crypto"
import { runInNewContext } from "node:vm"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { z } from "zod"
import { WEB_EVENTS_PATH, WEB_EVENTS_PROTOCOL, WEB_INVOKE_PATH, WEB_PROOF_PATH, WEB_SESSION_PATH, WEB_SESSION_STORAGE_KEY, WEB_SIGNED_OUT_PATH } from "@shared/constants/webInterface"
import { parseWithBytes, stringifyWithBytes } from "@shared/utils/bytesJson"
import { IpcRouter } from "../../ipc/router"
import { WebHost, type WebHostOptions } from "../host"
import { isOwnUser } from "../peer_user"
import { WebSessionStore } from "../session_store"

interface Reply {
  readonly status: number
  readonly headers: http.IncomingHttpHeaders
  readonly body: string
}

// The real check of the user at the other end, which one test has answer otherwise.
vi.mock("../peer_user", { spy: true })

let host: WebHost
let saved: string | undefined
let now: number
const received: unknown[] = []
const calls = { call: vi.fn<WebHostOptions["calls"]["call"]>(), closed: vi.fn<WebHostOptions["calls"]["closed"]>() }

function createHost(ports: readonly number[] = [], extra: Partial<WebHostOptions> = {}): WebHost {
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
    ...extra,
  })
}

const origin = (): string => host.url() ?? ""
const port = (): number => Number(new URL(origin()).port)

/** `http.request`, because `fetch` will not send a chosen Host or Origin. */
function send(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; beforeBody?: () => Promise<void> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: port(),
        path,
        method: options.method ?? "GET",
        // The user is asked for once per connection.
        agent: false,
        headers: { Host: new URL(origin()).host, ...options.headers },
      },
      (res) => {
        let body = ""
        res.on("data", (chunk) => (body += String(chunk)))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on("error", reject)
    if (options.beforeBody === undefined) {
      req.end(options.body)
      return
    }
    req.flushHeaders()
    options.beforeBody().then(() => req.end(options.body), reject)
  })
}

const signInPath = (): string => host.signInUrl().slice(origin().length)

/** The token the sign-in page stores in the browser, if it is one. */
const storedToken = (page: Reply): string | undefined =>
  new RegExp(`localStorage\\.setItem\\("${WEB_SESSION_STORAGE_KEY}", "([\\w-]+)"\\)`).exec(page.body)?.[1]

async function signIn(): Promise<{ readonly Authorization: string }> {
  return { Authorization: `Bearer ${storedToken(await send(signInPath())) ?? ""}` }
}

const session = async (headers: Record<string, string>): Promise<number> => (await send(WEB_SESSION_PATH, { headers })).status

const invoke = (headers: Record<string, string>, beforeBody?: () => Promise<void>): Promise<Reply> =>
  send(WEB_INVOKE_PATH, {
    method: "POST",
    headers,
    ...(beforeBody === undefined ? {} : { beforeBody }),
    body: stringifyWithBytes({ domain: "secrets", action: "set", payload: { sealed: new Uint8Array([0, 128, 255]) } }),
  })

/** As the page does: a browser cannot set a socket's headers, so the token is a subprotocol. */
function openEvents({ Authorization, ...headers }: Record<string, string>): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port()}${WEB_EVENTS_PATH}`, [WEB_EVENTS_PROTOCOL, Authorization?.split(" ")[1] ?? "none"], {
    headers: { Host: new URL(origin()).host, ...headers },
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
  it("tells the page that its sign-ins end with the host, whether or not it names what it offers", async () => {
    const page = async (extra: Partial<WebHostOptions>): Promise<string> => {
      await host.stop({ signOut: false })
      host = createHost([], { serveFile: async () => new Response("<head></head>", { headers: { "Content-Type": "text/html" } }), ...extra })
      await host.start()
      return (await send("/")).body
    }
    const told = '<meta name="apiweave-sign-ins-end" content="Run &#34;it&#34; again.">'

    const own = await page({ signInsEndWithHost: true, signedOutText: 'Run "it" again.' })
    expect(own).toBe(`<head>${told}</head>`)
    expect(await page({ signInsEndWithHost: true, signedOutText: 'Run "it" again.', offers: [] })).toContain(told)
    expect(await page({ offers: [] })).not.toContain("apiweave-sign-ins-end")
  })

  it("tells a browser that is not signed in how to, and gives it nothing of the user's", async () => {
    expect(await session({})).toBe(401)
    expect((await send(WEB_SIGNED_OUT_PATH)).body).toContain("Open in browser")
    expect((await invoke({ Origin: origin() })).status).toBe(401)
    await expect(openEvents({ Origin: origin() })).rejects.toThrow("403")
    expect(received).toEqual([])
  })

  it("grants temporary same-origin access and revokes it without ending normal sign-ins", async () => {
    const existing = await signIn()
    const automatic = (Origin: string) => send(WEB_SESSION_PATH, { method: "POST", headers: { Origin } })
    expect((await automatic(origin())).status).toBe(401)
    host.setSignInRequired(false)
    expect(host.signInUrl()).toBe(origin())
    expect((await automatic("http://evil.test")).status).toBe(403)
    const { token } = JSON.parse((await automatic(origin())).body) as { token: string }
    const headers = { Authorization: `Bearer ${token}`, Origin: origin() }
    expect((await invoke(headers)).status).toBe(200)
    const socket = await openEvents(headers)
    const closed = new Promise((resolve) => socket.once("close", resolve))
    host.setSignInRequired(true)
    await closed
    expect(await session(headers)).toBe(401)
    expect(await session(existing)).toBe(204)
    host.setSignInRequired(false)
    expect(await session(headers)).not.toBe(204)
    await host.stop({ signOut: false })
    expect(host.signInRequired).toBe(true)
  })

  it("tells what the host remembers on a signed-in GET only, not with the temporary token", async () => {
    await host.stop({ signOut: false })
    host = createHost([], { remembered: () => ({ lastWorkspaceSlug: "team" }) })
    await host.start()
    host.setSignInRequired(false)
    const asked = (method: string, headers: Record<string, string>) => send(WEB_SESSION_PATH, { method, headers: { Origin: origin(), ...headers } })

    expect((await asked("GET", {})).body).not.toContain("team")
    const entered = JSON.parse((await asked("POST", {})).body) as { token: string }
    expect(Object.keys(entered)).toEqual(["token"])

    const headers = { Authorization: `Bearer ${entered.token}` }
    expect(JSON.parse((await asked("GET", headers)).body)).toEqual({ lastWorkspaceSlug: "team" })
    expect((await asked("POST", headers)).status).toBe(204)
    host.setSignInRequired(true)
    expect((await asked("GET", headers)).status).toBe(401)
  })

  it("runs no call whose session ended while its body was on the way", async () => {
    host.setSignInRequired(false)
    const reply = await send(WEB_SESSION_PATH, { method: "POST", headers: { Origin: origin() } })
    const { token } = JSON.parse(reply.body) as { token: string }
    const checked = vi.spyOn(WebSessionStore.prototype, "isSignedIn")
    const answer = await invoke({ Authorization: `Bearer ${token}`, Origin: origin() }, async () => {
      // Ending the session tests nothing until the headers have passed their own check.
      await vi.waitFor(() => expect(checked).toHaveBeenCalled())
      host.setSignInRequired(true)
    })
    checked.mockRestore()
    expect(answer.status).toBe(401)
    expect(received).toEqual([])
  })

  it("signs a browser in once per link", async () => {
    const path = signInPath()
    expect(await session({ Authorization: `Bearer ${storedToken(await send(path))}` })).toBe(204)
    expect(storedToken(await send(path))).toBeUndefined()

    const expired = signInPath()
    now += 60_000
    expect(storedToken(await send(expired))).toBeUndefined()
  })

  // A browser sends a cookie to every port of this name, and another user of the computer may listen on one.
  it("keeps the sign-in out of cookies, and takes none that an earlier version set", async () => {
    const page = await send(signInPath())
    expect(page.headers["set-cookie"]).toBeUndefined()
    const cookie = `apiweave_session=${storedToken(page)}`
    expect(await session({ Cookie: cookie })).toBe(401)
    expect((await invoke({ Cookie: cookie, Origin: origin() })).status).toBe(401)
    await expect(openEvents({ Cookie: cookie, Origin: origin() })).rejects.toThrow("403")

    const token = "from-1.7.1"
    const stopped = port()
    await host.stop({ signOut: false })
    saved = JSON.stringify({ port: stopped, sessions: [{ hash: createHash("sha256").update(token).digest("hex"), expiresAt: now + 1000 }] })
    host = createHost([stopped])
    await host.start()
    expect(await session({ Authorization: `Bearer ${token}` })).toBe(401)
  })

  it("goes on to the place of the page that the link names, and to no other address", async () => {
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec((await send(signInPath())).body)![1]!
    const goesTo = (hash: string): URL => {
      let to = ""
      runInNewContext(script, { localStorage: { setItem: () => undefined }, location: { hash, replace: (url: string) => (to = url) } })
      return new URL(to, `${origin()}/sign-in`)
    }
    expect(goesTo("#/acme/workflows/wf-1").href).toBe(`${origin()}/#/acme/workflows/wf-1`)
    expect(goesTo("").href).toBe(`${origin()}/`)
    for (const hash of ["#//other.invalid/x", "#https://other.invalid", "#@other.invalid", "#\\other.invalid"]) {
      expect(goesTo(hash)).toMatchObject({ origin: origin(), pathname: "/" })
    }
  })

  it("writes no sign-in down when sign-ins end with it, and drops those written before", async () => {
    const earlier = await signIn()
    const stopped = port()
    await host.stop({ signOut: false })
    expect(JSON.parse(saved!).signedIn).toHaveLength(1)

    host = createHost([stopped], { signInsEndWithHost: true })
    await host.start()
    expect(JSON.parse(saved!)).toEqual({ port: stopped, signedIn: [] })
    expect(await session(earlier)).toBe(401)
    const now = await signIn()
    expect(await session(now)).toBe(204)
    expect(JSON.parse(saved!)).toEqual({ port: stopped, signedIn: [] })
    expect((await send(WEB_SIGNED_OUT_PATH)).body).toContain("A sign-in ends when APIWeave stops, after 30 days at the latest.")
  })

  // On Linux another user can read the sign-in link in the browser's arguments. Here the app is the one that runs as somebody else.
  it.runIf(process.platform === "linux")("answers no other user of this computer, whatever they know", async () => {
    const signedIn = await signIn()
    const link = signInPath()
    const user = vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1)
    try {
      expect(await send(link)).toMatchObject({ status: 403 })
      expect(await session(signedIn)).toBe(403)
      await expect(openEvents({ ...signedIn, Origin: origin() })).rejects.toThrow("403")
    } finally {
      user.mockRestore()
    }
    // The link was not used up.
    expect(storedToken(await send(link))).toBeDefined()
  })

  it("refuses another site even when the browser is signed in", async () => {
    const signedIn = await signIn()
    // DNS rebinding: the attacker's own name, pointed at this computer.
    expect((await send("/", { headers: { ...signedIn, Host: `evil.test:${port()}` } })).status).toBe(421)
    for (const other of ["http://evil.test", `http://localhost:${port()}`, `http://${new URL(origin()).hostname}:1`]) {
      expect((await invoke({ ...signedIn, Origin: other })).status).toBe(403)
      await expect(openEvents({ ...signedIn, Origin: other })).rejects.toThrow("403")
    }
    expect((await invoke({ ...signedIn })).status).toBe(403)
    expect(received).toEqual([])
  })

  it("answers an address that is none with 400", async () => {
    expect((await send("//")).status).toBe(400)
  })

  it("shows a tab that it holds its sign-in, without being sent it", async () => {
    const sha = (text: string): string => createHash("sha256").update(text).digest("hex")
    const prove = async (token: string): Promise<Reply> => send(`${WEB_PROOF_PATH}?session=${sha(sha(token))}&nonce=n1`)
    const proofFor = (token: string): string => createHmac("sha256", sha(token)).update("n1").digest("hex")
    const token = (await signIn()).Authorization.slice("Bearer ".length)

    expect(JSON.parse((await prove(token)).body)).toEqual({ proof: proofFor(token) })
    expect((await prove("never signed in")).status).toBe(401)
    // What the host stores names no sign-in: a tab names one by the hash of it.
    expect((await send(`${WEB_PROOF_PATH}?session=${sha(token)}&nonce=n1`)).status).toBe(401)

    host.setSignInRequired(false)
    const temporary = await send(WEB_SESSION_PATH, { method: "POST", headers: { Origin: origin() } })
    const { token: lent } = JSON.parse(temporary.body) as { token: string }
    expect(JSON.parse((await prove(lent)).body)).toEqual({ proof: proofFor(lent) })
    host.setSignInRequired(true)
    expect((await prove(lent)).status).toBe(401)

    now += 31 * 24 * 60 * 60 * 1000
    expect((await prove(token)).status).toBe(401)
  })

  it("proves nothing under another name, or to a program of another user", async () => {
    const sha = (text: string): string => createHash("sha256").update(text).digest("hex")
    const token = (await signIn()).Authorization.slice("Bearer ".length)
    const path = `${WEB_PROOF_PATH}?session=${sha(sha(token))}&nonce=n1`

    expect((await send(path, { headers: { Host: `evil.test:${port()}` } })).status).toBe(421)
    vi.mocked(isOwnUser).mockResolvedValueOnce(false)
    expect((await send(path)).status).toBe(403)
    expect((await send(path)).status).toBe(200)
  })

  it("stores no token a browser could sign in with", async () => {
    const token = (await signIn()).Authorization.slice("Bearer ".length)
    expect(token).not.toBe("")
    expect(saved).not.toContain(token)
  })
})

describe("WebHost's address", () => {
  const linked = (): string => new URL(host.signInUrl()).hostname

  it("has a new name at each start, and makes no link under an earlier one", async () => {
    const names = [linked()]
    expect(names[0]).toMatch(/^apiweave-[0-9a-f]{12}\.localhost$/)

    // A long sleep changes nothing: the server that runs is the one the link names.
    now += 24 * 60 * 60 * 1000
    expect(linked()).toBe(names[0])

    // Turned off and on again.
    await host.stop({ signOut: true })
    await host.start()
    names.push(linked())

    // Started again, on the port of before and then with that port taken.
    const taken = port()
    await host.stop({ signOut: false })
    host = createHost([taken])
    await host.start()
    expect(port()).toBe(taken)
    names.push(linked())

    await host.stop({ signOut: false })
    const other = http.createServer()
    await new Promise<void>((resolve) => other.listen(taken, "0.0.0.0", resolve))
    try {
      host = createHost([taken])
      await host.start()
      expect(port()).not.toBe(taken)
      names.push(linked())
      host.setSignInRequired(false)
      expect(new URL(host.signInUrl()).hostname).toBe(names.at(-1))
    } finally {
      await new Promise((resolve) => other.close(resolve))
    }
    expect(new Set(names).size).toBe(names.length)
  })

  it("tells an old address how to get back, and gives it no link, no sign-in and not the name in use", async () => {
    const old = new URL(origin()).host
    const headers = await signIn()
    const samePort = [port()]
    await host.stop({ signOut: false })
    host = createHost(samePort)
    await host.start()
    const link = signInPath()

    for (const Host of [old, `apiweave.localhost:${port()}`, `localhost:${port()}`, `127.0.0.1:${port()}`]) {
      for (const path of ["/", link, WEB_SESSION_PATH, WEB_SIGNED_OUT_PATH]) {
        const reply = await send(path, { headers: { Host, ...headers } })
        expect(reply.status).toBe(421)
        expect(reply.body).toContain("Open in browser")
        const said = reply.body + JSON.stringify(reply.headers)
        expect(said).not.toContain(new URL(origin()).hostname)
        expect(said).not.toContain("code=")
        expect(storedToken(reply)).toBeUndefined()
      }
      await expect(openEvents({ Host, Origin: origin(), ...headers })).rejects.toThrow("403")
    }
    // The link was not used up.
    expect(storedToken(await send(link))).toBeDefined()
  })

  it("sends the theme it remembers with the page, which paints before the page can ask", async () => {
    await host.stop({ signOut: false })
    host = createHost([], {
      signInsEndWithHost: true,
      theme: () => "mono",
      serveFile: async () => new Response("<head></head>", { headers: { "Content-Type": "text/html" } }),
    })
    await host.start()

    expect((await send("/")).body).toContain('<meta name="apiweave-theme" content="mono">')
  })
})

describe("WebHost for a signed-in browser", () => {
  it("serves the app, dispatches calls with their bytes intact, and streams events", async () => {
    const headers = { ...(await signIn()), Origin: origin() }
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
    const socket = await openEvents({ ...(await signIn()), Origin: origin() })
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
    const headers = { ...(await signIn()), Origin: origin() }
    const body = stringifyWithBytes({ domain: "workflows", action: "list", payload: undefined })
    const reply = await send(WEB_INVOKE_PATH, { method: "POST", headers, body })
    expect(reply.status).toBe(500)
    expect(parseWithBytes(reply.body)).toEqual({ message: "Something went wrong in APIWeave" })
  })

  it("stays signed in across a restart of a host with its own name, until the session expires or the interface is turned off", async () => {
    await host.stop({ signOut: false })
    host = createHost([], { name: "editor" })
    await host.start()
    const headers = await signIn()
    const samePort = [port()]
    const restart = async (signOut: boolean): Promise<void> => {
      await host.stop({ signOut })
      host = createHost(samePort, { name: "editor" })
      await host.start()
    }

    await restart(false)
    expect(await session(headers)).toBe(204)
    now += 30 * 24 * 60 * 60 * 1000
    expect(await session(headers)).toBe(401)

    const again = await signIn()
    await restart(true)
    expect(await session(again)).toBe(401)
  })

  it("moves off a port another program answers on, and signs every browser out", async () => {
    const headers = await signIn()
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
      expect(await session(headers)).toBe(401)
    } finally {
      await new Promise((resolve) => other.close(resolve))
    }
  })
})
