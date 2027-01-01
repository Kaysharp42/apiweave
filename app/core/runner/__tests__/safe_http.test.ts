import fs from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { setTimeout as sleep } from "node:timers/promises"
import { Worker } from "node:worker_threads"
import { describe, expect, it, vi } from "vitest"
import { SafeHttp, SafeUrlError, MAX_REDIRECT_HOPS, describeNetworkError, isHttpsUpgrade } from "../safe_http"
import { Headers, MockAgent, Response, getGlobalDispatcher, setGlobalDispatcher, type RequestInit } from "undici"
import { startServer } from "./auth_test_servers"
import { iterateSseEvents } from "../streams/sse"
import { WebsocketAdapter } from "../streams/websocket"

const http = new SafeHttp()

describe("SafeHttp.isSafeUrl / validateUrl (pure)", () => {
  it("allows http and https", () => {
    expect(http.isSafeUrl("http://example.com")).toBe(true)
    expect(http.isSafeUrl("https://example.com/path?q=1")).toBe(true)
  })

  it.each([
    "file:///etc/passwd",
    "ftp://example.com",
    "data:text/plain,hello",
    "javascript:alert(1)",
    "://missing-scheme",
    "",
  ])("rejects unsupported/broken schemes: %s", (url) => {
    expect(http.isSafeUrl(url)).toBe(false)
  })

  // A desktop user agent sends what the user authored. Every address below is
  // an ordinary target here; none of them is the client's business to refuse.
  it.each([
    "http://127.0.0.1:9999/x",
    "http://[::1]:9999/x",
    "http://localhost:8080/api",
    "http://host.docker.internal:5000/api",
    "http://10.0.0.1",
    "http://172.16.0.1",
    "http://192.168.1.1",
    "http://[fc00::1]",
    "http://169.254.169.254/latest/meta-data",
    "http://8.8.8.8",
  ])("allows any host the user pointed at: %s", (url) => {
    expect(http.isSafeUrl(url)).toBe(true)
  })

  it("validateUrl throws SafeUrlError for a non-http(s) URL, returns void for allowed", () => {
    expect(() => http.validateUrl("file:///etc/passwd")).toThrow(SafeUrlError)
    expect(() => http.validateUrl("http://example.com")).not.toThrow()
  })
})

describe("the upgrade of a host to HTTPS", () => {
  it.each([
    ["http://example.test/a", "https://example.test/b", true],
    ["http://example.test:80/a", "https://EXAMPLE.test:443/a", true],
    ["http://example.test/a", "https://www.example.test/a", false],
    ["http://example.test:8080/a", "https://example.test/a", false],
    ["http://example.test/a", "https://example.test:8443/a", false],
    ["http://example.test:443/a", "https://example.test/a", false],
    ["https://example.test/a", "http://example.test/a", false],
    ["http://example.test/a", "http://example.test:443/a", false],
    ["https://example.test/a", "https://example.test:80/a", false],
  ])("from %s to %s: %s", (from, to, upgrade) => {
    expect(isHttpsUpgrade(from, to)).toBe(upgrade)
  })

  it("takes along what only the run knows to be a credential, not Authorization or Cookie", async () => {
    const sent: Array<{ url: string; headers: Record<string, string> }> = []
    const fetchImpl = async (url: unknown, init?: RequestInit) => {
      sent.push({ url: String(url), headers: Object.fromEntries(new Headers(init?.headers)) })
      const location = "https://example.test/a?api_key=k"
      return new Response(null, sent.length === 1 ? { status: 307, headers: { location } } : { status: 200 })
    }
    const withheld: string[] = []

    await new SafeHttp({ fetchImpl: fetchImpl as never }).safeFetch(
      "http://example.test/a",
      { headers: { "X-Api-Key": "k", Authorization: "Bearer t", Cookie: "s=1" } },
      { originBound: { isCredentialHeader: () => true, isCredentialParam: () => true, onWithheld: (name) => withheld.push(name) } },
    )

    expect(sent[1]).toEqual({ url: "https://example.test/a?api_key=k", headers: { "x-api-key": "k" } })
    expect(withheld).toEqual(["authorization", "cookie"])
  })
})

describe("SafeHttp.checkRedirectAllowed", () => {
  it("absolute next URL re-validated against the scheme rule", () => {
    expect(http.checkRedirectAllowed("http://example.com/a", "http://example.com/b")).toBe(true)
    expect(http.checkRedirectAllowed("http://example.com/a", "file:///etc/passwd")).toBe(false)
    expect(http.checkRedirectAllowed("http://example.com/a", "")).toBe(false)
  })

  it("relative redirect resolved against current URL inherits the current host", () => {
    expect(http.checkRedirectAllowed("http://example.com/a", "/b")).toBe(true)
    expect(http.checkRedirectAllowed("http://example.com/a", "//other.com/path")).toBe(true)
    expect(http.checkRedirectAllowed("http://example.com/a", "//10.0.0.1/path")).toBe(true)
  })
})

describe("SafeHttp.safeFetch (no real network)", () => {
  it("happy path: original URL/hostname reaches the fetch impl untouched", async () => {
    let capturedUrl: string | undefined
    const fetchImpl = async (url: string): Promise<Response> => {
      capturedUrl = url
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    const res = await client.safeFetch("https://example.com/")
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("ok")
    expect(capturedUrl).toBe("https://example.com/")
  })

  it("rejectUnauthorized=false installs a dispatcher of its own for the self-signed opt-out", async () => {
    const dispatchers: unknown[] = []
    const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
      dispatchers.push(init.dispatcher)
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    await client.safeFetch("https://self-signed.test/")
    await client.safeFetch("https://self-signed.test/", {}, { rejectUnauthorized: false })
    expect(dispatchers[1]).not.toBe(dispatchers[0])
  })

  it("redirect to a non-http(s) target is refused mid-chain", async () => {
    let calls = 0
    const fetchImpl = async (): Promise<Response> => {
      calls += 1
      if (calls === 1) {
        return new Response("", { status: 302, headers: { location: "file:///etc/passwd" } }) as unknown as Response
      }
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    await expect(client.safeFetch("https://example.com/")).rejects.toBeInstanceOf(SafeUrlError)
    expect(calls).toBe(1)
  })

  it("follows a redirect to a LAN host", async () => {
    const seen: string[] = []
    const fetchImpl = async (url: string): Promise<Response> => {
      seen.push(url)
      if (seen.length === 1) {
        return new Response("", { status: 302, headers: { location: "http://192.168.1.10/api" } }) as unknown as Response
      }
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    await expect(client.safeFetch("http://example.com/")).resolves.toMatchObject({ status: 200 })
    expect(seen).toEqual(["http://example.com/", "http://192.168.1.10/api"])
  })

  it("reuses one insecure-TLS dispatcher instead of creating one per request", async () => {
    const dispatchers: unknown[] = []
    const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
      dispatchers.push(init.dispatcher)
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    await client.safeFetch("https://self-signed.test/", {}, { rejectUnauthorized: false })
    await client.safeFetch("https://self-signed.test/", {}, { rejectUnauthorized: false })
    expect(dispatchers[0]).toBe(dispatchers[1])
  })

  it("too many redirects raises SafeUrlError", async () => {
    const fetchImpl = async (): Promise<Response> =>
      new Response("", { status: 302, headers: { location: "https://example.com/loop" } }) as unknown as Response
    const client = new SafeHttp({ fetchImpl: fetchImpl as never, maxRedirectHops: 2 })
    await expect(client.safeFetch("https://example.com/")).rejects.toThrow(/Too many redirects/)
  })

  it("honors the caller's abort signal instead of discarding it", async () => {
    const controller = new AbortController()
    controller.abort()
    let seenSignal: AbortSignal | undefined
    const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
      seenSignal = init.signal ?? undefined
      if (init.signal?.aborted) throw new DOMException("aborted", "AbortError")
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ fetchImpl: fetchImpl as never })
    await expect(client.safeFetch("https://example.com/", { signal: controller.signal })).rejects.toThrow(/abort/i)
    expect(seenSignal?.aborted).toBe(true)
  })

  it("timeout signal stays live after the response returns (covers body read)", async () => {
    let captured: AbortSignal | undefined
    const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
      captured = init.signal ?? undefined
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    const client = new SafeHttp({ timeoutMs: 50, fetchImpl: fetchImpl as never })
    await client.safeFetch("https://example.com/")
    // The old code cleared the timer on return, leaving no way to abort a slow
    // body. The composed timeout signal must still be un-aborted-but-armed here.
    expect(captured).toBeDefined()
    expect(captured!.aborted).toBe(false)
    await new Promise((r) => setTimeout(r, 80))
    expect(captured!.aborted).toBe(true)
  })

  it("exports MAX_REDIRECT_HOPS default 5", () => {
    expect(MAX_REDIRECT_HOPS).toBe(5)
  })
})

describe("SafeHttp.safeFetch redirect semantics", () => {
  type Hop = { url: string; method: string; headers: Headers; body: unknown }

  /** A fetch that answers the first request with `status` → `location`, then 200. */
  function redirectOnce(status: number, location: string) {
    const hops: Hop[] = []
    const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
      hops.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers as HeadersInit), body: init.body })
      if (hops.length === 1) return new Response("", { status, headers: { location } }) as unknown as Response
      return new Response("ok", { status: 200 }) as unknown as Response
    }
    return { hops, client: new SafeHttp({ fetchImpl: fetchImpl as never }) }
  }

  const credentialed = {
    method: "POST",
    headers: {
      Authorization: "Bearer t0ken",
      Cookie: "sid=abc",
      "Proxy-Authorization": "Basic eA==",
      "Content-Type": "application/json",
      "X-Trace": "1",
    },
    body: '{"a":1}',
  }

  it("strips Authorization, Cookie and Proxy-Authorization on a cross-origin redirect", async () => {
    const { hops, client } = redirectOnce(307, "https://other.example/next")
    await client.safeFetch("https://api.example/start", credentialed)
    const second = hops[1]!
    expect(second.url).toBe("https://other.example/next")
    expect(second.headers.get("authorization")).toBeNull()
    expect(second.headers.get("cookie")).toBeNull()
    expect(second.headers.get("proxy-authorization")).toBeNull()
    expect(second.headers.get("x-trace")).toBe("1")
  })

  it("keeps credentials on a same-origin redirect", async () => {
    const { hops, client } = redirectOnce(307, "/next")
    await client.safeFetch("https://api.example/start", credentialed)
    expect(hops[1]!.headers.get("authorization")).toBe("Bearer t0ken")
    expect(hops[1]!.headers.get("cookie")).toBe("sid=abc")
  })

  it("lets a held run go on to https, from a host it may reach unencrypted", async () => {
    const { hops, client } = redirectOnce(307, "https://api.example/next")
    await client.restrictedTo(["http://api.example"]).safeFetch("http://api.example/start")
    expect(hops.map((hop) => hop.url)).toEqual(["http://api.example/start", "https://api.example/next"])
  })

  it("holds a WebSocket to the encryption its host was listed with", () => {
    const listed = (destination: string) => new SafeHttp().restrictedTo([destination])
    expect(() => listed("wss://ws.example").validateWebSocketUrl("ws://ws.example")).toThrow("only over an encrypted connection")
    expect(() => listed("ws://ws.example").validateWebSocketUrl("ws://ws.example")).not.toThrow()
    expect(() => listed("ws://ws.example").validateWebSocketUrl("wss://ws.example")).not.toThrow()
  })

  it("sends nothing unencrypted to a host listed as encrypted, also after a redirect", async () => {
    const received: string[] = []
    const listen = async (handler: Parameters<typeof createServer>[1]) => {
      const server = createServer(handler!)
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      return { server, host: `127.0.0.1:${(server.address() as AddressInfo).port}` }
    }
    const target = await listen((request, response) => {
      received.push(request.url!)
      response.end()
    })
    const entry = await listen((_request, response) => response.writeHead(302, { location: `http://${target.host}/moved` }).end())
    const held = new SafeHttp().restrictedTo([`http://${entry.host}`, `https://${target.host}`])

    for (const url of [`http://${target.host}/direct`, `http://${entry.host}/start`]) {
      await expect(held.safeFetch(url)).rejects.toThrow(`allowed to reach ${target.host} only over an encrypted connection`)
    }
    expect(received).toEqual([])
    entry.server.close()
    target.server.close()
  })

  it("refuses an HTTPS to HTTP downgrade", async () => {
    const { hops, client } = redirectOnce(302, "http://api.example/plain")
    await expect(client.safeFetch("https://api.example/start", credentialed)).rejects.toThrow(
      "Refused redirect from HTTPS to HTTP: http://api.example/plain",
    )
    expect(hops).toHaveLength(1)
  })

  it.each([303, 301, 302])("%i turns a POST into a GET without a body or body headers", async (status) => {
    const { hops, client } = redirectOnce(status, "/next")
    await client.safeFetch("https://api.example/start", credentialed)
    const second = hops[1]!
    expect(second.method).toBe("GET")
    expect(second.body).toBeUndefined()
    expect(second.headers.get("content-type")).toBeNull()
    expect(second.headers.get("authorization")).toBe("Bearer t0ken")
  })

  it("303 turns a PUT into a GET; 301 keeps a PUT", async () => {
    const see = redirectOnce(303, "/next")
    await see.client.safeFetch("https://api.example/start", { ...credentialed, method: "PUT" })
    expect(see.hops[1]!.method).toBe("GET")
    const moved = redirectOnce(301, "/next")
    await moved.client.safeFetch("https://api.example/start", { ...credentialed, method: "PUT" })
    expect(moved.hops[1]!.method).toBe("PUT")
    expect(moved.hops[1]!.body).toBe('{"a":1}')
  })

  it.each([307, 308])("%i resends the method and body", async (status) => {
    const { hops, client } = redirectOnce(status, "/next")
    await client.safeFetch("https://api.example/start", credentialed)
    expect(hops[1]!.method).toBe("POST")
    expect(hops[1]!.body).toBe('{"a":1}')
    expect(hops[1]!.headers.get("content-type")).toBe("application/json")
  })
})

describe("SafeHttp.readBodyCapped", () => {
  it("keeps the first maxBytes of an oversized body and flags it, even with a Content-Length", async () => {
    const response = new Response("x".repeat(20), { headers: { "content-length": "20" } }) as unknown as Response
    const { bytes, truncated } = await http.readBodyCapped(response, 8)
    expect(truncated).toBe(true)
    expect(bytes.toString()).toBe("x".repeat(8))
  })

  it("returns the whole body untouched under the cap", async () => {
    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff])
    const { bytes, truncated } = await http.readBodyCapped(new Response(payload) as unknown as Response, 1024)
    expect(truncated).toBe(false)
    expect(bytes.equals(payload)).toBe(true)
  })
})

describe("describeNetworkError", () => {
  const withCause = (cause: Error) => new TypeError("fetch failed", { cause })
  const coded = (message: string, code: string) => Object.assign(new Error(message), { code })

  it.each([
    ["ENOTFOUND", "getaddrinfo ENOTFOUND nope.invalid", "Network error: could not resolve host nope.invalid (ENOTFOUND)"],
    ["EAI_AGAIN", "getaddrinfo EAI_AGAIN nope.invalid", "Network error: could not resolve host nope.invalid (EAI_AGAIN)"],
    ["ECONNRESET", "read ECONNRESET", "Network error: connection to nope.invalid was closed unexpectedly (ECONNRESET)"],
    ["CERT_HAS_EXPIRED", "certificate has expired", "Network error: TLS handshake with nope.invalid failed: certificate has expired (CERT_HAS_EXPIRED)"],
    ["DEPTH_ZERO_SELF_SIGNED_CERT", "self-signed certificate", "Network error: TLS handshake with nope.invalid failed: self-signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "Hostname/IP does not match certificate's altnames", "Network error: TLS handshake with nope.invalid failed: Hostname/IP does not match certificate's altnames (ERR_TLS_CERT_ALTNAME_INVALID)"],
  ])("walks the cause chain to %s", (code, message, expected) => {
    expect(describeNetworkError(withCause(coded(message, code)), "https://nope.invalid/x")).toBe(expected)
  })

  it("returns null for an error with no system code", () => {
    expect(describeNetworkError(new Error("boom"), "https://nope.invalid/x")).toBeNull()
  })
})

describe("a failure after a redirect", () => {
  it("names the server that failed, not the one that redirected", async () => {
    const gone = await startServer(() => {})
    await gone.close()
    const cuts = await startServer((_request, response) => {
      response.writeHead(200, { "content-length": "100" })
      response.write("part", () => response.destroy())
    })
    const first = await startServer((request, response) => response.writeHead(302, { location: `${request.url === "/gone" ? gone.base : cuts.base}/login` }).end())
    const whole = (response: Response) => http.readBodyCapped(response, 1000)
    const events = async (response: Response) => {
      for await (const event of iterateSseEvents(response)) void event
    }
    const failure = async (url: string, read: (response: Response) => Promise<unknown> = whole): Promise<string | null> => {
      const error = await http.safeFetch(url).then(read).then(
        () => undefined,
        (thrown: unknown) => thrown,
      )
      return describeNetworkError(error, url)
    }
    try {
      expect(await failure(`${first.base}/gone`)).toBe(`Network error: after a redirect, connection refused by ${new URL(gone.base).host} (ECONNREFUSED)`)
      const closed = `Network error: after a redirect, connection to ${new URL(cuts.base).host} was closed unexpectedly (UND_ERR_SOCKET)`
      expect(await failure(`${first.base}/cut`)).toBe(closed)
      expect(await failure(`${first.base}/cut`, events)).toBe(closed)
    } finally {
      await first.close()
      await cuts.close()
    }
  })
})

// A server with an event loop of its own: it closes a kept connection while this one is busy.
const CLOSES_AFTER_ANSWERING = `
const net = require("node:net")
const { createHash } = require("node:crypto")
const { parentPort } = require("node:worker_threads")
net.createServer((socket) => {
  socket.on("error", () => {})
  socket.on("data", (data) => {
    if (!String(data).includes(" HTTP/1.1")) return
    parentPort.postMessage("request")
    const key = /sec-websocket-key: (\\S+)/i.exec(String(data))
    if (key) {
      const accept = createHash("sha1").update(key[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")
      socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n")
      return
    }
    socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok")
    setTimeout(() => socket.end(), 100)
  })
}).listen(0, "127.0.0.1", function () { parentPort.postMessage(this.address().port) })
`

// The clock that the wait reads, moved on rather than holding the tests for that long. It never goes back.
let ahead = 0
const now = performance.now.bind(performance)
vi.spyOn(performance, "now").mockImplementation(() => now() + ahead)

/** Runs `use` with a server whose connection the client still holds when the server has closed it. */
async function afterABusyStretch(use: (client: SafeHttp, url: string, requests: () => number) => Promise<void>): Promise<void> {
  const server = new Worker(CLOSES_AFTER_ANSWERING, { eval: true })
  let requests = 0
  const port = await new Promise<number>((resolve) => {
    server.on("message", (message: number | string) => (typeof message === "number" ? resolve(message) : (requests += 1)))
  })
  const client = new SafeHttp()
  const url = `http://127.0.0.1:${port}/`
  try {
    await (await client.safeFetch(url, { method: "POST", body: "x" })).text()
    await sleep(20)
    // Busy in an I/O callback: what follows runs before the loop reads its sockets again.
    await new Promise<void>((resolve) => {
      fs.stat(".", () => {
        for (const until = Date.now() + 300; Date.now() < until; );
        ahead += 1100
        resolve()
      })
    })
    await use(client, url, () => requests)
  } finally {
    await client.destroy()
    await server.terminate()
  }
}

describe("SafeHttp's connections", () => {
  it("does not send on a kept connection that the server closed while the program was busy, and sends once", async () => {
    await afterABusyStretch(async (client, url, requests) => {
      const second = await client.safeFetch(url, { method: "POST", body: "x" })
      expect(await second.text()).toBe("ok")
      await expect.poll(requests).toBe(2)
    })
  })

  it("does not open a WebSocket on one either", async () => {
    await afterABusyStretch(async (client, url) => {
      const socket = new WebsocketAdapter({
        url: url.replace("http", "ws"), headers: {}, signal: new AbortController().signal, timeoutMs: 3000,
        dispatcher: client.dispatcherFor(url, true), subprotocols: [], messages: [],
      })
      await expect(socket.open()).resolves.toBeUndefined()
      await socket.close()
    })
  })

  it("wait only when the loop is not known to have read its sockets for a second", async () => {
    let turned = false
    const sawTurn: boolean[] = []
    const client = new SafeHttp({
      fetchImpl: (async () => {
        sawTurn.push(turned)
        return new Response("ok")
      }) as never,
    })
    const send = async (): Promise<void> => {
      await sleep(5)
      turned = false
      setImmediate(() => (turned = true))
      await client.safeFetch("http://localhost/")
    }
    await send()
    await send()
    // The look that the second send started has to be over, or it would see the new time.
    await sleep(5)
    ahead += 1100
    await send()
    expect(sawTurn.slice(1)).toEqual([false, true])
  })

  it("are its own, never the ones that the process shares", async () => {
    const server = createServer((_request, response) => response.end("ok"))
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    const shared = getGlobalDispatcher()
    const refusing = new MockAgent()
    refusing.disableNetConnect()
    setGlobalDispatcher(refusing)
    const client = new SafeHttp()
    try {
      await expect(client.safeFetch(url).then((response) => response.text())).resolves.toBe("ok")
      // Also with the wrapper that records what was sent.
      await expect(client.safeFetch(url, {}, { onSend: () => undefined }).then((response) => response.text())).resolves.toBe("ok")
    } finally {
      setGlobalDispatcher(shared)
      await client.close()
      server.closeAllConnections()
      server.close()
    }
  })
})
