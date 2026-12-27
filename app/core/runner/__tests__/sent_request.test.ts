import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import type { SentRequest } from "@shared/types/SentRequest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { RunResultSchema } from "@shared/zod-schemas"
import { initDatabase, type InitializedDatabase } from "../../db"
import { decompressText } from "../../db/blobs"
import { EnvironmentRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { buildNodeEvidencePage } from "../../services/run_evidence"
import { DynamicFunctions } from "../dynamic_functions"
import { storedAddress } from "../sent_request"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { buildHtmlReport, buildJUnitReport } from "../reporters"
import { SafeHttp } from "../safe_http"
import { RunScheduler } from "../scheduler"
import { AWS_SECRET, DIGEST_PASSWORD, digestServer, startServer, type Handler, type Received, type TestServer } from "./auth_test_servers"

let db: InitializedDatabase
let scheduler: RunScheduler | undefined
let server: TestServer | undefined

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
})

afterEach(async () => {
  await scheduler?.shutdown(500)
  await server?.close()
  server = undefined
  db.close()
})

/** Run `nodes` one after another and read back what history keeps. */
async function runSteps(nodes: readonly WorkflowNode[], secrets: Record<string, string> = {}, load = false) {
  const runs = new RunRepository(db.kvStore, () => DEFAULT_STORAGE_SETTINGS)
  const workflows = new WorkflowRepository(db.kvStore)
  const workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
  const all: WorkflowNode[] = [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, ...nodes]
  const workflow = workflows.create({
    workspaceId,
    name: "sent",
    nodes: all,
    edges: all.slice(1).map((node, index) => ({
      edgeId: `e${index}`,
      source: all[index]!.nodeId,
      target: node.nodeId,
      ...(all[index]!.type === "sse" ? { sourceHandle: "complete" } : {}),
    })),
  })
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  scheduler = new RunScheduler({
    runs, workflows, environments: new EnvironmentRepository(db.kvStore), http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng,
    allowFiles: async () => true,
    resolveSecret: async (name) => ({ plaintext: secrets[name] ?? null, scopeType: "workspace" }),
  })
  const runId = scheduler.enqueue({ workspaceId, workflowId: workflow.workflowId, ...(load ? { iteration: { groupId: "load", index: 1, count: 1, load: true as const } } : {}) })
  await scheduler.whenFinished(runId)
  const run = runs.getById(runId)!
  const sent = (nodeId: string): SentRequest & { method: string; url: string } =>
    run.results.find((result) => result.nodeId === nodeId)!.request as unknown as SentRequest & { method: string; url: string }
  const reports = buildJUnitReport({ kind: "run", run, workflow }) + buildHtmlReport({ kind: "run", run, workflow })
  /** What an agent is shown of that request. */
  const evidence = (nodeId: string) => buildNodeEvidencePage(run, { nodeIds: [nodeId], sections: ["request"] }, () => false).items[0]!.request
  return { run, sent, reports, evidence }
}

/** Everything the run wrote, large bodies unpacked. The workflow itself is not part of a run. */
function runTables(): string {
  const rows = ["runs", "run_node_results", "run_node_statuses", "run_node_blobs"].flatMap((table) => db.kvStore.query(`SELECT * FROM ${table}`))
  const blobs = db.kvStore.query<{ body: Buffer }>("SELECT body FROM run_blobs").map((row) => decompressText(row.body))
  return JSON.stringify(rows) + blobs.join("\n")
}

function step(nodeId: string, config: Record<string, unknown>): WorkflowNode {
  return { nodeId, type: "http-request", position: { x: 0, y: 0 }, config: { method: "GET", continueOnFail: true, ...config } as never }
}

const ok: Handler = (_request, response) => {
  response.writeHead(200, { "Content-Type": "application/json" }).end("{}")
}

async function serve(handler: Handler = ok): Promise<TestServer> {
  server = await startServer(handler)
  return server
}

/** Header names are kept in the case the step wrote them; HTTP does not care. */
const lower = (headers: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))

const rows = (pairs: Record<string, string>) => Object.entries(pairs).map(([key, value]) => ({ key, value }))

describe("the request run history keeps", () => {
  it("has the headers and body the server received", async () => {
    const api = await serve()
    const { sent } = await runSteps([
      step("post", {
        method: "POST",
        url: `${api.base}/items`,
        headers: rows({ "X-Trace": "{{workflowId}}-7" }),
        queryParams: rows({ page: "2" }),
        bodyType: "json",
        body: '{"name":"widget","count":3}',
        scripts: { preRequest: 'aw.request.headers["X-Extra"] = "set by script"' },
      }),
    ])

    const [received] = api.received
    const headers = Object.fromEntries(Object.entries(received!.headers).filter(([name]) => name !== "host" && name !== "connection"))
    const kept = sent("post")
    expect({ ...kept, headers: lower(kept.headers) }).toEqual({
      method: "POST",
      url: `${api.base}/items?page=2`,
      headers,
      body: received!.body.toString(),
      bodySizeBytes: received!.body.length,
    })
    // The client's own defaults are part of what was sent.
    expect(kept.headers["user-agent"]).toBeDefined()
  })

  it("never keeps a credential, whatever kind it is and whether or not it is a secret", async () => {
    const digest = digestServer("SHA-256")
    const api = await serve((request, response) => {
      if (request.url === "/token") response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ access_token: "MARKoauthtoken", expires_in: 60 }))
      else if (request.url === "/digest") digest(request, response)
      else ok(request, response)
    })
    const auth = (nodeId: string, config: Record<string, unknown>) => step(nodeId, { url: `${api.base}/${nodeId}`, auth: config })
    // Typed into the step, so nothing but the place they are in says what they are.
    const typed = {
      Authorization: "MARKrowauthorization", "Proxy-Authorization": "MARKrowproxy", "X-Auth-Token": "MARKrowtoken", "Client-Secret": "MARKrowsecret",
      "X-Password": "MARKrowpassword", "X-Api-Key": "MARKrowapikey", Api_Key: "MARKrowapikey2", "X-Session-Id": "MARKrowsession", "X-Signature": "MARKrowsignature",
    }
    const { run, sent, reports } = await runSteps(
      [
        step("rows", { url: `${api.base}/rows`, headers: rows(typed), cookies: rows({ sid: "MARKrowcookie" }) }),
        auth("bearer", { type: "bearer", bearer: { token: "MARKbearer" } }),
        auth("basic", { type: "basic", basic: { username: "ada", password: "MARKbasic" } }),
        auth("header-key", { type: "apiKey", apiKey: { key: "X-Client", value: "MARKheaderkey", addTo: "header" } }),
        auth("query-key", { type: "apiKey", apiKey: { key: "key", value: "MARKquerykey", addTo: "query" } }),
        auth("jwt", { type: "jwt", jwt: { algorithm: "HS256", secret: "{{secrets.JWT}}", payload: "{}", headerName: "X-Assertion", prefix: "" } }),
        auth("oauth", { type: "oauth2", oauth2: { grantType: "client_credentials", tokenUrl: `${api.base}/token`, clientId: "cli", clientSecret: "{{secrets.CLIENT}}" } }),
        auth("aws", { type: "awsSigV4", awsSigV4: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "{{secrets.AWS}}", sessionToken: "{{secrets.SESSION}}", region: "eu-west-1", service: "s3" } }),
        auth("digest", { type: "digest", digest: { username: "Mufasa", password: "{{secrets.DIGEST}}" } }),
      ],
      { JWT: "MARKjwtsigningkey", CLIENT: "MARKclientsecret", AWS: AWS_SECRET, SESSION: "MARKsessiontoken", DIGEST: DIGEST_PASSWORD },
    )

    // Each credential did go out.
    const received = (url: string): Received => api.received.findLast((request) => request.url.startsWith(url))!
    for (const [name, value] of Object.entries(typed)) expect(received("/rows").headers[name.toLowerCase()]).toBe(value)
    expect(received("/rows").headers["cookie"]).toBe("sid=MARKrowcookie")
    expect(received("/query-key").url).toBe("/query-key?key=MARKquerykey")
    expect(received("/digest").headers["authorization"]).toMatch(/^Digest /)
    const jwt = String(received("/jwt").headers["x-assertion"])
    const sentValues = [
      ...["/bearer", "/basic", "/oauth", "/aws", "/digest"].map((url) => String(received(url).headers["authorization"]).replace(/^\w+[ -]/, "")),
      String(received("/header-key").headers["x-client"]), jwt, "MARKsessiontoken",
    ]
    expect(received("/aws").headers["x-amz-security-token"]).toBe("MARKsessiontoken")

    const hidden = "<SECRET>"
    expect(lower(sent("rows").headers)).toMatchObject({ cookie: hidden, ...Object.fromEntries(Object.keys(typed).map((name) => [name.toLowerCase(), hidden])) })
    for (const nodeId of ["bearer", "basic", "oauth", "aws", "digest"]) expect(lower(sent(nodeId).headers)["authorization"], nodeId).toBe(hidden)
    expect(lower(sent("header-key").headers)["x-client"]).toBe(hidden)
    expect(lower(sent("jwt").headers)["x-assertion"]).toBe(hidden)
    expect(lower(sent("aws").headers)["x-amz-security-token"]).toBe(hidden)
    expect(sent("query-key").url).toBe(`${api.base}/query-key?key=${hidden}`)

    const everywhere = runTables() + JSON.stringify(run) + reports
    expect(everywhere).not.toContain("MARK")
    for (const value of sentValues) expect(everywhere).not.toContain(value)
  })

  it("masks a secret in a body however the body encodes it", async () => {
    const api = await serve()
    const secret = 'p@ss w/rd"MARK'
    const body = (nodeId: string, config: Record<string, unknown>) => step(nodeId, { method: "POST", url: `${api.base}/${nodeId}`, ...config })
    const { run, sent } = await runSteps(
      [
        body("json", { bodyType: "json", body: '{"note":"{{secrets.PASS}}"}' }),
        body("urlencoded", { bodyType: "x-www-form-urlencoded", urlEncodedEntries: rows({ note: "{{secrets.PASS}}" }) }),
        body("form", { bodyType: "form-data", formDataEntries: rows({ note: "{{secrets.PASS}}" }) }),
        body("base64", { bodyType: "raw", body: "-", scripts: { preRequest: 'aw.request.body = aw.crypto.base64Encode("user:" + aw.secrets.get("PASS"))' } }),
      ],
      { PASS: secret },
    )

    expect(api.received.map((request) => request.body.toString())[0]).toBe(JSON.stringify({ note: secret }))
    expect(sent("json").body).toBe('{"note":"<SECRET>"}')
    expect(sent("urlencoded").body).toBe("note=<SECRET>")
    expect(sent("form").body).toEqual([{ name: "note", value: "<SECRET>" }])
    expect(sent("base64").body).toContain("<SECRET>")
    const everywhere = runTables() + JSON.stringify(run)
    for (const form of [secret, "MARK", Buffer.from(secret).toString("base64").slice(0, 16)]) expect(everywhere).not.toContain(form)
  })

  it("shows what a request that got no answer had sent", async () => {
    const api = await serve(() => undefined)
    const closed = await startServer(ok)
    await closed.close()
    const send = (nodeId: string, url: string) => step(nodeId, { method: "POST", url, bodyType: "raw", body: `from ${nodeId}`, timeout: 0.5, auth: { type: "bearer", bearer: { token: "MARKbearer" } } })
    const { run, sent } = await runSteps([send("refused", `${closed.base}/a`), send("timeout", `${api.base}/b`)])
    api.received.length = 0

    expect(run.results.map((result) => result.status)).toEqual(["failed", "failed"])
    for (const nodeId of ["refused", "timeout"]) {
      const kept = sent(nodeId)
      expect({ ...kept, headers: lower(kept.headers) }, nodeId).toMatchObject({ method: "POST", body: `from ${nodeId}`, headers: { authorization: "<SECRET>", "content-length": String(`from ${nodeId}`.length) } })
    }
  })

  it("cuts a long body like a response, leaving no part of a secret at the cut", async () => {
    const api = await serve()
    const limit = 1024 * 1024
    const secret = "MARKsecretacrossthecut"
    const text = `${"é".repeat((limit - 10) / 2)}{{secrets.EDGE}}tail`
    const { sent, evidence } = await runSteps(
      [
        step("text", { method: "POST", url: `${api.base}/text`, bodyType: "raw", body: text }),
        step("form", { method: "POST", url: `${api.base}/form`, bodyType: "form-data", formDataEntries: rows({ big: text }) }),
        // A field that fills the limit exactly leaves no room for the next one.
        step("full", { method: "POST", url: `${api.base}/full`, bodyType: "form-data", formDataEntries: rows({ big: "a".repeat(limit - 3), after: "x" }) }),
      ],
      { EDGE: secret },
    )

    const whole = api.received[0]!.body.length
    expect(whole).toBeGreaterThan(limit)
    expect(sent("text")).toMatchObject({ truncated: true, bodySizeBytes: whole })
    const kept = sent("text").body as string
    expect(evidence("text")).toMatchObject({ storedTruncated: true })
    expect(kept.endsWith("é")).toBe(true)
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(limit)
    expect(sent("form")).toMatchObject({ truncated: true, body: [{ name: "big" }] })
    expect(sent("full")).toMatchObject({ truncated: true, body: [{ name: "big" }] })
    expect(runTables()).not.toContain("MARK")
    // A long body is stored apart, compressed, like a long response.
    expect(db.kvStore.query("SELECT field FROM run_node_blobs WHERE field = 'request.body'")).toHaveLength(3)
  })

  it("keeps a file's name and size, never its contents", async () => {
    const api = await serve()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-sent-"))
    const file = path.join(dir, "invoice.pdf")
    fs.writeFileSync(file, "MARKfilecontents".padEnd(4321, "."))
    const form = { method: "POST", bodyType: "form-data", headers: rows({ "X-Pin": "{{secrets.PIN}}" }), formDataEntries: [{ key: "note", value: "hello" }, { key: "upload", type: "file", value: file }] }
    const { sent } = await runSteps(
      [
        step("form", { ...form, url: `${api.base}/form` }),
        // A signed request sends the form as bytes; its fields are still shown.
        step("signed", { ...form, url: `${api.base}/signed`, auth: { type: "awsSigV4", awsSigV4: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "{{secrets.AWS}}", region: "eu-west-1", service: "s3" } } }),
        step("binary", { method: "POST", url: `${api.base}/binary`, bodyType: "binary", fileUploads: [{ type: "path", value: file, mimeType: "application/pdf" }] }),
      ],
      // A secret that reads as the file's size: the size is no secret and stays a number.
      { AWS: AWS_SECRET, PIN: "4321" },
    )
    fs.rmSync(dir, { recursive: true, force: true })

    expect(api.received[0]!.body.toString()).toContain("MARKfilecontents")
    for (const [index, nodeId] of ["form", "signed"].entries()) {
      const kept = sent(nodeId)
      expect({ ...kept, headers: lower(kept.headers) }, nodeId).toMatchObject({
        body: [{ name: "note", value: "hello" }, { name: "upload", fileName: "invoice.pdf", sizeBytes: 4321 }],
        bodySizeBytes: api.received[index]!.body.length,
        headers: { "content-type": api.received[index]!.headers["content-type"] },
      })
    }
    expect(sent("binary")).toMatchObject({ binary: true, bodySizeBytes: 4321 })
    expect(lower(sent("binary").headers)["content-type"]).toBe("application/pdf")
    expect(sent("binary").body).toBeUndefined()
    expect(runTables()).not.toContain("MARK")
  })

  it("is the last request after a redirect, and hides what a redirect address signs", async () => {
    const elsewhere = await startServer(ok)
    const api = await serve((request, response) => {
      response.writeHead(request.url === "/see-other" ? 303 : 307, { Location: `${elsewhere.base}/done?X-Amz-Signature=MARKsignature&page=1&sig=MARKsig#access_token=MARKfragment` }).end()
    })
    const send = (nodeId: string) => step(nodeId, { method: "POST", url: `${api.base}/${nodeId}`, bodyType: "raw", body: "payload", headers: rows({ Authorization: "MARKtyped" }) })
    const { run, sent } = await runSteps([send("see-other"), send("temporary")])
    await elsewhere.close()

    const after = `${elsewhere.base}/done?X-Amz-Signature=<SECRET>&page=1&sig=<SECRET>`
    expect(sent("see-other")).toMatchObject({ method: "POST", url: `${api.base}/see-other`, redirectedTo: { method: "GET", url: after } })
    expect(sent("see-other").body).toBeUndefined()
    expect(sent("temporary")).toMatchObject({ redirectedTo: { method: "POST", url: after }, body: "payload" })
    // Credentials did not cross to the other origin, so none are listed.
    expect(lower(sent("temporary").headers)["authorization"]).toBeUndefined()
    expect(JSON.stringify(run.results.map((result) => result.request))).not.toContain("MARK")
  })

  it("hides a typed credential in a body by its name, however the body is built", async () => {
    const api = await serve()
    const body = (nodeId: string, config: Record<string, unknown>) => step(nodeId, { method: "post", url: `${api.base}/${nodeId}`, ...config })
    const { sent, evidence } = await runSteps([
      body("json", { bodyType: "json", body: '{"user":"ada","password":"MARKjson"}' }),
      body("urlencoded", { bodyType: "x-www-form-urlencoded", urlEncodedEntries: rows({ user: "ada", password: "MARK&=form" }) }),
      body("form", { bodyType: "form-data", formDataEntries: rows({ passwd: "MARKfield", token: "{{env.UNSET}}", profile: '{"apiKey":"MARKnested"}' }) }),
      body("xml", { bodyType: "raw", body: "<login><user>ada</user><passphrase>MARKxml</passphrase></login>" }),
    ])

    expect(api.received.every((request) => request.body.toString().includes("MARK"))).toBe(true)
    expect(sent("json").body).toBe('{"user":"ada","password":"<SECRET>"}')
    expect(sent("urlencoded").body).toBe("user=ada&password=<SECRET>")
    expect(sent("form").body).toEqual([{ name: "passwd", value: "<SECRET>" }, { name: "token", value: "{{env.UNSET}}" }, { name: "profile", value: '{"apiKey":"<SECRET>"}' }])
    expect(sent("xml").body).toBe("<login><user>ada</user><passphrase><SECRET></passphrase></login>")
    expect(evidence("json")!.preview).toContain("<SECRET>")
    expect(JSON.stringify(["json", "urlencoded", "form", "xml"].map(evidence))).not.toContain("MARK")
    // A method written in small letters is the same request, not a redirect.
    expect(sent("json")).not.toHaveProperty("redirectedTo")
    expect(runTables()).not.toContain("MARK")
  })

  it("shows a count of tokens in a header, the address, a form and what an agent reads", async () => {
    const api = await serve()
    const post = (nodeId: string, config: Record<string, unknown>) => step(nodeId, { method: "POST", url: `${api.base}/${nodeId}`, ...config })
    const { sent, evidence } = await runSteps([
      post("json", { url: `${api.base}/json?max_tokens=50&page_tokens=MARKpage`, headers: rows({ "x-ratelimit-remaining-tokens": "999", "x-id-tokens": "MARKheader" }), bodyType: "json", body: '{"max_tokens":50,"otp":123456}' }),
      post("form", { bodyType: "form-data", formDataEntries: rows({ max_tokens: "50", api_tokens: "MARKfield" }) }),
    ])

    expect(sent("json").url).toBe(`${api.base}/json?max_tokens=50&page_tokens=<SECRET>`)
    expect(sent("json").headers).toMatchObject({ "x-ratelimit-remaining-tokens": "999", "x-id-tokens": "<SECRET>" })
    expect(sent("json").body).toBe('{"max_tokens":50,"otp":"<SECRET>"}')
    expect(sent("form").body).toEqual([{ name: "max_tokens", value: "50" }, { name: "api_tokens", value: "<SECRET>" }])
    expect(evidence("json")!.preview).toContain('"max_tokens":50')
    expect(evidence("form")!.preview).toContain("50")
  })

  it("hides what authentication adds to the address of a stream, a socket and a redirect", async () => {
    const api = await serve((request, response) => {
      if (request.url.startsWith("/events")) response.writeHead(200, { "content-type": "text/event-stream" }).write("data: one\n\n")
      else if (request.url.startsWith("/moved")) response.writeHead(307, { Location: "/there?k=MARKquery" }).end()
      else if (request.url.startsWith("/there")) ok(request, response)
      else response.writeHead(401).end()
    })
    const auth = { type: "apiKey", apiKey: { key: "k", value: "MARKquery", addTo: "query" } }
    const { sent } = await runSteps([
      { nodeId: "sse", type: "sse", position: { x: 0, y: 0 }, config: { url: `${api.base}/events?ticket=MARKticket`, auth, maxEvents: 1, timeout: 2 } },
      step("moved", { url: `${api.base}/moved`, auth }),
      { nodeId: "socket", type: "websocket", position: { x: 0, y: 0 }, config: { url: `${api.base.replace("http", "ws")}/socket`, auth, timeout: 2 } },
    ])

    expect(sent("sse").url).toBe(`${api.base}/events?ticket=<SECRET>&k=<SECRET>`)
    expect(sent("socket").url).toBe(`${api.base.replace("http", "ws")}/socket?k=<SECRET>`)
    expect(sent("moved")).toMatchObject({ url: `${api.base}/moved?k=<SECRET>`, redirectedTo: { url: `${api.base}/there?k=<SECRET>` } })
    expect(JSON.stringify([sent("sse"), sent("socket"), sent("moved")])).not.toContain("MARK")
  })

  it.each([
    ["names that sign somebody in", "/cb?code=a&Ticket=b&SAMLResponse=c&key=d&sig=e&state=f", "/cb?code=<SECRET>&Ticket=<SECRET>&SAMLResponse=<SECRET>&key=<SECRET>&sig=<SECRET>&state=f"],
    ["an encoded name", "/?pass%77ord=a&client%5Fsecret=b&page=2", "/?pass%77ord=<SECRET>&client%5Fsecret=<SECRET>&page=2"],
    ["userinfo", "https://ada:hunter2@api.test/x", "https://api.test/x"],
    ["nothing to hide", "/?token=&password={{env.P}}&code=%7B%7Bc%7D%7D&keys=1", "/?token=&password={{env.P}}&code=%7B%7Bc%7D%7D&keys=1"],
  ])("keeps an address with %s", (_case, url, kept) => {
    expect(storedAddress(url, [])).toBe(kept)
  })

  it("says that a request no connection was made for was not sent", async () => {
    const api = await serve((request, response) => {
      if (request.url === "/answered") ok(request, response)
    })
    const closed = await startServer(ok)
    await closed.close()
    const send = (nodeId: string, url: string, config: Record<string, unknown> = {}) => step(nodeId, { method: "POST", url, bodyType: "raw", body: "payload", timeout: 0.5, ...config })
    const { sent, evidence } = await runSteps([
      send("answered", `${api.base}/answered`),
      send("timeout", `${api.base}/timeout`),
      send("refused", `${closed.base}/refused`),
      send("unknown-host", "http://nowhere.invalid/"),
      send("userinfo", api.base.replace("//", "//ada:pw@")),
      send("blocked-port", "http://127.0.0.1:25/"),
    ])

    for (const nodeId of ["answered", "timeout"]) expect(sent(nodeId), nodeId).not.toHaveProperty("notSent")
    for (const nodeId of ["refused", "unknown-host"]) expect(sent(nodeId), nodeId).toMatchObject({ notSent: true, body: "payload" })
    expect(evidence("refused")).toMatchObject({ notSent: true })
    expect(evidence("answered")).not.toHaveProperty("notSent")
    // `fetch` refuses these before it has a request to send: nothing is claimed about one.
    for (const nodeId of ["userinfo", "blocked-port"]) {
      expect(sent(nodeId), nodeId).not.toHaveProperty("headers")
      expect(sent(nodeId), nodeId).not.toHaveProperty("body")
    }
  })

  it("keeps the request whose redirect was refused, without the credentials it named", async () => {
    const api = await serve((_request, response) => {
      response.writeHead(307, { Location: "http://ada:MARKpassword@elsewhere.invalid/" }).end()
    })
    const { run, sent } = await runSteps([step("moved", { method: "POST", url: `${api.base}/moved`, bodyType: "raw", body: "payload" })])

    expect(run.results[0]!.status).toBe("failed")
    expect(sent("moved")).toMatchObject({ body: "payload" })
    expect(sent("moved")).not.toHaveProperty("redirectedTo")
    expect(JSON.stringify(sent("moved"))).not.toContain("MARK")
  })

  it("keeps the refused request when no new OAuth token can be had for a second try", async () => {
    let tokens = 0
    const api = await serve((request, response) => {
      if (request.url !== "/token") response.writeHead(401).end()
      else if (tokens++ === 0) response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ access_token: "MARKtoken", expires_in: 600 }))
      else response.writeHead(400).end()
    })
    const auth = { type: "oauth2", oauth2: { grantType: "client_credentials", tokenUrl: `${api.base}/token`, clientId: "cli", clientSecret: "{{secrets.CLIENT}}" } }
    const { sent } = await runSteps([step("api", { method: "POST", url: `${api.base}/api`, bodyType: "raw", body: "payload", auth })], { CLIENT: "cli-secret" })

    expect(api.received.map((request) => request.url)).toEqual(["/token", "/api", "/token"])
    expect(sent("api")).toMatchObject({ body: "payload" })
    expect(lower(sent("api").headers)["authorization"]).toBe("<SECRET>")
  })

  it("keeps no single request of a load run", async () => {
    const api = await serve()
    const { sent } = await runSteps([step("post", { method: "POST", url: `${api.base}/?code=MARK`, bodyType: "raw", body: "payload", expectedStatus: 500 })], {}, true)
    expect(sent("post")).toEqual({ method: "POST", url: `${api.base}/?code=<SECRET>` })
  })

  it("has nothing a later step of the workflow can read", async () => {
    const api = await serve()
    const { run } = await runSteps([
      step("first", { url: `${api.base}/first`, extractors: { got: "sent.headers", auth: "authQuery" } }),
    ])
    expect(JSON.stringify(run.results[0])).not.toMatch(/"(?:got|auth)":/)
  })

  it("still reads a run recorded before the request was kept", () => {
    const old = { nodeId: "a", status: "passed", duration: 1, request: { method: "GET", url: "https://api.test/" }, response: { statusCode: 200 } }
    expect(RunResultSchema.parse(old).request).toEqual({ method: "GET", url: "https://api.test/" })
  })
})
