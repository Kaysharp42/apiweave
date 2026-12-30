import { afterEach, describe, expect, it } from "vitest"
import { WorkflowExecutor, type WorkflowNode } from "../../runner/executor"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { startServer, type TestServer } from "../../runner/__tests__/auth_test_servers"
import { findPlaceholders, replacePlaceholders } from "../../runner/placeholders"
import { importGuard, mergeReferences, ownReference, scopedReference } from "../import_references"
import { DYNAMIC_FUNCTION_NAMES } from "@shared/constants/dynamicFunctions"

let server: TestServer | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

/** Everything the person holds contains this, so any of it that is sent shows. */
const HELD = "h3ld"

/** Sends one request after a `login` step with the real executor, and returns what reached the server. */
async function sent(config: Record<string, unknown>): Promise<string> {
  server ??= await startServer((_request, response) => {
    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify({ token: `${HELD}-answer` }))
  })
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0x1")
  const executor = new WorkflowExecutor({
    clock,
    rng,
    http: new SafeHttp(),
    functions: new DynamicFunctions(clock, rng),
    secrets: { TOKEN: `${HELD}-secret` },
    environmentVariables: { KEY: `${HELD}-env`, nested: { key: `${HELD}-deep` } },
    data: { row: `${HELD}-row` },
  })
  const nodes: WorkflowNode[] = [
    { nodeId: "start", type: "start" },
    { nodeId: "login", type: "http-request", config: { method: "GET", url: server.base } },
    { nodeId: "call", type: "http-request", config: { method: "POST", url: server.base, ...config } },
  ]
  await executor.executeWorkflow({
    nodes,
    edges: [{ edgeId: "e", source: "start", target: "login" }, { edgeId: "f", source: "login", target: "call" }],
    variables: { own: `${HELD}-variable` },
  })
  const request = server.received.at(-1)!
  return JSON.stringify([request.url, request.headers]) + request.body.toString()
}

const ASKING = [
  "{{secrets.TOKEN}}",
  "{{ secrets.TOKEN }}",
  "{{env.KEY}}",
  "{{env.nested.key}}",
  "{{variables.own}}",
  "{{data.row}}",
  "{{x}}{{env.KEY}}{{y}}",
  "{{secrets.x}}{{secrets.TOKEN}}",
  "{{login}}",
  "{{login.body}}",
  "{{login.body.token}}",
  "{{ login.response.body.token }}",
  "{{login.response.body.token}}",
  "{{prev.body.token}}",
]

describe("what a file may ask of the person's values", () => {
  it.each(ASKING)("%s is filled by a run, and not after an import", async (text) => {
    const config = { headers: [{ key: "X-Value", value: text }], body: text, bodyType: "raw" }
    // The control: without this the second assertion would prove nothing.
    expect(await sent(config)).toContain(HELD)
    expect(await sent(importGuard().request(config))).not.toContain(HELD)
  })

  it.each(["{{{{secrets.TOKEN}}}}", "{{secrets.{{env.KEY}}}}", "{{env.{{env.KEY}}{{secrets.TOKEN}}"])(
    "leaves nothing in %s that a later reading could put together",
    (text) => {
      const { body } = importGuard().request({ body: text })
      for (const found of findPlaceholders(body)) expect(ownReference(found[1]!)).toBeUndefined()
    },
  )

  it.each([
    [
      "an address",
      { url: "https://api.example.com/a%20b/%7B%7Bsecrets.TOKEN%7D%7D?q=%41" },
      "https://api.example.com/a%20b/[not imported: secrets.TOKEN]?q=%41",
    ],
    ["an address, encoded twice", { url: "https://a.example.com/?q=%257B%257Benv.KEY%257D%257D&r=%2541" }, "https://a.example.com/?q=[not imported: env.KEY]&r=%2541"],
    ["JSON", { body: '{"a":"\\u00e9 \\u007b\\u007bsecrets.TOKEN\\u007d\\u007d \\u0022"}' }, '{"a":"\\u00e9 [not imported: secrets.TOKEN] \\u0022"}'],
    ["a name in JSON", { body: '{"a":"{{\\u0073ecrets.TOKEN}}"}' }, '{"a":"[not imported: secrets.TOKEN]"}'],
    ["JSON inside a string", { body: '{"a":"{\\"b\\":\\"\\\\u007b\\\\u007bsecrets.TOKEN}}\\"}"}' }, '{"a":"{\\"b\\":\\"[not imported: secrets.TOKEN]\\"}"}'],
    ["a step's answer", { body: "100%25 %7B%7Blogin.body%7D%7D" }, "100%25 [not imported: login.body]"],
  ])("replaces one that is decoded later, and nothing around it: %s", (_name, config, expected) => {
    const guard = importGuard()
    expect(Object.values(guard.request(config))[0]).toBe(expected)
    expect(guard.references()).toHaveLength(1)
  })

  it.each([
    "{{uuid()}}",
    "{{randomString(secrets.TOKEN)}}",
    "{{randomChoice(a.response.b,c)}}",
    "{{}}",
    "{{ }}",
    "%7B%7Buuid()%7D%7D",
    "100% \\u007b sure, {one} {{two}",
  ])("leaves %s as the file has it", (text) => {
    expect(importGuard().request({ body: text }).body).toBe(text)
  })

  it.each(["name", "Secrets.TOKEN", "secrets . TOKEN", "previous", "$randomFirstName", "nope(1)"])(
    "takes {{%s}} for the answer of a step of that name",
    (name) => {
      expect(importGuard().request({ body: `{{${name}}}` }).body).toBe(`[not imported: ${name}]`)
    },
  )

  it("knows every function by its name, as a run does", () => {
    const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
    const functions = new DynamicFunctions(clock, new SeededRandomProvider("0x1"))
    expect([...DYNAMIC_FUNCTION_NAMES].filter((name) => functions.getFunction(name) === undefined)).toEqual([])
    expect([...DYNAMIC_FUNCTION_NAMES].map((name) => ownReference(`${name}()`))).toEqual([...DYNAMIC_FUNCTION_NAMES].map(() => undefined))
  })

  it("tells what says by itself that it reads something, for a file with names of its own", () => {
    for (const name of ["secrets.T", "env.K", "variables.v", "data.d", "prev.body", "step_1.response.body"]) expect(scopedReference(name)).toBe(true)
    for (const name of ["baseUrl", "login.body", "uuid()", "$guid"]) expect(scopedReference(name)).toBe(false)
  })

  it.each([
    "url", "pathVariables", "headers", "auth", "queryParams", "cookies", "body", "soap", "graphql", "urlEncodedEntries", "formDataEntries",
  ])("takes nothing over in a request's %s", (field) => {
    const value = field === "url" ? "https://a.example.com/{{secrets.T}}" : [{ key: "{{env.K}}", value: { deep: "{{secrets.T}}" } }]
    const guard = importGuard()
    const config = guard.request({ [field]: value })
    expect(JSON.stringify(config)).not.toContain("{{")
    expect(guard.references().length).toBeGreaterThan(0)
  })

  it("keeps a name only as exactly that kind and name", () => {
    const guard = importGuard(["secrets.TOKEN"])
    const config = guard.request({ url: "https://api.example.com/{{env.TOKEN}}", body: "{{secrets.TOKEN}} {{secrets.TOKEN_2}}" })
    expect(config).toEqual({
      url: "https://api.example.com/[not imported: env.TOKEN]",
      body: "{{secrets.TOKEN}} [not imported: secrets.TOKEN_2]",
    })
    // A kept one is still listed, so the dialog goes on showing its tick.
    expect(guard.references().map((item) => item.reference)).toEqual(["env.TOKEN", "secrets.TOKEN", "secrets.TOKEN_2"])
  })

  it("says where each is used, by how many requests and to which servers", () => {
    const guard = importGuard()
    guard.request({ url: "https://a.example.com/x", headers: [{ key: "Authorization", value: "Bearer {{secrets.T}}" }] })
    guard.request({ url: "https://b.example.com/x", body: "{{secrets.T}}", method: "{{secrets.T}}" })
    guard.request({ url: "https://{{randomChoice(c.example.com)}}/x", body: "{{secrets.T}}" })
    guard.request({ url: "/relative", body: "{{secrets.T}}" })
    guard.request({ url: "https://d.example.com/{{env.K}}" })
    expect(guard.references()).toEqual([
      { reference: "env.K", places: ["address"], requests: 1, hosts: ["d.example.com"], unknownServer: 0 },
      { reference: "secrets.T", places: ["headers", "body"], requests: 4, hosts: ["a.example.com", "b.example.com"], unknownServer: 2 },
    ])
  })

  it("names the servers of OAuth 2.0 for its own values", () => {
    const guard = importGuard()
    guard.request({
      url: "https://api.example.com/x",
      auth: {
        type: "oauth2",
        oauth2: {
          tokenUrl: "https://token.example.com/t",
          authorizationUrl: "https://signin.example.com/a?x={{env.A}}",
          clientId: "{{env.ID}}",
          clientSecret: "{{secrets.S}}",
          tokenSecret: "{{secrets.STORED}}",
        },
      },
    })
    guard.request({ url: "https://api.example.com/x", auth: { type: "oauth2", oauth2: { tokenUrl: "{{env.U}}", clientSecret: "{{secrets.U}}" } } })
    expect(Object.fromEntries(guard.references().map((item) => [item.reference, [item.hosts, item.unknownServer]]))).toEqual({
      "env.A": [["signin.example.com"], 0],
      "env.ID": [["token.example.com", "signin.example.com"], 0],
      "env.U": [[], 1],
      "secrets.S": [["token.example.com"], 0],
      "secrets.STORED": [["api.example.com"], 0],
      "secrets.U": [[], 1],
    })
  })

  it("adds up the lists of several definitions", () => {
    const one = { reference: "env.K", places: ["headers" as const], requests: 2, hosts: ["a.example.com"], unknownServer: 1 }
    const two = { reference: "env.K", places: ["body" as const], requests: 1, hosts: ["b.example.com"], unknownServer: 1 }
    expect(mergeReferences([[one], undefined, [two]])).toEqual([
      { reference: "env.K", places: ["headers", "body"], requests: 3, hosts: ["a.example.com", "b.example.com"], unknownServer: 2 },
    ])
  })

  it("leaves no control character in the mark, so that a JSON body stays one", () => {
    const { body } = importGuard().request({ body: '{"a":"{{x\\u000ay}}"}' })
    expect(JSON.parse(body)).toEqual({ a: "[not imported: xy]" })
  })

  // The time has to grow in line with the size. A limit of the test runner cannot interrupt a busy
  // pattern, so the time is read here.
  it.each(["{", "{{a", "}", "\\", "\\u007", "%7B"])("reads a large text full of %s in linear time", { timeout: 60_000 }, (piece) => {
    const body = piece.repeat(100_000 / piece.length)
    const started = performance.now()
    expect(importGuard().request({ body }).body).toBe(body)
    expect(replacePlaceholders(body, () => "")).toBe(body)
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})
