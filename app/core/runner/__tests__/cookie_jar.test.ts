import { describe, expect, it } from "vitest"
import { CookieJar } from "tough-cookie"
import { Headers as UndiciHeaders, type RequestInit } from "undici"
import type { RunResult } from "@shared/types/RunResult"
import type { SentCookie } from "@shared/types/SentCookie"
import { SafeHttp } from "../safe_http"
import { WorkflowExecutor, type WorkflowGraph } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"

type Sent = { url: string; cookie: string | null }

/** A SafeHttp whose fetch answers from `route` and records the Cookie header of every hop. */
function fakeHttp(route: (url: string) => Response) {
  const sent: Sent[] = []
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    sent.push({ url, cookie: new UndiciHeaders(init.headers).get("cookie") })
    return route(url)
  }
  return { http: new SafeHttp({ fetchImpl: fetchImpl as never }), sent }
}

const ok = (): Response => new Response("{}", { status: 200 })
const setting = (...cookies: string[]): Response => {
  const headers = new Headers()
  for (const cookie of cookies) headers.append("set-cookie", cookie)
  return new Response("{}", { status: 200, headers })
}

describe("SafeHttp cookie jar", () => {
  it("sends a cookie a redirect set to the next hop", async () => {
    const { http, sent } = fakeHttp((url) =>
      url.endsWith("/login")
        ? new Response("", { status: 302, headers: { location: "/home", "set-cookie": "sid=abc; Path=/" } })
        : ok(),
    )
    await http.safeFetch("https://app.example.com/login", {}, { cookieJar: new CookieJar() })
    expect(sent).toEqual([
      { url: "https://app.example.com/login", cookie: null },
      { url: "https://app.example.com/home", cookie: "sid=abc" },
    ])
  })

  it("on a cross-origin redirect drops the request's own Cookie but sends the jar's cookies for the new host", async () => {
    const jar = new CookieJar()
    jar.setCookieSync("theirs=1", "https://other.example.org/")
    jar.setCookieSync("mine=1", "https://app.example.com/")
    const { http, sent } = fakeHttp((url) =>
      url.startsWith("https://app.") ? new Response("", { status: 302, headers: { location: "https://other.example.org/x" } }) : ok(),
    )
    await http.safeFetch("https://app.example.com/", { headers: { Cookie: "manual=1" } }, { cookieJar: jar })
    expect(sent).toEqual([
      { url: "https://app.example.com/", cookie: "mine=1; manual=1" },
      { url: "https://other.example.org/x", cookie: "theirs=1" },
    ])
  })

  it("matches domain, path, Secure and expiry", async () => {
    const jar = new CookieJar()
    const base = "https://example.com/api/login"
    jar.setCookieSync("hostOnly=1; Path=/", base)
    jar.setCookieSync("wide=1; Domain=example.com; Path=/", base)
    jar.setCookieSync("apiOnly=1; Path=/api", base)
    jar.setCookieSync("secure=1; Secure; Path=/", base)
    jar.setCookieSync("gone=1; Path=/; Max-Age=0", base)
    jar.setCookieSync("expired=1; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT", base)
    jar.setCookieSync("elsewhere=1; Domain=evil.test", base, { ignoreError: true })
    const { http, sent } = fakeHttp(ok)

    await http.safeFetch("https://example.com/api/users", {}, { cookieJar: jar })
    await http.safeFetch("https://sub.example.com/other", {}, { cookieJar: jar })
    await http.safeFetch("http://example.com/", {}, { cookieJar: jar })

    expect(sent.map((s) => s.cookie?.split("; ").sort())).toEqual([
      ["apiOnly=1", "hostOnly=1", "secure=1", "wide=1"],
      ["wide=1"],
      ["hostOnly=1", "wide=1"],
    ])
  })

  it("forgets a cookie the server deletes", async () => {
    const jar = new CookieJar()
    jar.setCookieSync("sid=abc; Path=/", "https://example.com/")
    const { http, sent } = fakeHttp((url) => (url.endsWith("/logout") ? setting("sid=; Path=/; Max-Age=0") : ok()))
    await http.safeFetch("https://example.com/logout", {}, { cookieJar: jar })
    await http.safeFetch("https://example.com/me", {}, { cookieJar: jar })
    expect(sent.map((s) => s.cookie)).toEqual(["sid=abc", null])
  })

  it("lets the request's own cookie override the jar's cookie of the same name", async () => {
    const jar = new CookieJar()
    jar.setCookieSync("sid=fromJar; Path=/", "https://example.com/")
    jar.setCookieSync("theme=dark; Path=/", "https://example.com/")
    const { http, sent } = fakeHttp(ok)
    await http.safeFetch("https://example.com/", { headers: { Cookie: "sid=manual" } }, { cookieJar: jar })
    expect(sent[0]!.cookie).toBe("theme=dark; sid=manual")
  })
})

describe("SafeHttp onCookiesSent", () => {
  /** The cookies each hop reported through `onCookiesSent`. */
  async function reported(http: SafeHttp, url: string, init: RequestInit, jar?: CookieJar): Promise<SentCookie[][]> {
    const hops: SentCookie[][] = []
    await http.safeFetch(url, init, { ...(jar ? { cookieJar: jar } : {}), onCookiesSent: (cookies) => hops.push([...cookies]) })
    return hops
  }

  it("names the jar's cookies the request carries, and the request's own, with where each came from", async () => {
    const jar = new CookieJar()
    jar.setCookieSync("sid=fromJar; Path=/", "https://example.com/")
    jar.setCookieSync("theme=dark; Path=/", "https://example.com/")
    const { http, sent } = fakeHttp(ok)
    const hops = await reported(http, "https://example.com/", { headers: { Cookie: "sid=manual; lang=fr" } }, jar)
    // The request's `sid` replaced the jar's: it is listed once, as the request's.
    expect(hops).toEqual([
      [
        { name: "theme", source: "jar" },
        { name: "sid", source: "node" },
        { name: "lang", source: "node" },
      ],
    ])
    expect(sent[0]!.cookie).toBe("theme=dark; sid=manual; lang=fr")
  })

  it("lists only the request's own cookies when there is no jar, and nothing when it sends none", async () => {
    const { http } = fakeHttp(ok)
    expect(await reported(http, "https://example.com/", { headers: { Cookie: "a=1" } })).toEqual([[{ name: "a", source: "node" }]])
    expect(await reported(http, "https://example.com/", {})).toEqual([[]])
  })

  it("leaves out jar cookies whose domain, path, Secure flag or expiry do not match the URL", async () => {
    const jar = new CookieJar()
    const base = "https://example.com/api/login"
    jar.setCookieSync("hostOnly=1; Path=/", base)
    jar.setCookieSync("apiOnly=1; Path=/api", base)
    jar.setCookieSync("secure=1; Secure; Path=/", base)
    jar.setCookieSync("expired=1; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT", base)
    jar.setCookieSync("theirs=1", "https://other.example.org/")
    const { http } = fakeHttp(ok)
    const names = async (url: string): Promise<string[]> => (await reported(http, url, {}, jar))[0]!.map((cookie) => cookie.name).sort()

    expect(await names("https://example.com/api/users")).toEqual(["apiOnly", "hostOnly", "secure"])
    expect(await names("https://example.com/other")).toEqual(["hostOnly", "secure"])
    expect(await names("http://example.com/other")).toEqual(["hostOnly"])
    expect(await names("https://sub.example.com/")).toEqual([])
  })

  it("reports every hop of a redirect chain, including a cookie the redirect set", async () => {
    const { http } = fakeHttp((url) =>
      url.endsWith("/login") ? new Response("", { status: 302, headers: { location: "/home", "set-cookie": "sid=abc; Path=/" } }) : ok(),
    )
    expect(await reported(http, "https://app.example.com/login", {}, new CookieJar())).toEqual([[], [{ name: "sid", source: "jar" }]])
  })
})

describe("WorkflowExecutor cookie jar", () => {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")

  function chain(...nodes: { nodeId: string; config?: Record<string, unknown>; type?: string }[]): WorkflowGraph {
    const all = [{ nodeId: "start", type: "start" }, ...nodes.map((n) => ({ type: "http-request", ...n })), { nodeId: "end", type: "end" }]
    return {
      nodes: all,
      edges: all.slice(1).map((node, index) => ({ edgeId: `e${index}`, source: all[index]!.nodeId, target: node.nodeId })),
    }
  }

  function executorFor(route: (url: string) => Response, extra: Partial<ConstructorParameters<typeof WorkflowExecutor>[0]> = {}) {
    const { http, sent } = fakeHttp(route)
    const executor = new WorkflowExecutor({ clock, rng, http, functions: new DynamicFunctions(clock, rng), ...extra })
    return { executor, sent }
  }

  const loginRoute = (url: string): Response => (url.endsWith("/login") ? setting("sid=s3cr3t; Path=/; HttpOnly") : ok())

  it("carries a session cookie from one node to the next, merged with the node's own cookie rows", async () => {
    const { executor, sent } = executorFor(loginRoute)
    await executor.executeWorkflow(
      chain(
        { nodeId: "login", config: { method: "POST", url: "https://api.example.com/login" } },
        { nodeId: "me", config: { url: "https://api.example.com/me", cookies: [{ key: "lang", value: "fr", active: true }] } },
      ),
    )
    expect(sent.map((s) => s.cookie)).toEqual([null, "sid=s3cr3t; lang=fr"])
  })

  it("useCookieJar: false sends only the node's own cookies and stores nothing", async () => {
    const { executor, sent } = executorFor(loginRoute)
    await executor.executeWorkflow(
      chain(
        { nodeId: "login", config: { url: "https://api.example.com/login" } },
        { nodeId: "anon", config: { url: "https://api.example.com/me", useCookieJar: false } },
        { nodeId: "login2", config: { url: "https://api.example.com/login", useCookieJar: false } },
      ),
    )
    expect(sent.map((s) => s.cookie)).toEqual([null, null, null])
  })

  it("shares the jar with a Call Workflow child, so a login sub-workflow signs the caller in", async () => {
    const { executor, sent } = executorFor(loginRoute, {
      resolveWorkflow: () => chain({ nodeId: "login", config: { url: "https://api.example.com/login" } }),
    })
    await executor.executeWorkflow(
      chain(
        { nodeId: "call", type: "workflow", config: { targetWorkflowId: "wf_login" } },
        { nodeId: "me", config: { url: "https://api.example.com/me" } },
      ),
    )
    expect(sent.map((s) => s.cookie)).toEqual([null, "sid=s3cr3t"])
  })

  it("starts each executor (each run) with an empty jar", async () => {
    const { http, sent } = fakeHttp(loginRoute)
    const deps = { clock, rng, http, functions: new DynamicFunctions(clock, rng) }
    await new WorkflowExecutor(deps).executeWorkflow(chain({ nodeId: "login", config: { url: "https://api.example.com/login" } }))
    await new WorkflowExecutor(deps).executeWorkflow(chain({ nodeId: "me", config: { url: "https://api.example.com/me" } }))
    expect(sent.map((s) => s.cookie)).toEqual([null, null])
  })

  describe("records the cookie names a request sent, never their values", () => {
    const sentCookiesOf = async (
      route: (url: string) => Response,
      ...nodes: Parameters<typeof chain>
    ): Promise<{ readonly byNode: Record<string, RunResult["sentCookies"]>; readonly all: string }> => {
      const { executor } = executorFor(route)
      const output = await executor.executeWorkflow(chain(...nodes))
      return {
        byNode: Object.fromEntries(output.results.map((result) => [result.nodeId, result.sentCookies])),
        // Only the recorded field: a response's own Set-Cookie header is stored as received.
        all: JSON.stringify(output.results.map((result) => result.sentCookies)),
      }
    }
    const login = { nodeId: "login", config: { method: "POST", url: "https://api.example.com/login" } }

    it("jar only: a cookie an earlier node's response set", async () => {
      const { byNode, all } = await sentCookiesOf(loginRoute, login, { nodeId: "me", config: { url: "https://api.example.com/me" } })
      expect(byNode["login"]).toEqual([])
      expect(byNode["me"]).toEqual([{ name: "sid", source: "jar" }])
      expect(all).not.toContain("s3cr3t")
    })

    it("node only: the Cookies rows, and a Cookie header row, with the jar off", async () => {
      const { byNode, all } = await sentCookiesOf(
        loginRoute,
        login,
        {
          nodeId: "mine",
          config: {
            url: "https://api.example.com/me",
            useCookieJar: false,
            cookies: [{ key: "lang", value: "private-lang", active: true }, { key: "off", value: "x", active: false }],
            headers: [{ key: "Cookie", value: "legacy=private-legacy", active: true }],
          },
        },
      )
      // The jar holds `sid`, but the node turned it off: only its own cookies went out.
      expect(byNode["mine"]).toEqual([{ name: "legacy", source: "node" }, { name: "lang", source: "node" }])
      expect(all).not.toContain("private-lang")
      expect(all).not.toContain("private-legacy")
    })

    it("node overriding jar: a cookie of the same name is listed once, as the node's", async () => {
      const { executor, sent } = executorFor(loginRoute)
      const output = await executor.executeWorkflow(
        chain(login, { nodeId: "me", config: { url: "https://api.example.com/me", cookies: [{ key: "sid", value: "manual", active: true }, { key: "lang", value: "fr", active: true }] } }),
      )
      expect(sent[1]!.cookie).toBe("sid=manual; lang=fr")
      expect(output.results.find((result) => result.nodeId === "me")?.sentCookies).toEqual([
        { name: "sid", source: "node" },
        { name: "lang", source: "node" },
      ])
    })

    it("lists jar and node cookies together, in the order they were sent", async () => {
      const { byNode } = await sentCookiesOf(
        (url) => (url.endsWith("/login") ? setting("sid=s3cr3t; Path=/", "csrf=t0k3n; Path=/") : ok()),
        login,
        { nodeId: "me", config: { url: "https://api.example.com/me", cookies: [{ key: "lang", value: "fr", active: true }] } },
      )
      expect(byNode["me"]).toEqual([
        { name: "sid", source: "jar" },
        { name: "csrf", source: "jar" },
        { name: "lang", source: "node" },
      ])
    })

    it("leaves out a jar cookie whose path or domain does not match the request", async () => {
      const { byNode } = await sentCookiesOf(
        (url) => (url.endsWith("/login") ? setting("apiOnly=1; Path=/api", "hostOnly=1; Path=/") : ok()),
        { nodeId: "login", config: { url: "https://api.example.com/api/login" } },
        { nodeId: "inPath", config: { url: "https://api.example.com/api/me" } },
        { nodeId: "otherPath", config: { url: "https://api.example.com/other" } },
        { nodeId: "otherHost", config: { url: "https://www.example.com/api/me" } },
      )
      expect(byNode["inPath"]?.map((cookie) => cookie.name).sort()).toEqual(["apiOnly", "hostOnly"])
      expect(byNode["otherPath"]).toEqual([{ name: "hostOnly", source: "jar" }])
      expect(byNode["otherHost"]).toEqual([])
    })

    it("jar off: a node's result names no jar cookie, and nothing it stored is sent later either", async () => {
      const { byNode } = await sentCookiesOf(
        loginRoute,
        { nodeId: "login", config: { url: "https://api.example.com/login", useCookieJar: false } },
        { nodeId: "me", config: { url: "https://api.example.com/me" } },
      )
      expect(byNode["login"]).toEqual([])
      expect(byNode["me"]).toEqual([])
    })

    it("a request that failed to send still names what it carried", async () => {
      const { executor } = executorFor(() => {
        throw new TypeError("fetch failed")
      })
      const output = await executor.executeWorkflow(
        chain({ nodeId: "down", config: { url: "https://api.example.com/me", cookies: [{ key: "lang", value: "fr", active: true }] } }),
      )
      expect(output.results.find((result) => result.nodeId === "down")?.sentCookies).toEqual([{ name: "lang", source: "node" }])
    })

    it("a request that never left (no URL) records nothing", async () => {
      const { byNode } = await sentCookiesOf(loginRoute, { nodeId: "blank", config: {} })
      expect(byNode["blank"]).toBeUndefined()
    })

    it("a retrying node reports the last attempt's cookies: one a failed attempt's response set is sent next", async () => {
      let calls = 0
      const { executor } = executorFor(() => {
        calls += 1
        return calls === 1 ? new Response("{}", { status: 503, headers: { "set-cookie": "retry=1; Path=/" } }) : ok()
      })
      const output = await executor.executeWorkflow(
        chain({ nodeId: "poll", config: { url: "https://api.example.com/me", retry: { maxAttempts: 2, intervalMs: 1 } } }),
      )
      expect(output.results.find((result) => result.nodeId === "poll")?.sentCookies).toEqual([{ name: "retry", source: "jar" }])
    })
  })
})
