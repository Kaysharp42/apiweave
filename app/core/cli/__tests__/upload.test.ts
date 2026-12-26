import { execFileSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import net, { type AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { gunzipSync, gzipSync } from "node:zlib"
import { ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { BundleFiles } from "../bundle_files"
import { runCli } from "../cli"
import { runUpload } from "../upload"
import { UPLOAD_TIMING, pauseBefore, type UploadTiming } from "../upload_server"
const TOKEN = "awe_ci_s3cr3t-upload-token"
const TLS = path.join(__dirname, "..", "..", "runner", "__tests__", "__fixtures__", "tls")
const REPOSITORY = path.join(__dirname, "..", "__fixtures__", "workspace-repo")
const GITHUB = { GITHUB_ACTIONS: "true", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "shopflow/shop", GITHUB_RUN_ID: "918", GITHUB_JOB: "e2e", RUNNER_NAME: "runner-1" }
const FAST: UploadTiming = { ...UPLOAD_TIMING, retryForMs: 1500, pauseMs: 5, maxPauseMs: 20, importMs: 10_000, pollMs: 10, requestMs: 5000, partMs: 5000 }

const sha256 = (body: Buffer): string => createHash("sha256").update(body).digest("hex")

/** `drop` closes the connection without an answer, `hang` never gives one. */
type Fault = "drop" | "hang" | { readonly status: number; readonly body?: unknown; readonly headers?: Record<string, string> } | undefined

interface Seen {
  readonly method: string
  readonly route: string
  readonly body: Buffer
  readonly headers: http.IncomingHttpHeaders
}

type Send = (status: number, body?: unknown, headers?: Record<string, string>) => void

interface Stored {
  readonly id: string
  readonly create: { readonly size: number; readonly sha256: string; readonly bundleId: string }
  readonly partSize: number
  readonly parts: Map<number, Buffer>
  state: "receiving" | "importing" | "imported" | "rejected" | "expired"
}

function misbehave(fault: Exclude<Fault, undefined>, response: http.ServerResponse, send: Send): void {
  if (fault === "drop") response.socket!.destroy()
  else if (fault !== "hang") send(fault.status, fault.body, fault.headers)
}

/** The upload endpoints, as strict as a real server about what is sent. */
class FakeServer {
  public readonly seen: Seen[] = []
  public readonly uploads = new Map<string, Stored>()
  public fault: (request: Seen) => Fault = () => undefined
  /** How many parts a new upload is cut into. */
  public partCount = 5
  /** Parts are not answered until this many are on their way. */
  public together = 0
  public imports: "imported" | "importing" | "expired" | { readonly code: string; readonly detail: string } = "imported"
  /** What an imported upload says about the plan's workflows that were not stored. */
  public planLeftOut: unknown = undefined
  public resultUrl = "https://results.example.com/runs/1"
  public mostAtOnce = 0
  private inFlight = 0
  public url = ""
  private server: http.Server | undefined

  public async start(tls = false): Promise<void> {
    const handle: http.RequestListener = (request, response) => void this.handle(request, response)
    this.server = tls
      ? https.createServer({ cert: fs.readFileSync(path.join(TLS, "server.pem")), key: fs.readFileSync(path.join(TLS, "server.key")) }, handle)
      : http.createServer(handle)
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve))
    this.url = `${tls ? "https://localhost" : "http://127.0.0.1"}:${(this.server.address() as AddressInfo).port}`
  }

  public async stop(): Promise<void> {
    this.server!.closeAllConnections()
    await new Promise((resolve) => this.server!.close(resolve))
  }

  public routes(method: string, ending = ""): string[] {
    return this.seen.filter((request) => request.method === method && request.route.endsWith(ending)).map((request) => request.route)
  }

  /** What was asked for at each create. */
  public creates(): Record<string, unknown>[] {
    return this.seen.filter((request) => request.method === "POST" && request.route === "/api/v1/uploads").map((request) => JSON.parse(request.body.toString("utf8")) as Record<string, unknown>)
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const route = request.url!
    const isPart = request.method === "PUT"
    if (isPart) this.mostAtOnce = Math.max(this.mostAtOnce, ++this.inFlight)
    const chunks: Buffer[] = []
    try {
      for await (const chunk of request) chunks.push(chunk as Buffer)
    } catch {
      // The client gave up on this request.
      return
    }
    if (isPart) {
      if (this.together > 0) await this.gather()
      this.inFlight -= 1
    }
    const seen: Seen = { method: request.method!, route, body: Buffer.concat(chunks), headers: request.headers }
    this.seen.push(seen)
    const send: Send = (status, body, headers = {}) => {
      response.writeHead(status, { "content-type": status < 300 ? "application/json" : "application/problem+json", ...headers }).end(body === undefined ? undefined : JSON.stringify(body))
    }
    if (!route.startsWith("/api/v1/")) return send(200, { status: "ok" })
    const fault = this.fault(seen)
    if (fault !== undefined) return misbehave(fault, response, send)
    if (seen.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { code: "unauthorized" })
    this.answer(seen, send)
  }

  private async gather(): Promise<void> {
    for (let waited = 0; this.inFlight < this.together && waited < 10_000; waited += 10) await sleep(10)
    this.together = 0
    // Time for one too many to arrive.
    await sleep(50)
  }

  private answer(seen: Seen, send: Send): void {
    const [, id, what, number] = /^\/api\/v1\/uploads(?:\/([^/]+))?(?:\/(parts|complete))?(?:\/(\d+))?$/.exec(seen.route)!
    if (id === undefined) return this.create(seen, send)
    const upload = [...this.uploads.values()].find((one) => one.id === id)!
    if (what === undefined) return this.state(upload, send)
    if (what === "complete") return this.complete(upload, send)
    if (upload.state !== "receiving") return send(409, { code: "upload_closed" })
    this.part(upload, Number(number), seen, send)
  }

  private document(upload: Stored): Record<string, unknown> {
    const { id, state, partSize } = upload
    const run = state === "receiving" ? {} : { pipelineRun: { url: this.resultUrl }, planLeftOut: this.planLeftOut }
    return { id, state, partSize, partCount: Math.ceil(upload.create.size / partSize), partsReceived: [...upload.parts.keys()], ...run }
  }

  private part(upload: Stored, number: number, { body, headers }: Seen, send: Send): void {
    const expected = Math.min(upload.partSize, upload.create.size - (number - 1) * upload.partSize)
    const digest = `sha-256=:${createHash("sha256").update(body).digest("base64")}:`
    if (headers["content-digest"] !== digest) return send(400, { code: "digest_mismatch" })
    if (body.length !== expected || headers["content-length"] !== String(expected)) return send(400, { code: "part_size_wrong" })
    upload.parts.set(number, body)
    send(204)
  }

  private complete(upload: Stored, send: Send): void {
    if (upload.state === "imported" || upload.state === "rejected") return send(200, this.document(upload))
    if (upload.parts.size < Math.ceil(upload.create.size / upload.partSize)) return send(409, { code: "parts_missing" })
    upload.state = "importing"
    send(202, this.document(upload))
  }

  private state(upload: Stored, send: Send): void {
    if (upload.state === "receiving") return send(200, this.document(upload))
    const { imports } = this
    if (typeof imports !== "string") {
      upload.state = "rejected"
      return send(200, { ...this.document(upload), rejection: imports })
    }
    upload.state = sha256(this.joined(upload)) === upload.create.sha256 ? imports : "rejected"
    send(200, this.document(upload))
  }

  private create(seen: Seen, send: Send): void {
    const create = JSON.parse(seen.body.toString("utf8")) as Stored["create"]
    let upload = this.uploads.get(create.bundleId)
    if (upload !== undefined && upload.create.sha256 !== create.sha256) return send(409, { code: "bundle_id_reused" })
    const status = upload === undefined ? 201 : 200
    upload ??= { id: `up_${this.uploads.size + 1}`, create, partSize: Math.ceil(create.size / this.partCount), parts: new Map(), state: "receiving" }
    this.uploads.set(create.bundleId, upload)
    send(status, this.document(upload))
  }

  public joined(upload: Stored): Buffer {
    return Buffer.concat([...upload.parts].sort(([left], [right]) => left - right).map(([, part]) => part))
  }
}
// New for each test: a request the client has left behind must not reach the next one.
let server: FakeServer
let tlsServer: FakeServer
let shared: string
let dir: string
/** Written by `apiweave run --bundle`, as a CI job on GitHub would. */
let real: string

/** A small bundle with its own id, and `extra` bytes that do not compress. */
async function makeBundle(name: string, extra = 2000): Promise<string> {
  const files = new BundleFiles()
  const target = path.join(dir, name)
  files.addBlob(randomBytes(extra), "image/png")
  await files.write(target, (listed) => ({ format: "apiweave-run-bundle", version: 1, bundleId: name, pipeline: { key: "local:1" }, context: { ci: null }, files: listed }))
  files.remove()
  return target
}

async function upload(args: readonly string[], env: Record<string, string | undefined> = {}, timing: Partial<UploadTiming> = {}, stop?: AbortSignal): Promise<{ code: number; out: string }> {
  let out = ""
  const stream = { write: (text: string) => (out += text) }
  const code = await runUpload(args, {
    env: { APIWEAVE_TOKEN: TOKEN, APIWEAVE_SERVER_URL: server.url, ...env },
    cwd: dir,
    stdout: stream,
    stderr: stream,
    ...(stop === undefined ? {} : { stop }),
  }, { ...FAST, ...timing })
  expect(out).not.toContain(TOKEN)
  for (const line of out.split("\n").slice(0, -1)) {
    if (!args.includes("--help")) expect(line).toMatch(/^apiweave: [^\p{Cc}]*$/u)
  }
  return { code, out }
}

/** A proxy that records what it gets and answers nothing. */
async function silentProxy(got: (data: string, socket: net.Socket) => void): Promise<{ url: string; close: () => void }> {
  const sockets = new Set<net.Socket>()
  const proxy = net.createServer((socket) => {
    sockets.add(socket)
    socket.on("error", () => undefined)
    socket.on("data", (data) => got(data.toString("latin1"), socket))
  })
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
  return {
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    close: () => {
      for (const socket of sockets) socket.destroy()
      proxy.close()
    },
  }
}

beforeAll(async () => {
  shared = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-upload-"))
  real = path.join(shared, "results.awb")
  const quiet = { write: () => undefined }
  const api = new FakeServer()
  await api.start()
  await runCli(["run", REPOSITORY, "--project", "Shop API", "--env", "CI", "--var", `baseUrl=${api.url}`, "--bundle", real], {
    env: { APIWEAVE_SECRET_API_TOKEN: "s3cr3t-fixture-token", ...GITHUB },
    cwd: shared,
    stdout: quiet,
    stderr: quiet,
  })
  await api.stop()
})

afterAll(() => fs.rmSync(shared, { recursive: true, force: true }))

beforeEach(async () => {
  server = new FakeServer()
  tlsServer = new FakeServer()
  await server.start()
  await tlsServer.start(true)
  dir = fs.mkdtempSync(path.join(shared, "test-"))
})

afterEach(async () => {
  await server.stop()
  await tlsServer.stop()
})
const DOCUMENT = { id: "up_1", state: "receiving", partSize: 1_000_000, partCount: 1, partsReceived: [] }

describe("apiweave upload", () => {
  it("sends a run's bundle in parts, four at a time, and says where the result is", async () => {
    server.partCount = 9
    server.together = 4
    const first = await upload([real], GITHUB)
    expect(first).toEqual({ code: 0, out: `apiweave: ${real}: uploaded. Result: https://results.example.com/runs/1\n` })

    const [stored] = [...server.uploads.values()]
    const bytes = fs.readFileSync(real)
    expect(server.joined(stored!).equals(bytes)).toBe(true)
    expect(server.mostAtOnce).toBe(4)
    // The manifest is the first entry of the tar: its JSON starts after one block of header.
    const tar = gunzipSync(bytes)
    const manifest = JSON.parse(tar.subarray(512, 512 + Number.parseInt(tar.toString("latin1", 124, 135), 8)).toString("utf8")) as Record<string, unknown>
    expect(stored!.create).toMatchObject({ bundleId: manifest["bundleId"], formatVersion: 1, size: bytes.length, sha256: sha256(bytes), sameJob: true, pipeline: manifest["pipeline"], context: manifest["context"] })
    expect(stored!.create).not.toHaveProperty("trust")

    // The same bundle again: nothing is sent twice.
    server.seen.length = 0
    expect((await upload([real])).out).toContain("already uploaded. Result: https://")
    expect(server.routes("PUT")).toEqual([])
    expect(server.creates()[0]).toMatchObject({ sameJob: null })
    // Another copy of the same matrix job: the same job id on another machine, with another clock.
    server.seen.length = 0
    await upload([real], { ...GITHUB, RUNNER_NAME: "runner-2" })
    expect(server.creates()[0]).toMatchObject({ sameJob: false })
  })

  it.each<[string, number, string]>([
    ["several", 3, "3 planned workflows were not stored: this token does not cover their project."],
    ["one", 1, "1 planned workflow was not stored: this token does not cover its project."],
  ])("says on a line of its own how many planned workflows the server left out, %s", async (_, left, line) => {
    server.planLeftOut = left
    expect(await upload([real])).toEqual({ code: 0, out: `apiweave: ${real}: uploaded. Result: https://results.example.com/runs/1\napiweave: ${real}: ${line}\n` })
  })

  it("says the same line for a bundle that was already uploaded", async () => {
    server.planLeftOut = 3
    await upload([real])
    expect(await upload([real])).toEqual({ code: 0, out: `apiweave: ${real}: already uploaded. Result: https://results.example.com/runs/1\napiweave: ${real}: 3 planned workflows were not stored: this token does not cover their project.\n` })
  })

  it.each<[string, unknown]>([
    ["null", null],
    ["0", 0],
    ["2.5", 2.5],
    ["a text", "3"],
    ["negative", -1],
  ])("prints nothing about the plan when the server says %s, and exits 0", async (_, planLeftOut) => {
    server.planLeftOut = planLeftOut
    expect(await upload([real])).toEqual({ code: 0, out: `apiweave: ${real}: uploaded. Result: https://results.example.com/runs/1\n` })
  })

  it("says nothing about the plan before the server has imported the bundle", async () => {
    server.planLeftOut = 2
    server.imports = "importing"
    const result = await upload([real], {}, { importMs: 300 })
    expect(result).toMatchObject({ code: 0, out: expect.stringContaining("has not said yet") as string })
    expect(result.out).not.toContain("planned workflow")
  })

  it("goes on where a broken upload stopped, and marks it untrusted when asked", async () => {
    const bundle = await makeBundle("broken")
    server.fault = ({ route }) => (route.endsWith("/complete") ? "drop" : undefined)
    const broken = await upload([bundle], {}, { retryForMs: 100 })
    expect(broken.code).toBe(4)
    expect(broken.out).toContain("not sent, gave up trying: Network error")

    // As if the third part had never arrived.
    server.uploads.get("broken")!.parts.delete(3)
    server.fault = () => undefined
    server.seen.length = 0
    expect((await upload([bundle, "--untrusted"])).code).toBe(0)
    expect(server.routes("PUT")).toEqual(["/api/v1/uploads/up_1/parts/3"])
    expect(server.creates()[0]).toMatchObject({ trust: "untrusted" })
  })

  it.each<[string, string, number, string | undefined, number, number, string, number, number?]>([
    ["a part that arrived damaged once", "/parts/2", 400, "digest_mismatch", 1, 0, ": uploaded.", 1, 2],
    ["a part that always arrives damaged", "/parts/2", 400, "digest_mismatch", 99, 2, "refused (digest_mismatch)", 1, 4],
    ["a part of the wrong size", "/parts/2", 400, "part_size_wrong", 99, 2, "refused (part_size_wrong)", 1, 1],
    ["a part of an upload that is gone", "/parts/2", 404, undefined, 1, 0, ": uploaded.", 2],
    ["a part of a closed upload", "/parts/2", 409, "upload_closed", 1, 0, ": uploaded.", 2],
    ["parts that are never taken", "/parts/2", 404, undefined, 99, 4, "keeps asking for parts", 4],
    ["a part refused for another reason", "/parts/2", 409, "context_mismatch", 99, 2, "refused (context_mismatch)", 1, 1],
    ["completing an upload that is gone", "/complete", 404, undefined, 1, 0, ": uploaded.", 2],
    ["completing a closed upload", "/complete", 409, "upload_closed", 1, 0, ": uploaded.", 2],
    ["completing refused for another reason", "/complete", 409, "context_mismatch", 99, 2, "refused (context_mismatch)", 1],
  ])("handles %s", async (_, ending, status, code, times, exit, message, creates, sends) => {
    let left = times
    server.fault = ({ route }) => (route.endsWith(ending) && left-- > 0 ? { status, body: code === undefined ? undefined : { code } } : undefined)
    const result = await upload([await makeBundle("handled")])
    expect(result).toMatchObject({ code: exit, out: expect.stringContaining(message) as string })
    expect(server.creates()).toHaveLength(creates)
    if (sends !== undefined) expect(server.routes("PUT", ending)).toHaveLength(sends)
  })

  it("asks which parts are missing when completing says so, and sends them", async () => {
    let lost = 1
    server.fault = ({ route }) => {
      if (route.endsWith("/complete") && lost-- > 0) server.uploads.get("gap")!.parts.delete(3)
      return undefined
    }
    expect((await upload([await makeBundle("gap")])).code).toBe(0)
    expect(server.routes("PUT", "/parts/3")).toHaveLength(2)
    expect(server.routes("PUT")).toHaveLength(6)
  })

  it.each(["importing", "imported"] as const)("finds out what happened when the answer to completing was lost, the upload %s by then", async (state) => {
    let lost = 1
    server.fault = ({ route }) => {
      if (!route.endsWith("/complete") || lost-- <= 0) return undefined
      server.uploads.get("lost")!.state = state
      return "drop"
    }
    const result = await upload([await makeBundle("lost")])
    expect(result).toMatchObject({ code: 0, out: expect.stringContaining(": uploaded.") as string })
    expect(server.routes("POST", "/complete")).toHaveLength(2)
  })

  it.each<[string, unknown, string]>([
    ["a page that says ok", { status: "ok" }, "not an upload"],
    ["an empty document", {}, "not an upload"],
    ["no state", { ...DOCUMENT, state: undefined }, "not an upload"],
    ["a state nobody knows", { ...DOCUMENT, state: "queued" }, "not an upload"],
    ["an import without an id", { ...DOCUMENT, state: "importing", id: undefined }, "not an upload"],
    ["an id that is a path", { ...DOCUMENT, id: "../x" }, "not an upload"],
    ["more parts than allowed", { ...DOCUMENT, partCount: 10_001 }, "not an upload"],
    ["only a pipeline run", { pipelineRun: { url: "https://results.example.com/runs/1" } }, "not an upload"],
    ["parts that do not fit the file", { ...DOCUMENT, partCount: 3 }, "parts do not fit the file"],
  ])("sends nothing and fails when creating answers %s", async (_, body, message) => {
    server.fault = () => ({ status: 200, body })
    const result = await upload([await makeBundle("answer")])
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining(message) as string })
    expect(server.seen).toHaveLength(1)
  })

  it.each<[string, Fault]>([
    ["a dropped connection", "drop"],
    ["no answer in time", "hang"],
    ["408", { status: 408 }],
    ["429", { status: 429 }],
    ["502 with a long page", { status: 502, body: "x".repeat(2_000_000) }],
  ])("tries again after %s, saying when each try was sent", async (_, fault) => {
    let failures = 1
    server.fault = () => (failures-- > 0 ? fault : undefined)
    const result = await upload([await makeBundle("again")], {}, { requestMs: 1000, retryForMs: 60_000 })
    expect(result.code).toBe(0)
    expect(result.out.match(/trying again/g)).toHaveLength(1)
    const [first, second] = server.creates()
    expect(second!["sentAt"]).not.toBe(first!["sentAt"])
  })

  it.each([
    ["seconds", "3600"],
    ["a date", new Date(Date.now() + 3_600_000).toUTCString()],
  ])("waits as long as Retry-After says in %s, and gives up at once when that is too long", async (_, after) => {
    server.fault = () => ({ status: 503, headers: { "retry-after": after } })
    const result = await upload([await makeBundle("later")], {}, { retryForMs: 10_000 })
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("gave up trying") as string })
    expect(server.seen).toHaveLength(1)
  })

  it.each([
    [1, 0, 0, 500],
    [2, 0, 0, 1000],
    [3, 0, 1, 4000],
    [10, 0, 1, 30_000],
    [1, 5000, 0, 5500],
    [6, 5000, 1, 35_000],
  ])("pauses after try %i, asked to wait %i ms, with chance %i, for %i ms", (tries, asked, chance, pause) => {
    expect(pauseBefore(tries, asked, UPLOAD_TIMING, chance)).toBe(pause)
    expect(new Set(Array.from({ length: 20 }, () => pauseBefore(tries, asked, UPLOAD_TIMING))).size).toBeGreaterThan(1)
  })

  it("gives up on a server that stays down, and then tries the next bundle only once", async () => {
    server.fault = () => ({ status: 503, body: { code: "storage_full", detail: "No space left." } })
    const bundles = [await makeBundle("first"), await makeBundle("second")]
    const result = await upload(bundles, {}, { retryForMs: 500 })
    expect(result.code).toBe(4)
    expect(result.out).toContain("not sent, gave up trying: the server answered 503 (storage_full): No space left.")
    const ids = server.creates().map((create) => create["bundleId"])
    expect(ids.filter((id) => id === "first").length).toBeGreaterThan(1)
    expect(ids.filter((id) => id === "second")).toHaveLength(1)
    // One note for a bundle, not one for each try.
    expect(result.out.match(/trying again/g)).toHaveLength(1)
  })

  it.each([
    [403, "server_read_only", 0, "not sent, the server takes no uploads at the moment (server_read_only): Why. [request req_1]. Keep the file to upload it later"],
    [409, "bundle_id_reused", 2, "refused (bundle_id_reused): Why. [request req_1]"],
    [413, "bundle_too_large", 2, "refused (bundle_too_large)"],
    [400, "bundle_version_unsupported", 2, "refused (bundle_version_unsupported)"],
    [403, "permission_missing", 2, "refused (permission_missing)"],
    [401, "unauthorized", 2, "does not accept the token in APIWEAVE_TOKEN"],
    [404, undefined, 2, "there is no upload API at this address"],
  ])("does not repeat a request refused with %i %s, and exits %i", async (status, code, exit, message) => {
    server.fault = () => ({ status, body: { code, detail: "Why.", requestId: "req_1" } })
    const result = await upload([await makeBundle("refused")])
    expect(result).toMatchObject({ code: exit, out: expect.stringContaining(message) as string })
    expect(server.seen).toHaveLength(1)
  })

  it.each<[string, FakeServer["imports"] | "unanswered", number, string]>([
    ["refused at import", { code: "project_not_allowed", detail: "Project Accounts is not covered." }, 2, "refused (project_not_allowed): Project Accounts is not covered."],
    ["expired", "expired", 4, "let the upload expire"],
    ["still being read", "importing", 0, "sent, but the server has not said yet whether it takes it. Result: https://"],
    ["not answered about", "unanswered", 0, "sent, but the server has not said yet whether it takes it."],
  ])("reports a sent bundle that is %s", async (_, imports, exit, message) => {
    if (imports === "unanswered") server.fault = ({ method }) => (method === "GET" ? { status: 401 } : undefined)
    else server.imports = imports
    const result = await upload([await makeBundle("imported")], {}, imports === "importing" ? { importMs: 300 } : {})
    expect(result).toMatchObject({ code: exit, out: expect.stringContaining(message) as string })
  })

  it("tries every bundle, and the worst one decides", async () => {
    const good = await makeBundle("good")
    const refused = await makeBundle("no")
    const readOnly = await makeBundle("read-only")
    const down = await makeBundle("unreached")
    server.fault = ({ route, body }) => {
      if (route !== "/api/v1/uploads") return undefined
      const { bundleId } = JSON.parse(body.toString("utf8")) as { bundleId: string }
      if (bundleId === "no") return { status: 409, body: { code: "bundle_id_reused" } }
      if (bundleId === "read-only") return { status: 403, body: { code: "server_read_only" } }
      return bundleId === "unreached" ? { status: 500 } : undefined
    }
    const retry = { retryForMs: 50 }
    expect((await upload([readOnly, good], {}, retry)).code).toBe(0)
    expect((await upload([readOnly, down, good], {}, retry)).code).toBe(4)
    const all = await upload([refused, "missing.awb", down, good], {}, retry)
    expect(all.code).toBe(2)
    expect(all.out).toContain("missing.awb: cannot read it as a run bundle")
    expect(all.out).toContain(`${good}: already uploaded`)
  })

  it.each<[string, number, (file: string) => void]>([
    ["goes away while its only part is tried again", 1, (file) => fs.rmSync(file)],
    ["gets shorter while its only part is tried again", 1, (file) => fs.truncateSync(file, 100)],
    ["is written again while its only part is tried again", 1, (file) => {
      fs.writeFileSync(file, fs.readFileSync(file))
      fs.utimesSync(file, 0, 0)
    }],
    ["gets shorter and keeps its time", 1, (file) => {
      fs.truncateSync(file, 100)
      fs.utimesSync(file, 1000, 1000)
    }],
    ["goes away between two parts", 9, (file) => fs.rmSync(file)],
  ])("fails a bundle whose file %s, and sends the next one", async (_, partCount, change) => {
    server.partCount = partCount
    const bundle = await makeBundle("changing")
    const next = await makeBundle("next")
    fs.utimesSync(bundle, 1000, 1000)
    let changed = false
    server.fault = ({ method }) => {
      if (method !== "PUT" || changed) return undefined
      changed = true
      change(bundle)
      return { status: 503 }
    }
    const result = await upload([bundle, next])
    expect(result.code).toBe(2)
    expect(result.out).toContain(`${bundle}: not sent: the file changed or went away while it was being sent`)
    expect(result.out).toContain(`${next}: uploaded.`)
    expect(server.routes("POST", "up_1/complete")).toEqual([])
  })

  it("refuses a folder or a pipe without reading it", async () => {
    const isWindows = process.platform === "win32"
    const pipe = isWindows ? `\\\\.\\pipe\\apiweave-upload-${process.pid}` : path.join(dir, "pipe")
    const writer = net.createServer()
    if (isWindows) await new Promise<void>((resolve) => writer.listen(pipe, resolve))
    else execFileSync("mkfifo", [pipe])
    const result = await upload([dir, pipe])
    writer.close()
    expect(result.code).toBe(2)
    expect(result.out.match(/cannot read it as a run bundle: it is not a regular file/g)).toHaveLength(2)
  })

  it("does not unpack a manifest larger than the limit", async () => {
    const header = Buffer.alloc(512)
    header.write("manifest.json", 0)
    header.write((65 * 1024 * 1024).toString(8), 124)
    fs.writeFileSync(path.join(dir, "vast.awb"), gzipSync(header))
    expect((await upload(["vast.awb"])).out).toContain("its manifest.json is larger than 64 MB")
  })

  it("ends at the total time limit, also when it can be stopped", async () => {
    server.fault = () => ({ status: 503 })
    const result = await upload([await makeBundle("limit")], {}, { retryForMs: 60_000, totalMs: 300 }, new AbortController().signal)
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("the upload took longer than") as string })
  })

  it("stops at once on Ctrl+C while it waits", async () => {
    const stop = new AbortController()
    server.fault = () => {
      stop.abort()
      return { status: 503, headers: { "retry-after": "60" } }
    }
    const result = await upload([await makeBundle("stopped")], {}, { retryForMs: 120_000 }, stop.signal)
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("not sent: stopped") as string })
  })

  it("reaches an https server through the proxy, and ends when stopped although the proxy never answers", async () => {
    const stop = new AbortController()
    let asked = ""
    const proxy = await silentProxy((data) => {
      asked += data
      stop.abort()
    })
    const result = await upload([await makeBundle("silent")], { APIWEAVE_SERVER_URL: "https://apiweave.invalid", HTTPS_PROXY: proxy.url }, {}, stop.signal)
    proxy.close()
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("not sent: stopped") as string })
    expect(asked).toContain("CONNECT apiweave.invalid:443")
  })

  it("never gives a plain http request to a proxy, also when Node's own connections use one", async () => {
    let got = ""
    const proxy = await silentProxy((data, socket) => {
      got += data
      socket.destroy()
    })
    const previous = getGlobalDispatcher()
    // What NODE_USE_ENV_PROXY=1 does.
    setGlobalDispatcher(new ProxyAgent(proxy.url))
    try {
      expect((await upload([await makeBundle("direct")], { HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url })).code).toBe(0)
      expect(got).toBe("")
    } finally {
      setGlobalDispatcher(previous)
      proxy.close()
    }
  })

  it("does not take the token to another address", async () => {
    server.fault = () => ({ status: 307, headers: { location: `${tlsServer.url}/api/v1/uploads` } })
    const result = await upload([await makeBundle("moved")])
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining("the server redirects to https://localhost") as string })
    expect([server.seen.length, tlsServer.seen.length]).toEqual([1, 0])
  })

  it.each([
    ["/", "/api/v1/uploads"],
    ["?", "/api/v1/uploads"],
    ["#", "/api/v1/uploads"],
    ["/behind/a/proxy/", "/behind/a/proxy/api/v1/uploads"],
  ])("builds its requests from an address that ends in %s", async (ending, route) => {
    await upload([await makeBundle("address")], { APIWEAVE_SERVER_URL: `${server.url}${ending}` })
    expect(server.seen[0]!.route).toBe(route)
  })

  it("trusts a private certificate authority only with --ca-cert", async () => {
    const bundle = await makeBundle("private")
    const env = { APIWEAVE_SERVER_URL: tlsServer.url }
    const refused = await upload([bundle], env)
    expect(refused).toMatchObject({ code: 4, out: expect.stringContaining("--ca-cert") as string })
    expect(tlsServer.seen).toEqual([])
    expect((await upload([bundle, "--ca-cert", path.join(TLS, "ca.pem")], env)).code).toBe(0)
  })

  it("tries a host that has 'certificate' in its name again like any other", async () => {
    // A port that was free a moment ago: nothing listens on it.
    const unused = net.createServer()
    await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve))
    const { port } = unused.address() as AddressInfo
    await new Promise((resolve) => unused.close(resolve))
    const result = await upload([await makeBundle("name")], { APIWEAVE_SERVER_URL: `https://certificates.localhost:${port}` }, { retryForMs: 50 })
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("gave up trying") as string })
  })

  it.each<[string, string[], Record<string, string | undefined>, string]>([
    ["http to another machine", [], { APIWEAVE_SERVER_URL: "http://apiweave.example.com" }, "must be https://"],
    ["http to a name that starts like this machine", [], { APIWEAVE_SERVER_URL: "http://localhost.example.com" }, "must be https://"],
    ["http to a name that starts like a local address", [], { APIWEAVE_SERVER_URL: "http://127.0.0.1.example.com" }, "must be https://"],
    ["a password in the address", ["--server", `https://user:${TOKEN}@apiweave.example.com`], {}, "must be https://"],
    ["a query in the address", ["--server", "https://apiweave.example.com/?a=1"], {}, "must be https://"],
    ["a fragment in the address", ["--server", "https://apiweave.example.com/#a"], {}, "must be https://"],
    ["no server", [], { APIWEAVE_SERVER_URL: undefined }, "no server"],
    ["no token", [], { APIWEAVE_TOKEN: undefined }, "no token"],
    ["a token no header can carry", [], { APIWEAVE_TOKEN: `${TOKEN}\nsecond` }, "holds a space, a line break"],
    ["--token", [`--token=${TOKEN}`], {}, "Unknown option '--token'"],
    ["--insecure", ["--insecure"], {}, "Unknown option '--insecure'"],
    ["-k", ["-k"], {}, "Unknown option '-k'"],
    ["certificate checks turned off", [], { NODE_TLS_REJECT_UNAUTHORIZED: "0" }, "turns certificate checks off"],
  ])("refuses %s before anything is sent", async (_, args, env, message) => {
    const result = await upload([await makeBundle("usage"), ...args], env)
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining(message) as string })
    expect(server.seen).toEqual([])
  })

  it("prints what the server says as plain text: no new line, CI command or token", async () => {
    const hostile = `a\n::set-output name=x::y\r\u001b[31m##vso[task.setvariable variable=x]1\u2028##[error]\u202e ##teamcity[buildStatus] ### token ${TOKEN}`
    server.fault = () => ({ status: 409, body: { code: hostile, detail: hostile.repeat(20), requestId: hostile } })
    const refused = await upload([await makeBundle("hostile")])
    expect(refused.out.split("\n")).toHaveLength(2)
    expect(refused.out).not.toMatch(/##(?:\[|vso\[|teamcity\[)/i)
    expect(refused.out).toContain("<SECRET>")
    expect(refused.out.length).toBeLessThan(1100)

    server.fault = () => undefined
    for (const [name, link] of [["script", "javascript:alert(1)"], ["plain", "http://results.example.com/runs/1"]] as const) {
      server.resultUrl = link
      expect((await upload([await makeBundle(name)])).out).toMatch(/: uploaded\.\n$/)
    }
  })

  it("masks the token before it makes the line safe", async () => {
    const token = "awe_##[token"
    server.fault = () => ({ status: 409, body: { detail: token } })
    const refused = await upload([await makeBundle("token")], { APIWEAVE_TOKEN: token })
    expect(refused.out).toContain("<SECRET>")
    expect(refused.out).not.toContain("awe_")

    // And hands the masker on, for what Node or a library prints.
    let mask = (text: string): string => text
    const quiet = { write: () => undefined }
    await runUpload([await makeBundle("handed")], { env: { APIWEAVE_TOKEN: token, APIWEAVE_SERVER_URL: server.url }, cwd: dir, stdout: quiet, stderr: quiet, onMask: (next) => (mask = next) }, FAST)
    expect(mask(token)).toBe("<SECRET>")
  })

  it("does not read an answer without end", async () => {
    server.fault = () => ({ status: 201, body: { id: "x".repeat(2_000_000) } })
    const result = await upload([await makeBundle("huge")])
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining("larger than 1 MB") as string })
  })

  it("is a command of the CLI", async () => {
    let out = ""
    const stream = { write: (text: string) => (out += text) }
    expect(await runCli(["upload", "--help"], { env: {}, cwd: dir, stdout: stream, stderr: stream })).toBe(0)
    expect(out).toContain("Usage: apiweave upload <bundle>...")
  })
})