import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { runCli } from "../../cli/cli"
import { WorkflowExecutor, type WorkflowExecutorDeps, type WorkflowNode } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { Response } from "undici"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { startServer, type Handler, type TestServer } from "./auth_test_servers"

const SECRET = "s3cr3t-redirect-value"

/** The origin the node names, and another one. */
let home: TestServer
let away: TestServer

const redirect: (response: Parameters<Handler>[1], location: string) => void = (response, location) => {
  response.writeHead(307, { location }).end()
}
const json = (response: Parameters<Handler>[1], body: unknown, status = 200): void => {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
}
const events = (response: Parameters<Handler>[1]): void => {
  response.writeHead(200, { "content-type": "text/event-stream" }).end("data: one\n\n")
}

beforeAll(async () => {
  away = await startServer((request, response) => {
    if (request.url === "/back") return redirect(response, `${home.base}/landed`)
    if (request.url === "/events") return events(response)
    if (request.url === "/bad") return redirect(response, "ftp://elsewhere.test/")
    // Accepts the request and hangs up without an answer.
    if (request.url === "/hang-up") return void response.socket!.destroy()
    json(response, {}, request.url === "/deny" ? 401 : 200)
  })
  // Where each route of the home origin redirects to, given the query it was asked with.
  const locations: Record<string, (query: string) => string> = {
    "/away": () => `${away.base}/landed`,
    "/away-events": () => `${away.base}/events`,
    "/away-deny": () => `${away.base}/deny`,
    "/away-bad": () => `${away.base}/bad`,
    "/away-hang-up": () => `${away.base}/hang-up`,
    "/other-host": () => `${home.base.replace("127.0.0.1", "localhost")}/landed`,
    "/chain": () => `${away.base}/back`,
    "/relative": () => "/landed",
    "/absolute": () => `${home.base}/landed`,
    // A server that keeps the query as it redirects, and adds to it.
    "/keep-query": (query) => `${away.base}/landed?${query}&page=2%202`,
    "/keep-query-here": (query) => `/landed?${query}`,
    // A server's own parameters: nothing of the query it was asked with, but stored secrets and names of its own.
    "/own-query": () => `${away.base}/landed?client_id=${SECRET}&X-Amz-Credential=${SECRET}&api_key=a+b`,
  }
  home = await startServer((request, response) => {
    const [route = "", query = ""] = request.url.split("?")
    const location = locations[route]
    if (location !== undefined) return redirect(response, location(query))
    json(response, route === "/token" ? { access_token: "issued-token-123", expires_in: 3600 } : {})
  })
})

afterAll(async () => {
  await home.close()
  await away.close()
})

beforeEach(() => {
  home.received.length = 0
  away.received.length = 0
})

async function run(node: { type?: WorkflowNode["type"]; config: Record<string, unknown> }, deps: Partial<WorkflowExecutorDeps> = {}) {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const executor = new WorkflowExecutor({
    clock, rng, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng),
    secrets: { KEY: SECRET }, environmentVariables: { HOME_URL: home.base }, ...deps,
  })
  const output = await executor.executeWorkflow({
    nodes: [{ nodeId: "start", type: "start" }, { nodeId: "call", type: node.type ?? "http-request", config: node.config }, { nodeId: "end", type: "end" }],
    edges: [
      { edgeId: "e1", source: "start", target: "call" },
      { edgeId: "e2", source: "call", target: "end", ...(node.type === "sse" ? { sourceHandle: "complete" } : {}) },
    ],
  })
  return output.results.find((entry) => entry.nodeId === "call")!
}

const to = (route: string, config: Record<string, unknown>) => ({ config: { url: `${home.base}${route}`, ...config } })
const warning = (names: string, origin = away.base): string =>
  `Not sent to ${origin} after a redirect to another origin: ${names}. Send the request to that address directly.`
const landed = (server: TestServer) => server.received.find((request) => request.url.startsWith("/landed"))!

const apiKey = (value: string, addTo = "header") => ({ type: "apiKey", apiKey: { key: addTo === "header" ? "X-Api-Key" : "api_key", value, addTo } })
const header = (value: string) => ({ headers: [{ key: "X-Token", value }] })

/** Each way a request can come to carry a credential: the node's config, the header it lands in, and what of it must not arrive. */
const CREDENTIALS: ReadonlyArray<readonly [string, Record<string, unknown>, string, string]> = [
  ["an API key header", { auth: apiKey("plain-api-key") }, "x-api-key", "plain-api-key"],
  ["an API key header from a secret", { auth: apiKey("{{secrets.KEY}}") }, "x-api-key", SECRET],
  ["a bearer token", { auth: { type: "bearer", bearer: { token: "plain-token" } } }, "authorization", "plain-token"],
  ["a basic login", { auth: { type: "basic", basic: { username: "ada", password: "plain-pass" } } }, "authorization", Buffer.from("ada:plain-pass").toString("base64")],
  [
    "an OAuth 2.0 token",
    { auth: { type: "oauth2", oauth2: { grantType: "client_credentials", tokenUrl: "{{env.HOME_URL}}/token", clientId: "id", clientSecret: "{{secrets.KEY}}" } } },
    "authorization",
    "issued-token-123",
  ],
  ["a JWT in a header of its own", { auth: { type: "jwt", jwt: { algorithm: "HS256", secret: "{{secrets.KEY}}", headerName: "X-Jwt", prefix: "" } } }, "x-jwt", "eyJ"],
  ["a cookie set by hand", { cookies: [{ key: "sid", value: "plain-session" }] }, "cookie", "plain-session"],
  ["a typed header that holds a secret", header("{{secrets.KEY}}"), "x-token", SECRET],
  ["a typed header with a secret inside", header("id={{secrets.KEY}};v=2"), "x-token", SECRET],
  ["a header a script signed with a secret", { scripts: { preRequest: 'aw.request.headers["X-Signed"] = aw.secrets.get("KEY")' } }, "x-signed", SECRET],
]

describe("a redirect to another origin", () => {
  it.each(CREDENTIALS)("does not take %s along, and says so", async (_kind, config, name, value) => {
    const result = await run(to("/away", config))

    expect(home.received.at(-1)!.headers[name]).toContain(value)
    expect(landed(away).headers[name]).toBeUndefined()
    expect(JSON.stringify(away.received)).not.toContain(value)
    expect(result.redirectWarning).toBe(warning(name))
  })

  it.each(CREDENTIALS)("is not what a redirect on the same origin is: %s stays", async (_kind, config, name, value) => {
    for (const route of ["/relative", "/absolute"]) {
      home.received.length = 0
      const result = await run(to(route, config))

      expect(landed(home).headers[name]).toContain(value)
      expect(result.redirectWarning).toBeUndefined()
    }
  })

  it("keeps a plain header typed by hand", async () => {
    const result = await run(to("/away", header("plain-value")))

    expect(landed(away).headers["x-token"]).toBe("plain-value")
    expect(result.redirectWarning).toBeUndefined()
  })

  it("is one to another host name alone, on the same port", async () => {
    const result = await run(to("/other-host", { auth: apiKey("plain-api-key") }))

    expect(home.received.map((request) => request.headers["x-api-key"])).toEqual(["plain-api-key", undefined])
    expect(result.redirectWarning).toBe(warning("x-api-key", home.base.replace("127.0.0.1", "localhost")))
  })

  it("does not hand them back on the way home", async () => {
    await run(to("/chain", { auth: apiKey("plain-api-key"), ...header("{{secrets.KEY}}") }))

    expect(home.received).toHaveLength(2)
    expect(home.received[1]!.url).toBe("/landed")
    expect(home.received[1]!.headers["x-api-key"]).toBeUndefined()
    expect(home.received[1]!.headers["x-token"]).toBeUndefined()
  })

  const query = { auth: apiKey("plain-api-key", "query"), queryParams: [{ key: "q", value: "a b" }, { key: "t", value: "{{secrets.KEY}}" }] }

  it("takes the API key and a secret out of a query the server copied, and leaves the rest as written", async () => {
    const result = await run(to("/keep-query", query))

    expect(landed(away).url).toBe("/landed?q=a+b&page=2%202")
    expect(result.redirectWarning).toBe(warning("t, api_key"))
  })

  it("leaves a copied query alone on the same origin", async () => {
    await run(to("/keep-query-here", query))

    expect(landed(home).url).toBe(`/landed?q=a+b&t=${SECRET}&api_key=plain-api-key`)
  })

  it("leaves the parameters a server wrote itself, stored secrets and all", async () => {
    // The secret is stored and not in the query sent; the API key's name comes back with another of its values.
    const result = await run(to("/own-query", { auth: query.auth, queryParams: [{ key: "q", value: "a b" }] }))

    expect(landed(away).url).toBe(`/landed?client_id=${SECRET}&X-Amz-Credential=${SECRET}&api_key=a+b`)
    expect(result.redirectWarning).toBeUndefined()
  })

  it("does not take a short secret for a credential where it is an ordinary word", async () => {
    const headers = [
      { key: "Accept", value: "application/json" }, { key: "Accept-Language", value: "json" },
      { key: "User-Agent", value: "json-client" }, { key: "Content-Type", value: "application/json" },
      { key: "X-Token", value: "json" },
    ]
    const result = await run(to("/away", { method: "POST", body: "{}", headers }), { secrets: { KEY: "json" } })

    expect(landed(away).headers).toMatchObject({
      accept: "application/json", "accept-language": "json", "user-agent": "json-client", "content-type": "application/json",
    })
    expect(result.redirectWarning).toBe(warning("x-token"))
  })

  it("still keeps back such a header when the Auth tab set it", async () => {
    const result = await run(to("/away", { auth: { type: "apiKey", apiKey: { key: "Accept-Key", value: "plain-api-key", addTo: "header" } } }))

    expect(landed(away).headers["accept-key"]).toBeUndefined()
    expect(result.redirectWarning).toBe(warning("accept-key"))
  })

  it("names each origin with what did not reach it", async () => {
    // The upgrade leaves Authorization behind, the redirect after it the secret too.
    const next: Record<string, string> = { "http://example.test/a": "https://example.test/a", "https://example.test/a": "https://other.test/a" }
    const fetchImpl = async (url: unknown) => {
      const location = next[String(url)]
      return new Response(null, location === undefined ? { status: 200 } : { status: 307, headers: { location } })
    }

    const result = await run(
      { config: { url: "http://example.test/a", auth: { type: "bearer", bearer: { token: "plain-token" } }, ...header("{{secrets.KEY}}") } },
      { http: new SafeHttp({ fetchImpl: fetchImpl as never }) },
    )

    expect(result.redirectWarning).toBe(
      "Not sent to https://example.test after a redirect to another origin: authorization; to https://other.test: x-token. Send the request to that address directly.",
    )
  })

  it("is named by a workflow that calls the failing one", async () => {
    const call = { nodeId: "call", type: "http-request" as const, config: { url: `${home.base}/away-deny`, auth: apiKey("plain-api-key") } }
    const result = await run(
      { type: "workflow", config: { targetWorkflowId: "wf_called" } },
      {
        resolveWorkflow: () => ({
          name: "Called",
          nodes: [{ nodeId: "start", type: "start" }, call, { nodeId: "end", type: "end" }],
          edges: [{ edgeId: "e1", source: "start", target: "call" }, { edgeId: "e2", source: "call", target: "end" }],
        }),
      },
    )

    expect(result.error).toBe(`Sub-workflow Called failed at "call": Status 401. ${warning("x-api-key")}`)
  })

  it.each([
    ["GraphQL", { bodyType: "graphql", graphql: { query: "{ a }" } }],
    ["JSON-RPC", { bodyType: "jsonrpc", jsonrpc: { method: "ping" } }],
    ["SOAP", { bodyType: "soap", soap: { envelope: "<Envelope/>" } }],
  ])("is treated the same for %s", async (_protocol, body) => {
    const result = await run(to("/away", { method: "POST", ...body, auth: apiKey("plain-api-key") }))

    expect(landed(away).headers["x-api-key"]).toBeUndefined()
    expect(result.redirectWarning).toBe(warning("x-api-key"))
  })

  it.each([
    ["ends without an answer", "/away-hang-up"],
    ["is refused further on", "/away-bad"],
  ])("says it on a request that then %s", async (_case, route) => {
    const result = await run(to(route, { auth: apiKey("plain-api-key") }))

    expect(result.status).toBe("failed")
    expect(result.redirectWarning).toBe(warning("x-api-key"))
  })

  it.each([
    ["a stream", "/away-events", "passed", 200],
    ["a refused handshake", "/away-deny", "failed", 401],
  ])("is treated the same for SSE: %s", async (_case, route, status, statusCode) => {
    const result = await run({ type: "sse", config: { url: `${home.base}${route}`, timeout: 5, auth: apiKey("plain-api-key"), ...header("{{secrets.KEY}}") } })

    expect(away.received[0]!.headers["x-api-key"]).toBeUndefined()
    expect(away.received[0]!.headers["x-token"]).toBeUndefined()
    expect(result.status).toBe(status)
    expect(result.response).toMatchObject({ statusCode })
    expect(result.redirectWarning).toBe(warning("x-api-key, x-token"))
  })

  it.each([
    ["AWS Signature V4", { type: "awsSigV4", awsSigV4: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "{{secrets.KEY}}", sessionToken: "{{secrets.KEY}}", region: "eu-west-1", service: "s3" } }],
    ["Digest", { type: "digest", digest: { username: "ada", password: "{{secrets.KEY}}" } }],
  ])("is not followed at all with %s", async (_kind, auth) => {
    await run(to("/away", { auth }))

    expect(home.received).toHaveLength(1)
    expect(away.received).toHaveLength(0)
  })

  it.each([
    ["an OAuth 2.0 token request", { config: { auth: { type: "oauth2", oauth2: { grantType: "client_credentials", tokenUrl: "{{env.HOME_URL}}/away", clientId: "id", clientSecret: "{{secrets.KEY}}" } } } }],
    ["a WebSocket handshake", { type: "websocket" as const, config: { auth: apiKey("plain-api-key"), timeout: 5 } }],
  ])("is not followed at all for %s", async (_kind, node) => {
    const scheme = node.type === "websocket" ? home.base.replace("http", "ws") : home.base
    const result = await run({ ...node, config: { ...node.config, url: `${scheme}/away` } })

    expect(away.received).toHaveLength(0)
    expect(result.status).toBe("failed")
  })
})

describe("apiweave run", () => {
  it.each([
    ["a failed step", "/away-deny", 1],
    ["a passed step", "/away", 0],
  ])("says under %s what was not sent on", async (_case, route, code) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-redirect-"))
    const workflow = {
      workflowId: "wf_r", name: "Redirect", description: "",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type: "http-request", position: { x: 0, y: 0 }, config: { method: "GET", url: `${home.base}${route}`, auth: apiKey("{{secrets.KEY}}") } },
        { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "call" }, { edgeId: "e2", source: "call", target: "end" }],
      variables: {}, tags: [], selectedEnvironmentId: null,
    }
    fs.writeFileSync(path.join(dir, "w.json"), JSON.stringify({ workflow }))
    let stdout = ""
    const exit = await runCli(["run", "w.json", "--secret", `KEY=${SECRET}`], {
      env: {}, cwd: dir, stdout: { write: (text: string) => (stdout += text) }, stderr: { write: () => undefined },
    })
    fs.rmSync(dir, { recursive: true, force: true })

    expect(exit).toBe(code)
    expect(stdout).toContain(warning("x-api-key"))
  })
})
