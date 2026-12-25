import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { BundleFiles } from "../bundle_files"
import { runCli } from "../cli"
import { runUpload } from "../upload"
import { UPLOAD_TIMING, type UploadTiming } from "../upload_server"

const TOKEN = "awe_ci_s3cr3t-upload-token"
const TLS = path.join(__dirname, "..", "..", "runner", "__tests__", "__fixtures__", "tls")
const REPOSITORY = path.join(__dirname, "..", "__fixtures__", "workspace-repo")
const GITHUB = { GITHUB_ACTIONS: "true", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "shopflow/shop", GITHUB_RUN_ID: "918", GITHUB_JOB: "e2e", RUNNER_NAME: "runner-1" }
const FAST: UploadTiming = { ...UPLOAD_TIMING, retryForMs: 1500, pauseMs: 5, maxPauseMs: 20, importMs: 300, pollMs: 10, requestMs: 5000, partMs: 5000 }

const sha256 = (body: Buffer): string => createHash("sha256").update(body).digest("hex")

/** `drop` closes the connection without an answer. */
type Fault = "drop" | { readonly status: number; readonly body?: unknown; readonly headers?: Record<string, string> } | undefined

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
  state: "receiving" | "importing" | "imported" | "rejected"
}

/** The upload endpoints, as strict as a real server about what is sent. */
class FakeServer {
  public readonly seen: Seen[] = []
  public readonly uploads = new Map<string, Stored>()
  public fault: (request: Seen) => Fault = () => undefined
  /** How many parts a new upload is cut into. */
  public partCount = 5
  public imports: "imported" | "importing" | { readonly code: string; readonly detail: string } = "imported"
  public resultUrl = "https://results.example.com/runs/1"
  public mostAtOnce = 0
  private inFlight = 0
  public url = ""
  private server: http.Server | undefined

  public reset(): void {
    this.seen.length = 0
    this.uploads.clear()
    this.fault = () => undefined
    this.partCount = 5
    this.imports = "imported"
    this.resultUrl = "https://results.example.com/runs/1"
    this.mostAtOnce = 0
  }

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

  public routes(method: string): string[] {
    return this.seen.filter((request) => request.method === method).map((request) => request.route)
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const route = request.url!
    const isPart = request.method === "PUT"
    if (isPart) this.mostAtOnce = Math.max(this.mostAtOnce, ++this.inFlight)
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    if (isPart) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      this.inFlight -= 1
    }
    const seen: Seen = { method: request.method!, route, body: Buffer.concat(chunks), headers: request.headers }
    this.seen.push(seen)
    const send: Send = (status, body, headers = {}) => {
      response.writeHead(status, { "content-type": status < 300 ? "application/json" : "application/problem+json", ...headers }).end(body === undefined ? undefined : JSON.stringify(body))
    }
    if (!route.startsWith("/api/v1/")) return send(200, { status: "ok" })
    const fault = this.fault(seen)
    if (fault === "drop") return void response.socket!.destroy()
    if (fault !== undefined) return send(fault.status, fault.body, fault.headers)
    if (seen.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { code: "unauthorized" })
    this.answer(seen, send)
  }

  private answer(seen: Seen, send: Send): void {
    const [, id, what, number] = /^\/api\/v1\/uploads(?:\/([^/]+))?(?:\/(parts|complete))?(?:\/(\d+))?$/.exec(seen.route)!
    if (id === undefined) return this.create(seen, send)
    const upload = [...this.uploads.values()].find((one) => one.id === id)!
    if (what === undefined) return this.state(upload, send)
    if (upload.state !== "receiving") return send(409, { code: "not_receiving" })
    if (what === "parts") return this.part(upload, Number(number), seen, send)
    this.complete(upload, send)
  }

  private part(upload: Stored, number: number, { body, headers }: Seen, send: Send): void {
    const expected = Math.min(upload.partSize, upload.create.size - (number - 1) * upload.partSize)
    const digest = `sha-256=:${createHash("sha256").update(body).digest("base64")}:`
    if (body.length !== expected || headers["content-length"] !== String(expected) || headers["content-digest"] !== digest) return send(400, { code: "digest_mismatch" })
    upload.parts.set(number, body)
    send(204)
  }

  private complete(upload: Stored, send: Send): void {
    if (sha256(this.joined(upload)) !== upload.create.sha256) return send(400, { code: "bundle_damaged", detail: "The hash does not match." })
    upload.state = "importing"
    send(202, { state: "importing", pipelineRun: { url: this.resultUrl } })
  }

  private state(upload: Stored, send: Send): void {
    if (this.imports === "importing") return send(200, { state: "importing" })
    if (this.imports === "imported") {
      upload.state = "imported"
      return send(200, { state: "imported" })
    }
    upload.state = "rejected"
    send(200, { state: "rejected", rejection: this.imports })
  }
  private create(seen: Seen, send: Send): void {
    const create = JSON.parse(seen.body.toString("utf8")) as Stored["create"]
    let upload = this.uploads.get(create.bundleId)
    if (upload !== undefined && upload.create.sha256 !== create.sha256) return send(409, { code: "bundle_id_reused" })
    if (upload?.state === "imported") return send(200, { id: upload.id, state: "imported", pipelineRun: { url: this.resultUrl } })
    const status = upload === undefined ? 201 : 200
    upload ??= { id: `up_${this.uploads.size + 1}`, create, partSize: Math.ceil(create.size / this.partCount), parts: new Map(), state: "receiving" }
    this.uploads.set(create.bundleId, upload)
    send(status, { id: upload.id, state: upload.state, partSize: upload.partSize, partCount: Math.ceil(create.size / upload.partSize), partsReceived: [...upload.parts.keys()] })
  }

  public joined(upload: Stored): Buffer {
    return Buffer.concat([...upload.parts].sort(([left], [right]) => left - right).map(([, part]) => part))
  }
}

const server = new FakeServer()
const tlsServer = new FakeServer()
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

beforeAll(async () => {
  await server.start()
  await tlsServer.start(true)
  shared = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-upload-"))
  real = path.join(shared, "results.awb")
  const quiet = { write: () => undefined }
  await runCli(["run", REPOSITORY, "--project", "Shop API", "--env", "CI", "--var", `baseUrl=${server.url}`, "--bundle", real], {
    env: { APIWEAVE_SECRET_API_TOKEN: "s3cr3t-fixture-token", ...GITHUB },
    cwd: shared,
    stdout: quiet,
    stderr: quiet,
  })
})

afterAll(async () => {
  await server.stop()
  await tlsServer.stop()
  fs.rmSync(shared, { recursive: true, force: true })
})

beforeEach(() => {
  server.reset()
  tlsServer.reset()
  dir = fs.mkdtempSync(path.join(shared, "test-"))
})

describe("apiweave upload", () => {
  it("sends a run's bundle in parts, four at a time, and says where the result is", async () => {
    server.partCount = 9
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
    expect(JSON.parse(server.seen[0]!.body.toString("utf8"))).toMatchObject({ sameJob: null })
    // Another copy of the same matrix job: the same job id on another machine, with another clock.
    server.seen.length = 0
    await upload([real], { ...GITHUB, RUNNER_NAME: "runner-2" })
    expect(JSON.parse(server.seen[0]!.body.toString("utf8"))).toMatchObject({ sameJob: false })
  })

  it("goes on where a broken upload stopped, and marks it untrusted when asked", async () => {
    const bundle = await makeBundle("broken")
    server.fault = ({ route }) => (route.endsWith("/parts/3") ? "drop" : undefined)
    const broken = await upload([bundle], {}, { retryForMs: 100 })
    expect(broken.code).toBe(4)
    expect(broken.out).toContain("not sent, gave up trying: Network error")

    server.fault = () => undefined
    server.seen.length = 0
    expect((await upload([bundle, "--untrusted"])).code).toBe(0)
    expect(server.routes("PUT")).toEqual(["/api/v1/uploads/up_1/parts/3"])
    expect(JSON.parse(server.seen[0]!.body.toString("utf8"))).toMatchObject({ trust: "untrusted" })
  })

  it("sends a part again that arrived damaged", async () => {
    let damaged = 1
    server.fault = ({ route }) => (route.endsWith("/parts/2") && damaged-- > 0 ? { status: 400, body: { code: "digest_mismatch" } } : undefined)
    expect((await upload([await makeBundle("damaged")])).code).toBe(0)
    expect(server.routes("PUT").filter((route) => route.endsWith("/parts/2"))).toHaveLength(2)
    expect(server.routes("PUT")).toHaveLength(6)
  })

  it("asks again when the server no longer has the upload", async () => {
    let gone = 1
    server.fault = ({ method }) => (method === "PUT" && gone-- > 0 ? { status: 404 } : undefined)
    expect((await upload([await makeBundle("expired")])).code).toBe(0)
    expect(server.routes("POST").filter((route) => route === "/api/v1/uploads")).toHaveLength(2)
  })

  it("finds out what happened when the answer to completing was lost", async () => {
    let lost = 1
    server.fault = ({ route }) => {
      if (!route.endsWith("/complete") || lost-- <= 0) return undefined
      server.uploads.get("lost")!.state = "importing"
      return "drop"
    }
    const result = await upload([await makeBundle("lost")])
    expect(result).toMatchObject({ code: 0, out: expect.stringContaining(": uploaded.") as string })
  })

  it("says why completing was refused", async () => {
    server.fault = ({ method, route }) => {
      if (method === "GET") return { status: 200, body: { state: "receiving", partCount: 5, partsReceived: [1, 2, 3, 4, 5] } }
      return route.endsWith("/complete") ? { status: 409, body: { code: "context_mismatch", detail: "Two digests." } } : undefined
    }
    const result = await upload([await makeBundle("conflict")])
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining("refused (context_mismatch): Two digests.") as string })
  })

  it("waits out a server that is down, as long as Retry-After says", async () => {
    let down = 0
    server.fault = () => (++down === 1 ? "drop" : down === 2 ? { status: 503, body: { code: "maintenance" }, headers: { "retry-after": "1" } } : down === 3 ? { status: 429 } : undefined)
    const started = Date.now()
    const result = await upload([await makeBundle("down")], {}, { retryForMs: 3000 })
    expect(result.code).toBe(0)
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000)
    // One note for each bundle, not one for each try.
    expect(result.out.match(/trying again/g)).toHaveLength(1)
  })

  it("gives up on a server that stays down, and then tries the next bundle only once", async () => {
    server.fault = () => ({ status: 503, body: { code: "storage_full", detail: "No space left." } })
    const bundles = [await makeBundle("first"), await makeBundle("second")]
    const result = await upload(bundles, {}, { retryForMs: 200 })
    expect(result.code).toBe(4)
    expect(result.out).toContain("not sent, gave up trying: the server answered 503 (storage_full): No space left.")
    const ids = server.seen.map((request) => (JSON.parse(request.body.toString("utf8")) as { bundleId: string }).bundleId)
    expect(ids.filter((id) => id === "first").length).toBeGreaterThan(3)
    expect(ids.filter((id) => id === "second")).toHaveLength(1)
  })

  it.each([
    [403, "server_read_only", 0, "not sent, the server takes no uploads at the moment (server_read_only): Why. [request req_1]. Keep the file to upload it later"],
    [409, "bundle_id_reused", 2, "refused (bundle_id_reused): Why. [request req_1]"],
    [413, "bundle_too_large", 2, "refused (bundle_too_large)"],
    [400, "bundle_version_unsupported", 2, "refused (bundle_version_unsupported)"],
    [403, "permission_missing", 2, "refused (permission_missing)"],
    [401, "unauthorized", 2, "does not accept the token in APIWEAVE_TOKEN"],
  ])("does not repeat a request refused with %i %s, and exits %i", async (status, code, exit, message) => {
    server.fault = () => ({ status, body: { code, detail: "Why.", requestId: "req_1" } })
    const result = await upload([await makeBundle("refused")])
    expect(result).toMatchObject({ code: exit, out: expect.stringContaining(message) as string })
    expect(server.seen).toHaveLength(1)
  })

  it.each([
    ["project_not_allowed", 2],
    ["server_read_only", 0],
  ])("reports a bundle refused at import for %s with exit %i", async (code, exit) => {
    server.imports = { code, detail: "Project Accounts is not covered." }
    const result = await upload([await makeBundle("rejected")])
    expect(result.code).toBe(exit)
    expect(result.out).toContain(`(${code}): Project Accounts is not covered.`)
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

  it("ends with 0 and says so when the server is still importing", async () => {
    server.imports = "importing"
    const result = await upload([await makeBundle("slow")])
    expect(result).toMatchObject({ code: 0, out: expect.stringContaining("sent, but the server has not said yet whether it takes it. Result: https://") as string })
  })

  it("stops at once on Ctrl+C", async () => {
    server.fault = () => ({ status: 503, headers: { "retry-after": "60" } })
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 200)
    const result = await upload([await makeBundle("stopped")], {}, { retryForMs: 120_000 }, stop.signal)
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("not sent: stopped") as string })
  })

  it("ends at the total time limit", async () => {
    server.fault = () => ({ status: 503 })
    const result = await upload([await makeBundle("limit")], {}, { retryForMs: 60_000, totalMs: 300 })
    expect(result).toMatchObject({ code: 4, out: expect.stringContaining("the upload took longer than") as string })
  })

  it("does not take the token to another address", async () => {
    server.fault = () => ({ status: 307, headers: { location: `${tlsServer.url}/api/v1/uploads` } })
    const result = await upload([await makeBundle("moved")])
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining("the server redirects to https://localhost") as string })
    expect([server.seen.length, tlsServer.seen.length]).toEqual([1, 0])
  })

  it("sends a plain http request to this machine directly, not to a proxy", async () => {
    const result = await upload([await makeBundle("proxy")], { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9" })
    expect(result.code).toBe(0)
  })

  it("trusts a private certificate authority only with --ca-cert", async () => {
    const bundle = await makeBundle("private")
    const env = { APIWEAVE_SERVER_URL: tlsServer.url }
    const refused = await upload([bundle], env)
    expect(refused).toMatchObject({ code: 4, out: expect.stringContaining("--ca-cert") as string })
    expect(tlsServer.seen).toEqual([])
    expect((await upload([bundle, "--ca-cert", path.join(TLS, "ca.pem")], env)).code).toBe(0)
  })

  it.each<[string, string[], Record<string, string | undefined>, string]>([
    ["http to another machine", [], { APIWEAVE_SERVER_URL: "http://apiweave.example.com" }, "must be https://"],
    ["a password in the address", ["--server", `https://user:${TOKEN}@apiweave.example.com`], {}, "must be https://"],
    ["no server", [], { APIWEAVE_SERVER_URL: undefined }, "no server"],
    ["no token", [], { APIWEAVE_TOKEN: undefined }, "no token"],
    ["a token no header can carry", [], { APIWEAVE_TOKEN: `${TOKEN}\nsecond` }, "holds a space, a line break"],
    ["--token", [`--token=${TOKEN}`], {}, "Unknown option '--token'"],
    ["--insecure", ["--insecure"], {}, "--insecure is for test runs"],
    ["-k", ["-k"], {}, "--insecure is for test runs"],
    ["certificate checks turned off", [], { NODE_TLS_REJECT_UNAUTHORIZED: "0" }, "turns certificate checks off"],
  ])("refuses %s before anything is sent", async (_, args, env, message) => {
    const result = await upload([await makeBundle("usage"), ...args], env)
    expect(result).toMatchObject({ code: 2, out: expect.stringContaining(message) as string })
    expect(server.seen).toEqual([])
  })

  it("prints what the server says as plain text: no new line, CI command or token", async () => {
    const hostile = `a\n::set-output name=x::y\r\u001b[31m##vso[task.setvariable variable=x]1\u2028##[error]\u202e token ${TOKEN}`
    server.fault = () => ({ status: 409, body: { code: hostile, detail: hostile, requestId: hostile } })
    const refused = await upload([await makeBundle("hostile")])
    expect(refused.out.split("\n")).toHaveLength(2)
    expect(refused.out).not.toMatch(/##vso\[|##\[/)
    expect(refused.out).toContain("<SECRET>")

    server.fault = () => undefined
    server.resultUrl = "javascript:alert(1)"
    expect((await upload([await makeBundle("link")])).out).toMatch(/: uploaded\.\n$/)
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
