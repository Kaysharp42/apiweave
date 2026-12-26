import { execFileSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { RunBundleEvidenceSchema, RunBundleFilmSchema, type RunBundleReport } from "@shared/run-bundle/format"
import { maskResult } from "../bundle_mask"
import { queryNamesOf } from "../bundle_runs"
import { openBundle, type OpenedBundle } from "./bundle_reader"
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
    if (request.url === "/away") {
      // The same server under its other name: another origin.
      response.writeHead(307, { location: `${baseUrl.replace("127.0.0.1", "localhost")}/health.json` }).end()
    } else if (request.url === "/cookies") {
      response.writeHead(200, { "Set-Cookie": ["session=SENTCOOKIE1; Path=/; HttpOnly", "theme=SENTCOOKIE2; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/", "old=; Max-Age=0"] }).end()
    } else if (request.url === "/large") {
      response.writeHead(200, { "content-type": "text/plain" }).end(`${request.headers.authorization} ${"a".repeat(20_000)}`)
    } else if (request.url?.startsWith("/echo") === true) {
      response.writeHead(200, { "content-type": "text/plain", "x-echo": request.headers["x-copy"] ?? "" }).write(`echoed: ${request.url} `)
      request.pipe(response)
    } else if (request.url?.startsWith("/hang") !== true) response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: request.url === "/health.json" ? "ok" : "down" }))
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

const open = (): OpenedBundle => openBundle(target)

const states = (report: RunBundleReport): string[] => report.plan.map(({ name, state, reason }) => `${name}: ${state}${reason === null ? "" : ` (${reason})`}`)

describe("apiweave run --bundle", () => {
  it("holds a repository's run: what ran, what did not, and how it ended", async () => {
    const result = await run([REPOSITORY, "--project", "Shop API", "--env", "CI", ...withUrl()])
    expect(result).toMatchObject({ code: EXIT_PASSED, stdout: expect.stringContaining(`Run bundle: ${target}\n`) as string })

    const { manifest, report, runs, workflows } = open()
    expect(runs.map((run) => run.projectRunId)).toEqual(runs.map(() => report.projectRuns[0]!.projectRunId))
    expect(workflows.map((workflow) => workflow.workflowId)).toEqual(["wf_health", "wf_orders"])
    expect(report.hosts).toEqual([{ host: new URL(baseUrl).host, steps: 2 }])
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
    expect(execFileSync("tar", ["-tzf", path.basename(target)], { cwd: path.dirname(target), encoding: "utf8" }).split(/\r?\n/)).toEqual(["manifest.json", ...["evidence", "runs"].map((folder) => expect.stringMatching(new RegExp(`^${folder}/\\w{26}\\.json$`)) as string), "workflows/wf_health.json", ...[1, 2].map(() => expect.stringMatching(/^films\/\w{26}\.json$/) as string), "report.json", ""])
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

type NodeJson = { nodeId: string; type: string; label?: string; config?: Record<string, unknown>; position?: object }

/** The fixture's project with its one workflow's request step changed, plus further workflows. */
function projectWith(change: Record<string, unknown>, more: object[] = [], label?: string): string {
  const project = JSON.parse(fs.readFileSync(PROJECT, "utf8")) as { workflows: { nodes: NodeJson[] }[] }
  const request = project.workflows[0]!.nodes.find((node) => node.type === "http-request")!
  Object.assign(request.config!, change)
  if (label !== undefined) request.label = label
  project.workflows.push(...(more as never[]))
  fs.writeFileSync(path.join(dir, "changed.aweproject"), JSON.stringify(project))
  return "changed.aweproject"
}

/** A workflow without an environment whose one step is `node`. */
function oneStep(workflowId: string, node: Omit<NodeJson, "nodeId" | "position">): object {
  const at = (x: number): object => ({ position: { x, y: 0 } })
  return {
    workflowId, name: workflowId, description: "", variables: {}, tags: [], selectedEnvironmentId: null,
    nodes: [{ nodeId: "start", type: "start", ...at(0) }, { nodeId: "step", ...node, ...at(240) }, { nodeId: "end", type: "end", ...at(480) }],
    edges: [{ edgeId: "e1", source: "start", target: "step" }, { edgeId: "e2", source: "step", target: "end" }],
  }
}

describe("the runs of a bundle", () => {
  it("tell each step's request, answer and checks, and why it failed", async () => {
    await run([projectWith({ url: "{{env.baseUrl}}/a%2Fb/down?page=2&api=1&page=3&token", expectedStatus: 201 }), ...withUrl()])
    const [only] = open().runs
    expect(only).toMatchObject({ workflowId: "wf_health", workflowName: "Health check", status: "failed", failureKind: "status", calledBy: null, iteration: null, secretNames: ["API_TOKEN"] })
    expect(only!.steps[0]).toMatchObject({
      type: "http-request", status: "failed", failureKind: "status", error: "Status 200, expected 201", method: "GET", host: new URL(baseUrl).host, path: "/a%2Fb/down",
      queryNames: ["api", "page"], queryNamesHidden: 1, statusCode: 200, checks: { passed: 0, failed: 1, skipped: 0 }, warnings: 0,
    })
    expect(only!.steps.map((step) => step.type)).not.toContain("start")
  })

  it("count what a redirect to another origin left behind as a warning, as the reports show one", async () => {
    await run([projectWith({ url: "{{env.baseUrl}}/away", headers: [{ key: "Authorization", value: "Bearer of-the-first-origin" }] }), ...withUrl()])
    expect(open().runs[0]!.steps[0]).toMatchObject({ status: "passed", warnings: 1 })
  })

  it("name the operation a step was imported from, and what its contract found", async () => {
    const openapiMeta = { source: "openapi", method: "GET", path: "/health", operationId: "health", fingerprint: "f1", definitionSpecUrl: "https://internal.example/spec.json" }
    await run([projectWith({ openapiMeta, contract: "warn", responseSchemas: { 200: { type: "object", required: ["missing"] } } }), ...withUrl()])
    const step = open().runs[0]!.steps[0]!
    expect(step).toMatchObject({ status: "passed", contract: { mode: "warn", checked: true, violations: 1 }, warnings: 1 })
    expect(step.openapi).toEqual({ source: "openapi", method: "GET", path: "/health", operationId: "health", fingerprint: "f1" })
  })

  it("include the runs a workflow called, once for each item, and which step called them", async () => {
    const once = { type: "workflow", label: "Call health", config: { targetWorkflowId: "wf_health" } }
    const each = { type: "workflow", config: { targetWorkflowId: "wf_once", forEach: { items: "[1,2]", itemVariable: "item" } } }
    await run([projectWith({}, [oneStep("wf_once", once), oneStep("wf_each", each)]), "--workflow", "wf_each", ...withUrl()])
    const { manifest, report, runs } = open()
    const [top, ...called] = runs
    expect(report.runIds).toEqual([top!.runId])
    expect(top!.steps[0]!.calls).toEqual(called.filter((one) => one.workflowId === "wf_once").map((one) => one.runId))
    expect(called.filter((one) => one.workflowId === "wf_once").map((one) => one.calledBy)).toEqual([0, 1].map((item) => ({ runId: top!.runId, nodeId: "step", item })))
    expect(called.filter((one) => one.workflowId === "wf_health").map((one) => one.calledBy)).toEqual(top!.steps[0]!.calls!.map((runId) => ({ runId, nodeId: "step", item: null })))
    // The environment that only carries --var is not one of the user's.
    expect(top!.environmentName).toBeNull()
    expect(manifest.counts).toMatchObject({ workflows: 1, passed: 1, runs: 5 })
    expect(states(report)).toEqual(["Health check: ran", "wf_each: ran", "wf_once: ran"])
  })

  it("are there for each of 150 data rows, numbered in order", async () => {
    await run([PROJECT, "-n", "150", ...withUrl()])
    const { report, runs, evidence } = open()
    expect(runs).toHaveLength(150)
    expect([...evidence.keys()].sort()).toEqual(runs.map((one) => one.runId).sort())
    const numbers = new Map(runs.map((one) => [one.runId, one.iteration]))
    expect(report.runIds.map((runId) => numbers.get(runId))).toEqual(report.runIds.map((_, index) => ({ index: index + 1, count: 150 })))
  })

  it("leave the figures of a load run, and its failures without what was sent or answered", async () => {
    await run([projectWith({ url: "{{env.baseUrl}}/down", expectedStatus: 500 }), "-w", "Health check", "-n", "3", "-c", "1", ...withUrl()])
    const { manifest, loads, runs, workflows, text } = open()
    expect(runs).toEqual([])
    expect(workflows).toHaveLength(1)
    expect(loads).toMatchObject([{ status: "failed", iterationCount: 3, settings: { concurrency: 1 } }])
    expect(Object.values(loads[0]!.firstFailures)).toMatchObject([{ failureKind: "status", path: "/down", statusCode: 200 }])
    expect(manifest.counts).toMatchObject({ workflows: 1, failed: 1, runs: 0, steps: 0 })
    expect(JSON.stringify(loads)).not.toContain("content-type")
    expect(text).toContain("content-type")
  })

  it("hold no secret, wherever it was written", async () => {
    const file = projectWith({ url: `{{env.baseUrl}}/${TOKEN}/down?${TOKEN}=1&key=${TOKEN}`, headers: [{ key: "X-Trace", value: `id ${TOKEN}` }], expectedStatus: 201 }, [], `Ask with ${TOKEN}`)
    const project = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as { workflows: object[] }
    Object.assign(project.workflows[0]!, { variables: { greeting: `hi ${TOKEN}` }, tags: [TOKEN], description: `with ${TOKEN}` })
    fs.writeFileSync(path.join(dir, file), JSON.stringify(project))
    expect((await run([file, ...withUrl()])).stderr).toBe("")
    const { runs, workflows, text } = open()
    expect(runs[0]!.steps[0]).toMatchObject({ name: "Ask with <SECRET>", path: "/<SECRET>/down", queryNames: ["key"], queryNamesHidden: 1 })
    expect(workflows[0]).toMatchObject({ tags: ["<SECRET>"], description: "with <SECRET>" })
    for (const form of [TOKEN, encodeURIComponent(TOKEN), Buffer.from(TOKEN).toString("base64")]) expect(text).not.toContain(form)
  })

  it("name the calling run of one that was stopped, also when its step never got to record it", async () => {
    const stop = new AbortController()
    onRequest = () => stop.abort()
    const file = projectWith({ url: "{{env.baseUrl}}/hang" }, [oneStep("wf_call", { type: "workflow", config: { targetWorkflowId: "wf_health" } })])
    await run([file, "--workflow", "wf_call", ...withUrl()], {}, stop.signal)
    const [top, called] = open().runs
    expect([top!.status, called!.status]).toEqual(["cancelled", "cancelled"])
    expect(called!.calledBy).toMatchObject({ runId: top!.runId })
  })
})

describe("the films of a bundle", () => {
  it("tell each run and each project run, with the steps that did not run and the values compared", async () => {
    await run([projectWith({ url: "{{env.baseUrl}}/down" }), ...withUrl()])
    const { report, films } = open()
    const [one, project] = films
    expect(one).toMatchObject({ id: report.runIds[0], title: "Health check", project: null, versionKept: true, status: "failed" })
    expect(one!.steps.flatMap((step) => step.checks).filter((check) => check.outcome === "failed")).toMatchObject([{ expected: "ok", received: "down" }])
    expect(project).toMatchObject({ id: report.projectRuns[0]!.projectRunId, project: "CLI smoke", parts: [{ name: "Health check", outcome: "failed" }] })
    expect(project!.steps.map((step) => step.caption)).toEqual(one!.steps.map((step) => step.caption))
  })

  it("follow a call, name no environment the CLI made, and leave load runs out", async () => {
    const file = projectWith({}, [oneStep("wf_call", { type: "workflow", config: { targetWorkflowId: "wf_health" } })])
    await run([file, "--workflow", "wf_call", ...withUrl()])
    expect(open().films).toMatchObject([{ environmentName: null, steps: [{ nodeId: "step", type: "http-request" }, { nodeId: "step", type: "assertion" }] }])
    await run([PROJECT, "-w", "Health check", "-n", "2", "-c", "1", ...withUrl()])
    expect(open().films).toEqual([])
  })

  it("never quote a secret, whole or cut, or written as a number", async () => {
    const long = `${"x".repeat(50)}-${"longsecret".repeat(4)}`
    const file = projectWith({ expectedStatus: 200 })
    const project = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as { workflows: { nodes: NodeJson[] }[] }
    const rule = { source: "prev", path: "response.body.status", operator: "equals" }
    project.workflows[0]!.nodes.find((node) => node.type === "assertion")!.config = { assertions: [{ ...rule, expectedValue: `is ${long}` }, { ...rule, expectedValue: 48213377 }] }
    fs.writeFileSync(path.join(dir, file), JSON.stringify(project))
    await run([file, ...withUrl()], { APIWEAVE_SECRET_LONG: long, APIWEAVE_SECRET_PIN: "48213377" })
    const { text } = open()
    expect(text).not.toContain("xxxxxxxx")
    expect(text).not.toContain("48213377")
  })
})

describe("the evidence of a bundle", () => {
  const large = (): string => projectWith({ url: "{{env.baseUrl}}/large" })

  it("holds what was asked and answered, and a long text once, as a file of its own", async () => {
    await run([large(), "-n", "2", ...withUrl()])
    const { evidence, blobs, runs } = open()
    expect(evidence.size).toBe(2)
    const step = evidence.get(runs[0]!.runId)![runs[0]!.steps[0]!.nodeId]!
    expect(step.request).toMatchObject({ method: "GET", url: `${baseUrl}/large`, headers: { Authorization: "<SECRET>" } })
    expect(step.response).toMatchObject({ statusCode: 200 })
    expect(step.response).not.toHaveProperty("body")
    expect(step.secretRefs).toEqual(["API_TOKEN"])
    expect(blobs.size).toBe(1)
    const body = blobs.get(step.responseBody!.blob)!
    expect(step.responseBody).toMatchObject({ size: body.length, truncated: false })
    expect(body.toString("utf8")).toContain("Bearer <SECRET> aaaa")
  })

  it("holds the headers and body that were sent, which the report files do not", async () => {
    const body = `{"note":"SENTBODY","token":"{{secrets.API_TOKEN}}","password":"TYPEDPASSWORD","fill":"${"b".repeat(20_000)}"}`
    const file = projectWith({ method: "POST", bodyType: "raw", headers: [{ key: "X-Trace", value: "SENTHEADER" }], body, url: "{{env.baseUrl}}/down", expectedStatus: 500 })
    await run([file, "-r", "junit,html", ...withUrl()])
    const { evidence, blobs, films, report, runs, text } = open()
    const step = evidence.get(runs[0]!.runId)![runs[0]!.steps[0]!.nodeId]!
    expect(step.request).toMatchObject({ method: "POST", headers: { "X-Trace": "SENTHEADER" } })
    expect(step.request).not.toHaveProperty("body")
    expect(blobs.get(step.requestBody!.blob)!.toString("utf8")).toContain(`{"note":"SENTBODY","token":"<SECRET>"`)
    expect(text).not.toContain(TOKEN)
    // Typed into the step, and hidden by its name, in the workflow and in what was sent.
    expect(text).not.toContain("TYPEDPASSWORD")
    // A reader takes a file a newer writer added fields to.
    const later = { ...step, later: 1, request: { ...(step.request as object), later: 1 } }
    expect(RunBundleEvidenceSchema.parse({ step: later })["step"]).not.toHaveProperty("later")
    expect(RunBundleFilmSchema.parse({ ...films[0]!, later: 1 })).toEqual(films[0])
    // What is made to be passed on: the report files and the films.
    const passedOn = [JSON.stringify([films, report, runs]), ...["apiweave-report.xml", "apiweave-report.html"].map((name) => fs.readFileSync(path.join(dir, name), "utf8"))]
    for (const part of passedOn) expect(part).not.toMatch(/SENTHEADER|SENTBODY/)
  })

  it("says when a sent body is too long to be all there", async () => {
    await run([projectWith({ method: "POST", bodyType: "raw", body: "b".repeat(1_100_000), url: "{{env.baseUrl}}/down" }), ...withUrl()])
    const { evidence, runs } = open()
    expect(evidence.get(runs[0]!.runId)![runs[0]!.steps[0]!.nodeId]!.requestBody).toMatchObject({ truncated: true, size: 1024 * 1024 })
  })

  it("keeps a file's size a number, also when a secret reads like it", async () => {
    const upload = path.join(dir, "upload.txt")
    fs.writeFileSync(upload, "x".repeat(4321))
    const file = projectWith({ method: "POST", bodyType: "form-data", url: "{{env.baseUrl}}/down", headers: [{ key: "X-Pin", value: "{{secrets.PIN}}" }], formDataEntries: [{ key: "upload", type: "file", value: upload, active: true }] })
    await run([file, ...withUrl()], { APIWEAVE_SECRET_PIN: "4321" })
    const { evidence, runs } = open()
    expect(evidence.get(runs[0]!.runId)![runs[0]!.steps[0]!.nodeId]!.request).toMatchObject({ body: [{ name: "upload", sizeBytes: 4321 }] })
  })

  it("names the cookies a response sets and hides their values, which history and checks still have", async () => {
    const project = JSON.parse(fs.readFileSync(path.join(dir, projectWith({ url: "{{env.baseUrl}}/cookies" })), "utf8")) as { workflows: { nodes: NodeJson[] }[] }
    project.workflows[0]!.nodes.find((node) => node.type === "assertion")!.config = {
      assertions: [{ source: "cookies", path: "session", operator: "exists" }, { source: "headers", path: "set-cookie", operator: "equals", expectedValue: "nothing" }],
    }
    fs.writeFileSync(path.join(dir, "changed.aweproject"), JSON.stringify(project))
    await run(["changed.aweproject", "-w", "Health check", ...withUrl()])
    const { evidence, runs, text } = open()

    expect(evidence.get(runs[0]!.runId)![runs[0]!.steps[0]!.nodeId]!.response).toMatchObject({
      headers: { "set-cookie": "session=<SECRET>; Path=/; HttpOnly\ntheme=<SECRET>; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/\nold=; Max-Age=0" },
    })
    expect(text).not.toContain("SENTCOOKIE")
  })

  it.each([
    ["a quoted value", `a="xyz"; Path=/`, "a=<SECRET>; Path=/"],
    ["values that are already empty", `a=; Path=/\nb=""`, `a=; Path=/\nb=""`],
    ["two cookies joined with a comma", "a=1; Path=/, b=2; Path=/", "<SECRET>"],
    ["no name", "justavalue; Path=/", "<SECRET>"],
    ["a quote that does not close", `a="x;y"; Path=/`, "<SECRET>"],
  ])("hides a set-cookie with %s", (_case, line, kept) => {
    const response = { statusCode: 200, headers: { "Set-Cookie": line, "x-other": "a=1" }, trailers: { "SET-COOKIE": line } }
    const result = maskResult({ nodeId: "n", status: "passed", duration: 1, response }, (value) => value)

    expect(result.response).toEqual({ statusCode: 200, headers: { "Set-Cookie": kept, "x-other": "a=1" }, trailers: { "SET-COOKIE": kept } })
  })

  it("is only that of failed runs, and of what they called, when asked for", async () => {
    const call = oneStep("wf_call", { type: "workflow", config: { targetWorkflowId: "wf_health" } })
    Object.assign(call, { nodes: (call as { nodes: NodeJson[] }).nodes.flatMap((node) => (node.nodeId === "end" ? [{ nodeId: "bad", type: "http-request", position: { x: 300, y: 0 }, config: { method: "GET", url: `${baseUrl}/health.json`, expectedStatus: 500 } }, node] : [node])) })
    Object.assign(call, { edges: [["start", "step"], ["step", "bad"], ["bad", "end"]].map(([source, target], index) => ({ edgeId: `e${index}`, source, target })) })
    await run([projectWith({}, [call]), "--bundle-evidence", "failed", ...withUrl()])
    const { manifest, evidence, runs, films } = open()
    expect(manifest.evidence).toBe("failed")
    const kept = runs.filter((one) => evidence.has(one.runId)).map((one) => [one.workflowId, one.status, one.calledBy !== null])
    expect(kept).toEqual([["wf_call", "failed", false], ["wf_health", "completed", true]])
    expect([runs.length, films.length]).toEqual([3, 3])
  })

  it("is not in the file at all when it is not wanted", async () => {
    await run([large(), "--bundle-evidence", "none", ...withUrl()])
    const { manifest, evidence, blobs, films } = open()
    expect([manifest.evidence, evidence.size, blobs.size, films.length]).toEqual(["none", 0, 0, 2])
  })

  it("of a load run is what its first failures sent and got", async () => {
    await run([projectWith({ url: "{{env.baseUrl}}/down", expectedStatus: 500 }), "-w", "Health check", "-n", "2", "-c", "1", ...withUrl()])
    const { report, evidence } = open()
    expect(Object.values(evidence.get(report.loadRunIds[0]!)!)).toMatchObject([{ response: { statusCode: 200, body: { status: "down" } } }])
  })

  it("holds no secret that a server sends back, in any form", async () => {
    const encoded = [TOKEN, encodeURIComponent(TOKEN), Buffer.from(`x${TOKEN}y`).toString("base64"), Buffer.from(TOKEN).toString("base64url")]
    const file = projectWith({ method: "POST", bodyType: "raw", headers: [{ key: "X-Copy", value: "{{secrets.API_TOKEN}}" }], body: encoded.join(" "), url: "{{env.baseUrl}}/echo?copy=1" })
    await run([file, ...withUrl()])
    const { text, runs } = open()
    expect(runs[0]!.steps[0]).toMatchObject({ statusCode: 200, queryNames: ["copy"] })
    expect(text).toContain("echoed:")
    for (const form of [...encoded, Buffer.from(TOKEN).toString("base64").slice(2, -4)]) expect(text).not.toContain(form)
  })

  it.each([
    [["--bundle-evidence", "some"], "must be one of all, failed or none"],
  ])("refuses %j", async (argv, message) => {
    const result = await run([PROJECT, ...argv, ...withUrl()])
    expect([result.code, requests]).toEqual([EXIT_USAGE, 0])
    expect(result.stderr).toContain(message)
  })
})

describe("the workflows of a bundle", () => {
  it("have the same hash whatever --var says, with or without an environment of their own", async () => {
    const repository = path.join(dir, "repo")
    fs.cpSync(REPOSITORY, repository, { recursive: true })
    const orders = path.join(repository, "workflows", "list-orders--wf_orders.json")
    fs.writeFileSync(orders, JSON.stringify({ ...(JSON.parse(fs.readFileSync(orders, "utf8")) as object), selectedEnvironmentId: null }))
    const hashes = async (argv: readonly string[]): Promise<string[]> => {
      expect((await run([repository, "--project", "Shop API", ...argv])).code).toBe(EXIT_PASSED)
      return open().manifest.files.filter((entry) => entry.path.startsWith("workflows/")).map((entry) => entry.sha256)
    }
    const first = await hashes(withUrl())
    expect(first).toHaveLength(2)
    expect(await hashes([...withUrl(), "--var", "other=1"])).toEqual(first)
    expect(open().workflows.map((workflow) => workflow.selectedEnvironmentId === null)).toEqual([false, true])
  })

  it("must have an id that can name a file, which is known before anything is sent", async () => {
    const result = await run([projectWith({}, [oneStep("w".repeat(65), { type: "delay", config: { duration: 1 } })]), ...withUrl()])
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("must have at most 64 letters")
    expect(requests).toBe(0)
  })
})

describe("queryNamesOf", () => {
  const mask = <T,>(value: T): T => (typeof value === "string" ? value.replaceAll("hunter22", "<SECRET>") as T : value)
  const names = (query: string): ReturnType<typeof queryNamesOf> => queryNamesOf(`https://a.example/x${query}`, mask)

  it("lists plain names only once, decoded and sorted, and never a value", () => {
    expect(names("?b=1&filter%5Bname%5D=x&a+c=2&b=3#frag?z=1")).toEqual({ queryNames: ["a c", "b", "filter[name]"], queryNamesHidden: 0 })
    expect(names("")).toEqual({ queryNames: [], queryNamesHidden: 0 })
    expect(names("?")).toEqual({ queryNames: [], queryNamesHidden: 0 })
  })

  it("only counts what may be a token, a person or a secret", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"
    for (const part of ["17", "anna%40example.com=1", "hunter22=1", "x-hunter22=1", "%3CSECRET%3E=1", `${jwt}=1`, "=1", "%E0%A4%A=1", `${"n".repeat(101)}=1`]) {
      expect([part, names(`?ok=1&${part}`)]).toEqual([part, { queryNames: ["ok"], queryNamesHidden: 1 }])
    }
  })

  it("stops at 100 names", () => {
    const result = names(`?${Array.from({ length: 130 }, (_, index) => `n${index}=1`).join("&")}`)
    expect([result.queryNames.length, result.queryNamesHidden]).toEqual([100, 30])
  })
})
