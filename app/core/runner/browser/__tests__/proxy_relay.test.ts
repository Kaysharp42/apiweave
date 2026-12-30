// fallow-ignore-file weakened-tests -- this suite drives a real browser and skips itself when none is installed, so a machine without one still passes.
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { chromium, firefox, type Browser } from "playwright-core"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { fixture } from "../../__tests__/network_test_servers"
import { BrowserRecording, type RecordingListener } from "../recording"
import { BrowserSession, launchBrowser, type BrowserLaunchSettings } from "../session"
import { browserNetwork } from "../network"
import { browserProxy } from "../proxy"
import { startProxyRelay, type ProxyRelay } from "../proxy_relay"
import { EXIT_FAILED, EXIT_PASSED, runCli } from "../../../cli/cli"
import { leaked, rawRequest, requestVia, startProxy, startSite, unusedPort, withLogin, type ProxyOptions, type Site, type SiteOptions } from "./support/proxy_fixture"

const PROXY_USER = "fake-proxy-user-marker-4Qa", PROXY_PASS = "fake-proxy-pass-marker-8Zb", WRONG_PASS = "fake-wrong-pass-marker-2Mc"
const REFUSED = "Browser step: the proxy refused its login. Check the proxy settings, or --proxy."
const SILENT_LISTENER: RecordingListener = { step: () => undefined, warning: () => undefined, ended: () => undefined }

let channel: BrowserChannel | undefined
const cleanups: Array<() => unknown> = []

beforeAll(async () => { channel = await findTestBrowser() }, BROWSER_SEARCH_TIMEOUT_MS)
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await Promise.resolve(close()).catch(() => undefined) })

async function keep<T extends { close(): unknown }>(value: T): Promise<T> {
  cleanups.push(() => value.close()); return value
}
const openProxy = (options?: ProxyOptions) => startProxy(options).then(keep)
const openSite = (options?: SiteOptions) => startSite(options).then(keep)
const login = (proxy: { readonly url: string }, password = PROXY_PASS): string => withLogin(proxy.url, PROXY_USER, password)
const settingsFor = (proxyUrl: string, extra: Partial<BrowserLaunchSettings> = {}): BrowserLaunchSettings => ({
  headless: true, ...(channel === undefined ? {} : { channel }), ...browserNetwork({ proxy: proxyUrl }), ...extra,
})

async function openRelay(proxyUrl: string, ca?: readonly string[]): Promise<ProxyRelay> {
  const proxy = browserProxy({ proxy: proxyUrl })
  if (proxy === undefined) throw new Error("invalid test proxy URL")
  return keep(await startProxyRelay(proxy, ca))
}

async function relayWith(respond: NonNullable<ProxyOptions["respond"]>, extra: ProxyOptions = {}): Promise<number> {
  return relayPort((await openRelay(login(await openProxy({ username: PROXY_USER, password: PROXY_PASS, respond, ...extra })))).server)
}

function relayPort(server: string | undefined): number {
  if (server === undefined) throw new Error("relay did not start")
  return Number(new URL(server).port)
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port })
    const finish = (value: boolean): void => { socket.destroy(); resolve(value) }
    socket.once("connect", () => finish(true)); socket.once("error", () => finish(false)); setTimeout(() => finish(false), 300)
  })
}

async function waitClosed(port: number): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) { if (!(await accepts(port))) return; await new Promise((resolve) => setTimeout(resolve, 50)) }
  throw new Error(`relay port ${port} is still open`)
}

interface LaunchedProxy { readonly server: string; readonly username?: string; readonly password?: string }

interface LaunchTarget {
  launch(options?: { proxy?: { server: string; username?: string; password?: string } }): Promise<Browser>
}

async function captureLaunch<T>(work: (calls: LaunchedProxy[], fail: (make: () => Error) => void) => Promise<T>): Promise<{ readonly result: T; readonly calls: LaunchedProxy[] }> {
  const targets = [chromium, firefox] as unknown as LaunchTarget[]
  const originals = targets.map((target) => target.launch.bind(target))
  const calls: LaunchedProxy[] = []
  let failure: (() => Error) | undefined
  const spies = targets.map((target, index) =>
    vi.spyOn(target, "launch").mockImplementation(async (options) => {
      const proxy = options?.proxy
      calls.push({ server: proxy?.server ?? "", ...(proxy?.username === undefined ? {} : { username: proxy.username }), ...(proxy?.password === undefined ? {} : { password: proxy.password }) })
      if (failure !== undefined) throw failure()
      return originals[index]!(options)
    }),
  )
  try { return { result: await work(calls, (make) => { failure = make }), calls } } finally { for (const spy of spies) spy.mockRestore() }
}

async function runWorkflow(urls: readonly string[], proxy: string, env: Record<string, string> = {}): Promise<{ code: number; output: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-proxy-"))
  const file = path.join(dir, "w.json")
  let stdout = ""
  let stderr = ""
  const nodes = [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    ...urls.map((url, index) => ({ nodeId: `b${index + 1}`, type: "browser", label: `step ${index + 1}`, position: { x: 0, y: 0 }, config: { action: "navigate", url } })),
    { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
  ]
  const workflow = { workflowId: "wf_proxy", name: "Proxy workflow", description: "", nodes, edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })), variables: {}, tags: [], selectedEnvironmentId: null }
  try {
    fs.writeFileSync(file, JSON.stringify({ workflow }))
    const code = await runCli(["run", file, "--browser", channel ?? "chromium", "--proxy", proxy], { env, cwd: dir, stdout: { write: (text: string) => (stdout += text) }, stderr: { write: (text: string) => (stderr += text) } })
    return { code, output: `${stdout}\n${stderr}` }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

describe("browser proxy login", { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  it("opens an event stream before its first event byte", async () => {
    const port = await relayWith((_q, r) => { r.writeHead(200, { "content-type": "text/event-stream" }); r.flushHeaders(); setTimeout(() => r.end("data: 1\n\n"), 700) })
    const started = Date.now()
    const result = await new Promise<{ h: number; d: number }>((resolve, reject) => {
      const request = http.get({ host: "127.0.0.1", port, path: "http://sse.test/", headers: { host: "sse.test" }, agent: false }, (response) => {
        const h = Date.now() - started
        response.once("data", () => { const d = Date.now() - started; request.destroy(); resolve({ h, d }) })
      })
      request.on("error", reject)
    })
    expect(result.h).toBeLessThan(400)
    expect(result.d).toBeGreaterThanOrEqual(600)
  })
  it("keeps piping an upload after the reply starts", async () => {
    const port = await relayWith((q, r) => { r.writeHead(200); r.write("start "); let n = 0; q.on("data", (c: Buffer) => (n += c.length)); q.on("end", () => r.end(`got ${n}`)) })
    const result = await requestVia(port, "http://progress.test/", { method: "POST" }, Buffer.alloc(3 * 1024 * 1024, 0x63))
    expect([result.status, result.body.toString()]).toEqual([200, "start got 3145728"])
  })
  it("delivers an early reply to a large upload", async () => {
    const port = await relayWith((q, r) => { q.resume(); r.writeHead(413, { "content-length": "3" }).end("big") })
    const early = await requestVia(port, "http://upload.test/big", { method: "POST" }, Buffer.alloc(8 * 1024 * 1024, 0x61))
    expect([early.status, early.body.toString()]).toEqual([413, "big"])
  })
  it("preserves raw UTF-8 response headers", async () => {
    const port = await relayWith((q) => {
      if ((q.url ?? "").endsWith("/redir")) q.socket.end(Buffer.from("HTTP/1.1 302 Found\r\nLocation: /caf\u00e9\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", "utf8"))
    })
    const raw = await rawRequest(port, "GET http://redir.test/redir HTTP/1.1\r\nHost: redir.test\r\nConnection: close\r\n\r\n")
    expect(raw.includes(Buffer.from("Location: /caf\u00e9\r\n", "utf8"))).toBe(true)
  })
  it("closes the connection on a chunked reply that also carries a content-length", async () => {
    const port = await relayWith((q) => {
      q.socket.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 20\r\n\r\n5\r\nhello\r\n0\r\n\r\n")
    })
    const raw = await rawRequest(port, "GET http://clte.test/ HTTP/1.1\r\nHost: clte.test\r\nConnection: close\r\n\r\n")
    expect(raw.toString()).not.toContain("200")
  })
  it("relays a 20 KB address and fails an address over the header limit instead of passing", async (context) => {
    if (channel === undefined) context.skip()
    const seen: number[] = []
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS, respond: (q, r) => { seen.push((q.url ?? "").length); r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>ok</title>") } })
    const good = await runWorkflow([`http://a.test/${"a".repeat(20000)}`], login(proxy))
    expect(good.code).toBe(EXIT_PASSED)
    expect(seen.some((length) => length > 20000)).toBe(true)
    const huge = await runWorkflow([`http://a.test/${"a".repeat(300000)}`], login(proxy))
    expect(huge.code).toBe(EXIT_FAILED)
    expect(huge.output).toMatch(/Browser step: the page could not be loaded: (?:net::|NS_ERROR_)/)
    // As a whole word: a duration such as "4.431s" is not the status.
    expect(huge.output).not.toMatch(/\b431\b/)
  })
  it("delivers a whole slow read through a CONNECT tunnel", async () => {
    const target = net.createServer((socket) => {
      socket.once("data", (chunk) => {
        const size = Number(/N(\d+)/.exec(chunk.toString())?.[1] ?? 0)
        socket.end(Buffer.alloc(size, 1))
      })
    })
    const targetSockets = new Set<net.Socket>()
    target.on("connection", (socket) => { targetSockets.add(socket); socket.on("close", () => targetSockets.delete(socket)) })
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve))
    cleanups.push(async () => { for (const socket of targetSockets) socket.destroy(); await new Promise<void>((resolve) => target.close(() => resolve())) })
    const targetPort = (target.address() as net.AddressInfo).port
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS })
    const relay = await openRelay(login(proxy))
    const size = 4_160_000
    let received = 0
    await new Promise<void>((resolve, reject) => {
      const client = net.connect(relayPort(relay.server), "127.0.0.1")
      cleanups.push(async () => client.destroy())
      let headed = false
      client.on("connect", () => client.write(`CONNECT slow.test:${targetPort} HTTP/1.1\r\nHost: slow.test:${targetPort}\r\n\r\n`))
      client.on("data", (chunk) => {
        if (headed) { received += chunk.length; return }
        const end = chunk.indexOf("\r\n\r\n")
        if (end < 0) return
        headed = true
        received += chunk.length - end - 4
        client.pause()
        client.write(`N${size}`)
        setTimeout(() => client.resume(), 1_500)
      })
      client.on("end", () => resolve())
      client.on("error", reject)
    })
    expect(received).toBe(size)
  })
  it("explains an unreachable proxy for a failed navigation", async (context) => {
    if (channel === undefined) context.skip()
    const dead = await unusedPort()
    const { code, output } = await runWorkflow(["http://a.test/"], withLogin(`http://127.0.0.1:${dead}`, PROXY_USER, PROXY_PASS))
    expect(code).toBe(EXIT_FAILED)
    expect(output).toContain("Browser step: the proxy could not be reached. Check the proxy settings, or --proxy.")
    expect(output).not.toContain("the proxy refused its login")
    for (const marker of [PROXY_USER, PROXY_PASS, `127.0.0.1:${dead}`]) expect(output).not.toContain(marker)
  })
  it("never sends the proxy login to a 401 site on two loads over HTTP and HTTPS in a run", async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS })
    const httpSite = await openSite()
    const httpsSite = await openSite({ https: true, requireClientCert: true })
    const session = new BrowserSession(settingsFor(login(proxy), { ignoreHttpsErrors: true, clientCertificates: [{ origin: `https://a.test:${httpsSite.port}`, cert: fixture("client.pem"), key: fixture("client.key") }] }))
    try {
      await session.run(async ({ page }) => {
        for (const load of ["/1", "/2"]) {
          // Full Chrome fails a 401 navigation without credentials; these loads are proven by the site requests below.
          await page.goto(httpSite.url("a.test", load)).catch(() => undefined)
          await page.goto(httpsSite.url("a.test", load)).catch(() => undefined)
        }
      })
    } finally {
      await session.close()
    }
    for (const site of [httpSite, httpsSite]) {
      expect(site.requests.some((item) => item.url === "/1")).toBe(true)
      expect(site.requests.some((item) => item.url === "/2")).toBe(true)
      expect(leaked(site.requests, PROXY_USER, PROXY_PASS)).toBe(false)
    }
    expect(httpsSite.requests.filter((item) => ["/1", "/2"].includes(item.url)).every((item) => item.clientCertificate === "apiweave-client")).toBe(true)
  })
  it("never sends the proxy login to a 401 site on two loads over HTTP and HTTPS while recording", async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS })
    const httpSite = await openSite({ handler: (q, r) => { if ((q.headers.host ?? "").startsWith("start.test")) r.writeHead(200, { "content-type": "text/html" }).end("<title>Start</title>"); else r.writeHead(401, { "www-authenticate": 'Basic realm="R"' }).end("<title>Denied</title>") } })
    const httpsSite = await openSite({ https: true })
    let recording: BrowserRecording | undefined
    try {
      recording = await BrowserRecording.start({ launch: settingsFor(login(proxy), { ignoreHttpsErrors: true }), startUrl: httpSite.url("start.test", "/"), values: { env: {}, secrets: {} }, takenSecretNames: new Set<string>(), newStepId: () => "recording-step", listener: SILENT_LISTENER, throttleMs: 20 })
      const page = recording.page
      expect(page).not.toBeNull()
      if (page === null) return
      for (const load of ["/1", "/2"]) {
        // Full Chrome fails a 401 navigation without credentials; these loads are proven by the site requests below.
        await page.goto(httpSite.url("a.test", load)).catch(() => undefined)
        await page.goto(httpsSite.url("a.test", load)).catch(() => undefined)
      }
    } finally {
      await recording?.stop()
    }
    for (const site of [httpSite, httpsSite]) {
      expect(site.requests.some((item) => item.url === "/1")).toBe(true)
      expect(site.requests.some((item) => item.url === "/2")).toBe(true)
      expect(leaked(site.requests, PROXY_USER, PROXY_PASS)).toBe(false)
    }
  })
  it("fails navigation and recording start with the refused-login message", async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS })
    const wrong = login(proxy, WRONG_PASS)
    for (const [scheme, start] of [["http", "http://a.test/start"], ["https", "https://a.test/start"]] as const) {
      const { code, output } = await runWorkflow([start], wrong)
      expect(code, scheme).toBe(EXIT_FAILED)
      expect(output, scheme).toContain(REFUSED)
      for (const marker of [PROXY_USER, PROXY_PASS, WRONG_PASS, "a.test", `127.0.0.1:${new URL(proxy.url).port}`]) expect(output, `${scheme} leaked ${marker}`).not.toContain(marker)
      const error = await BrowserRecording.start({ launch: settingsFor(wrong, { ignoreHttpsErrors: true }), startUrl: start, values: { env: {}, secrets: {} }, takenSecretNames: new Set<string>(), newStepId: () => scheme, listener: SILENT_LISTENER, throttleMs: 20 }).then((result) => { void result.stop(); return undefined }, (caught: unknown) => caught)
      expect(error, scheme).toBeInstanceOf(Error)
      expect((error as Error).message, scheme).toBe(REFUSED)
    }
  })
  it("does not use the refused-login message for an unrelated failure", async (context) => {
    if (channel === undefined) context.skip()
    let slow = (): void => undefined
    const slowReached = new Promise<void>((resolve) => { slow = resolve })
    let reset = (): void => undefined
    const resetReached = new Promise<void>((resolve) => { reset = resolve })
    let slowClosed = (): void => undefined
    const slowSocketClosed = new Promise<void>((resolve) => { slowClosed = resolve })
    const proxy = await openProxy({
      username: PROXY_USER,
      password: PROXY_PASS,
      respond: (q, r) => {
        if ((q.url ?? "").endsWith("/slow")) { slow(); q.socket.once("close", slowClosed); return }
        if ((q.url ?? "").endsWith("/reset")) { reset(); q.socket.destroy(); return }
        r.writeHead(200, { "content-type": "text/html" }).end("ok")
      },
    })
    const relay = await openRelay(login(proxy))
    const port = relayPort(relay.server)
    const cancelled = http.request({ host: "127.0.0.1", port, path: "http://a.test/slow", headers: { host: "a.test" }, agent: false }, (response) => response.resume())
    cancelled.on("error", () => undefined)
    cancelled.end()
    await slowReached
    cancelled.destroy()
    await slowSocketClosed
    await new Promise((resolve) => setTimeout(resolve, 25))
    const unreachableAfterCancel = relay.proxyUnreachable()
    const resetRequest = http.request({ host: "127.0.0.1", port, path: "http://a.test/reset", headers: { host: "a.test" }, agent: false }, (response) => response.resume())
    const resetDone = new Promise<void>((resolve) => { resetRequest.once("error", () => resolve()); resetRequest.once("close", () => resolve()) })
    resetRequest.end()
    await resetReached
    await resetDone
    expect([unreachableAfterCancel, relay.proxyUnreachable()]).toEqual([false, false])
    let site!: Site
    site = await openSite({ handler: (q, r) => { if (q.url === "/x.png") r.writeHead(200).end("x"); else r.writeHead(200, { "content-type": "text/html" }).end(`<img src="http://cdn.test:${site.port}/x.png">`) } })
    const { code, output } = await runWorkflow([`http://127.0.0.1:${site.port}/`, `http://127.0.0.1:${await unusedPort()}/`], login(proxy, WRONG_PASS), { NO_PROXY: "127.0.0.1" })
    expect(code).toBe(EXIT_FAILED)
    expect(output).toContain(
      `Browser step: the page could not be loaded: ${channel === "firefox" ? "NS_ERROR_CONNECTION_REFUSED" : "net::ERR_CONNECTION_REFUSED"}`,
    )
    expect(output).not.toContain("the proxy refused its login")
  })
  it("does not reuse an earlier refused login for a later reset", async (context) => {
    if (channel === undefined) context.skip()
    // Chrome sends requests of its own through the proxy at any moment, so the proxy accepts the login before the second page.
    let refusing = true
    const proxy = await openProxy({
      respond: (_request, response) => {
        if (refusing) response.writeHead(407, { "proxy-authenticate": 'Basic realm="P"', "content-length": 0 }).end()
        else response.writeHead(204).end()
      },
    })
    const target = await openSite({
      handler: (request, response) => {
        if (request.url === "/reset") {
          request.socket.destroy()
          return
        }
        response.writeHead(200, { "content-type": "text/html" }).end("ok")
      },
    })
    const proxyOptions = browserProxy({ proxy: login(proxy, WRONG_PASS), noProxy: "127.0.0.1" })
    if (proxyOptions === undefined) throw new Error("invalid test proxy URL")
    const session = new BrowserSession({ headless: true, ...(channel === undefined ? {} : { channel }), proxy: proxyOptions })
    try {
      const first = await session.run(async ({ page }) => {
        try {
          await page.goto("http://a.test/start")
          return undefined
        } catch (error) {
          return error
        }
      })
      expect(first).toBeInstanceOf(Error)
      expect(session.proxyFailure(first)).toBe("the proxy refused its login. Check the proxy settings, or --proxy.")
      refusing = false
      const second = await session.run(async ({ page }) => {
        try {
          await page.goto(`http://127.0.0.1:${target.port}/reset`)
          return undefined
        } catch (error) {
          return error
        }
      })
      expect(second).toBeInstanceOf(Error)
      expect((second as Error).message).toMatch(/NS_ERROR_NET_RESET|ERR_EMPTY_RESPONSE/)
      expect(session.proxyFailure(second)).toBeUndefined()
    } finally {
      await session.close()
    }
  })
  it("leaves a proxy without a login on the direct path and starts no relay", async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await openProxy({ respond: (_q, r) => r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>direct</title>") })
    const captured = await captureLaunch(async () => {
      const session = new BrowserSession(settingsFor(proxy.url))
      try {
        return await session.run(async ({ page }) => { await page.goto("http://noauth.test/"); return page.title() })
      } finally {
        await session.close()
      }
    })
    expect(captured.result).toBe("direct")
    expect(captured.calls).toEqual([{ server: proxy.url }])
  })
  it("closes the relay when the browser disconnects and after a failed launch", async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await openProxy({ username: PROXY_USER, password: PROXY_PASS })
    const settings = settingsFor(login(proxy))
    const captured = await captureLaunch(async (calls, fail) => {
      const { browser } = await launchBrowser(settings)
      expect(await accepts(relayPort(calls[0]?.server))).toBe(true)
      await browser.close()
      await waitClosed(relayPort(calls[0]?.server))
      fail(() => new Error("Failed to launch browser process: test failure"))
      await expect(launchBrowser(settings)).rejects.toThrow(/could not be started/)
      await waitClosed(relayPort(calls[1]?.server))
    })
    expect(captured.calls).toHaveLength(2)
    for (const call of captured.calls) {
      expect(call.server).not.toBe(proxy.url)
      expect(new URL(call.server).hostname).toBe("127.0.0.1")
      expect([call.username, call.password]).toEqual([undefined, undefined])
    }
  })
  // Another user of the computer can connect to a loopback port. Here the app is the one that runs as somebody else.
  it.runIf(process.platform === "linux")("serves no other user of this computer, over an IPv4 or an IPv6 socket", async () => {
    let connected = 0
    const upstream = net.createServer((socket) => {
      connected += 1
      socket.once("data", () => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"))
    })
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve))
    cleanups.push(() => new Promise<void>((resolve) => upstream.close(() => resolve())))
    const port = relayPort((await openRelay(login({ url: `http://127.0.0.1:${(upstream.address() as net.AddressInfo).port}` }))).server)
    const user = vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1)
    try {
      for (const host of ["127.0.0.1", "::ffff:127.0.0.1"]) {
        for (const request of ["GET http://a.test/ HTTP/1.1\r\nHost: a.test\r\n\r\n", "CONNECT a.test:443 HTTP/1.1\r\nHost: a.test:443\r\n\r\n"]) {
          // Closed or reset, without a byte of answer.
          const answer = await rawRequest(port, request, host).catch((error: NodeJS.ErrnoException) => Buffer.from(error.code === "ECONNRESET" ? "" : String(error)))
          expect(answer.toString()).toBe("")
        }
      }
      expect(connected).toBe(0)
    } finally {
      user.mockRestore()
    }
    // A refused connection does not end the relay.
    for (const host of ["127.0.0.1", "::ffff:127.0.0.1"]) {
      const answer = await rawRequest(port, "GET http://a.test/ HTTP/1.1\r\nHost: a.test\r\nConnection: close\r\n\r\n", host)
      expect(answer.toString()).toMatch(/^HTTP\/1\.1 200 .*ok$/s)
    }
    expect(connected).toBe(2)
  })
  it("verifies an HTTPS upstream proxy with the configured CA", async () => {
    const proxy = await openProxy({ https: true, username: PROXY_USER, password: PROXY_PASS, respond: (_q, r) => r.writeHead(200).end("ok") })
    const trusted = await openRelay(login(proxy), [fixture("ca.pem").toString("utf8")])
    expect((await requestVia(relayPort(trusted.server), "http://secure.test/")).body.toString()).toBe("ok")
    const untrusted = await openRelay(login(proxy))
    await expect(requestVia(relayPort(untrusted.server), "http://secure.test/")).rejects.toThrow()
  })
})
