import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { RunBundleManifestSchema, RunBundleReportSchema, type RunBundleManifest, type RunBundleReport } from "@shared/run-bundle/format"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, runCli } from "../cli"

const FIXTURES = path.join(__dirname, "..", "__fixtures__")
const PROJECT = path.join(FIXTURES, "smoke.aweproject")
const REPOSITORY = path.join(FIXTURES, "workspace-repo")
const TOKEN = "s3cr3t-fixture-token"

let server: http.Server
let baseUrl: string
let requests: number
let onRequest: () => void
let dir: string
let target: string

beforeAll(async () => {
  server = http.createServer((request, response) => {
    requests += 1
    onRequest()
    if (request.url?.startsWith("/hang") !== true) response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: request.url === "/health.json" ? "ok" : "down" }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
  requests = 0
  onRequest = () => undefined
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-bundle-"))
  target = path.join(dir, "out", "results.awb")
})

async function run(argv: readonly string[], env: Record<string, string> = {}, stop?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(["run", ...argv, "--bundle", target], {
    env: { APIWEAVE_SECRET_API_TOKEN: TOKEN, ...env },
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
    ...(stop === undefined ? {} : { stop }),
  })
  return { code, stdout, stderr }
}

const withUrl = (url = baseUrl): string[] => ["--var", `baseUrl=${url}`]

/** The entries of a ustar archive in order, refusing anything a careful reader would. */
function untar(file: string): Map<string, Buffer> {
  const tar = gunzipSync(fs.readFileSync(file))
  expect(tar.length % 512).toBe(0)
  const entries = new Map<string, Buffer>()
  let at = 0
  for (; tar[at] !== 0; ) {
    const header = tar.subarray(at, at + 512)
    const text = (from: number, length: number): string => header.toString("latin1", from, from + length).replace(/\0.*$/s, "")
    const sum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0)
    expect(parseInt(text(148, 8), 8)).toBe(sum)
    expect([header.toString("latin1", 257, 265), text(156, 1)]).toEqual(["ustar\u000000", "0"])
    const name = text(0, 100)
    expect(entries.has(name)).toBe(false)
    const size = parseInt(text(124, 12), 8)
    entries.set(name, tar.subarray(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  expect(tar.subarray(at).equals(Buffer.alloc(1024))).toBe(true)
  return entries
}

/** The bundle at `target`, checked against its schemas, its own list of files and their hashes. */
function open(): { manifest: RunBundleManifest; report: RunBundleReport; text: string } {
  const entries = untar(target)
  const read = (name: string): unknown => JSON.parse(entries.get(name)!.toString("utf8"))
  const manifest = RunBundleManifestSchema.strict().parse(read("manifest.json"))
  expect([...entries.keys()]).toEqual(["manifest.json", ...manifest.files.map((file) => file.path)])
  for (const file of manifest.files) {
    const body = entries.get(file.path)!
    expect({ size: body.length, sha256: createHash("sha256").update(body).digest("hex") }).toEqual({ size: file.size, sha256: file.sha256 })
  }
  expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)])
  return { manifest, report: RunBundleReportSchema.strict().parse(read("report.json")), text: [...entries.values()].map(String).join("\n") }
}

const states = (report: RunBundleReport): string[] => report.plan.map(({ name, state, reason }) => `${name}: ${state}${reason === null ? "" : ` (${reason})`}`)

describe("apiweave run --bundle", () => {
  it("holds a repository's run: what ran, what did not, and how it ended", async () => {
    const result = await run([REPOSITORY, "--project", "Shop API", "--env", "CI", ...withUrl()])
    expect(result).toMatchObject({ code: EXIT_PASSED, stdout: expect.stringContaining(`Run bundle: ${target}\n`) as string })

    const { manifest, report } = open()
    expect(manifest).toMatchObject({
      outcome: { status: "passed", exitCode: 0 },
      counts: { workflows: 2, passed: 2, failed: 0, cancelled: 0, notRun: 0 },
      options: { selection: { project: "Shop API", workflow: null }, environment: { name: "CI" }, overriddenVariables: ["baseUrl"] },
      masking: { secrets: 1, unmaskedShortSecrets: 0 },
      pipeline: { key: `local:${manifest.bundleId}`, attempt: 1, shard: { index: 1, total: 1 } },
      context: { ci: null, pullRequest: null, trigger: "other" },
    })
    expect(report).toMatchObject({ kind: "project", title: "Shop API", source: "repository", workspace: { id: "ws_fixture", name: "Acme QA" } })
    expect(states(report)).toEqual(["Health check: ran", "List invoices: not-selected (filtered)", "List orders: ran", "Standalone ping: not-selected (no-project)"])
    expect(report.runIds).toEqual(report.projectRuns.flatMap((projectRun) => projectRun.items.map((item) => item.runId)))
  })

  it("is an archive an ordinary tar reads", async () => {
    await run([PROJECT, ...withUrl()])
    expect(execFileSync("tar", ["-tzf", path.basename(target)], { cwd: path.dirname(target), encoding: "utf8" }).split(/\r?\n/)).toEqual(["manifest.json", "report.json", ""])
  })

  it("holds every kind of run, and numbers the data rows", async () => {
    const single = path.join(dir, "single.json")
    const project = JSON.parse(fs.readFileSync(PROJECT, "utf8")) as { workflows: object[] }
    fs.writeFileSync(single, JSON.stringify({ workflow: { ...project.workflows[0], selectedEnvironmentId: null } }))
    const kindOf = async (argv: readonly string[]): Promise<RunBundleReport> => {
      await run([...argv, ...withUrl()])
      return open().report
    }
    expect(await kindOf([single])).toMatchObject({ kind: "run", source: "workflow-export", workspace: null, projectRuns: [], runIds: [expect.any(String)] })
    expect(await kindOf([PROJECT])).toMatchObject({ kind: "project", source: "project-bundle", projectRuns: [{ iteration: null }] })
    expect(await kindOf([REPOSITORY])).toMatchObject({ kind: "projects", title: "Acme QA", projectRuns: [{}, {}] })
    expect(await kindOf([PROJECT, "-n", "2"])).toMatchObject({ kind: "iterations", projectRuns: [{ iteration: { index: 1, count: 2 } }, { iteration: { index: 2, count: 2 } }] })
    const load = await kindOf([PROJECT, "-w", "Health check", "-n", "2", "-c", "1"])
    expect(load).toMatchObject({ kind: "load", runIds: [], loadRunIds: [expect.any(String)] })
    expect(states(load)).toEqual(["Health check: ran"])
  })

  it("counts a workflow as failed when one of its rows failed, and the chosen ones that never ran", async () => {
    const repository = path.join(dir, "repo")
    fs.cpSync(REPOSITORY, repository, { recursive: true })
    expect((await run([repository, "--bail", ...withUrl(`${baseUrl}/down`)])).code).toBe(EXIT_FAILED)
    const { manifest, report } = open()
    expect(manifest).toMatchObject({ outcome: { status: "failed", exitCode: 1 }, counts: { workflows: 3, passed: 0, failed: 1, cancelled: 0, notRun: 2 }, options: { bail: true } })
    expect(states(report)).toContain("Health check: not-run (bail)")
  })

  it("is written when the run is stopped", async () => {
    const stop = new AbortController()
    onRequest = () => stop.abort()
    expect((await run([REPOSITORY, ...withUrl(`${baseUrl}/hang`)], {}, stop.signal)).code).toBe(EXIT_FAILED)
    expect(open().manifest).toMatchObject({ outcome: { status: "cancelled", exitCode: 1 }, counts: { workflows: 3, passed: 0, failed: 0, cancelled: 1, notRun: 2 } })
  })

  it("holds no secret from a name, and no secret can damage its own words", async () => {
    const project = JSON.parse(fs.readFileSync(PROJECT, "utf8")) as { project: { name: string }; workflows: { name: string }[] }
    project.project.name = `Shop ${TOKEN}`
    project.workflows[0]!.name = `Health ${encodeURIComponent(TOKEN)}`
    fs.writeFileSync(path.join(dir, "named.aweproject"), JSON.stringify(project))
    const words = { APIWEAVE_SECRET_A: "passed", APIWEAVE_SECRET_B: "completed", APIWEAVE_SECRET_C: "main", APIWEAVE_SECRET_D: "abc" }

    expect((await run(["named.aweproject", ...withUrl()], { ...words, APIWEAVE_BRANCH: "main" })).code).toBe(EXIT_PASSED)
    const { manifest, report, text } = open()
    expect(text).not.toContain(TOKEN)
    expect(report).toMatchObject({ title: "Shop <SECRET>", plan: [{ name: "Health <SECRET>" }], projectRuns: [{ status: "completed" }] })
    expect(manifest).toMatchObject({ outcome: { status: "passed" }, context: { code: { branch: "main" } }, masking: { secrets: 5, unmaskedShortSecrets: 1 } })
  })

  it("refuses a place it cannot write to before anything is sent", async () => {
    fs.mkdirSync(target, { recursive: true })
    const result = await run([PROJECT, ...withUrl()])
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("--bundle: cannot write")
    expect(requests).toBe(0)
  })

  it("keeps the result of the tests when the bundle cannot be written at the end", async () => {
    onRequest = () => fs.mkdirSync(target, { recursive: true })
    const result = await run([PROJECT, ...withUrl()])
    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stderr).toContain("the run bundle could not be written")
    expect(result.stdout).not.toContain("Run bundle:")
    expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)])
  })
})
