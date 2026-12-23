import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, runCli } from "../../cli/cli"
import { initDatabase, type InitializedDatabase } from "../../db"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { RunService } from "../../services/run_service"
import { ScopeResolver } from "../../services/scope_resolver"
import { WorkflowAnalysisService } from "../../services/workflow_analysis_service"
import { WorkflowService } from "../../services/workflow_service"
import { DynamicFunctions } from "../dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { SafeHttp } from "../safe_http"
import { resolveWorkflowBrowser } from "@shared/browser/resolve_workflow_browser"
import { calledBrowserSources } from "@shared/browser/workflow_browser_sources"
import { reachableWorkflows } from "../reachable_workflows"
import { RunScheduler } from "../scheduler"

let server: http.Server
let base = ""
let hits: string[] = []
let db: InitializedDatabase
let workflows: WorkflowRepository
let runs: RunRepository
let workspaceId: string
let scheduler: RunScheduler
const dirs: string[] = []

beforeAll(async () => {
  server = http.createServer((request, response) => {
    hits.push(request.url ?? "")
    response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Hit</title><p>hit</p>")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  hits = []
  db = initDatabase({ databasePath: ":memory:" })
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  scheduler = new RunScheduler({ runs, workflows, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng })
})

afterEach(() => {
  db.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const node = (nodeId: string, type: string, config?: Record<string, unknown>): WorkflowNode =>
  ({ nodeId, type, position: { x: 0, y: 0 }, ...(config ? { config } : {}) }) as WorkflowNode
const edge = (source: string, target: string): WorkflowEdge => ({ edgeId: `${source}-${target}`, source, target })
const browserWorkflow = (...nodes: WorkflowNode[]) => {
  const graph = [node("start", "start"), ...nodes, node("end", "end")]
  return { nodes: graph, edges: graph.slice(1).map((next, index) => edge(graph[index]!.nodeId, next.nodeId)) }
}
const navigate = (nodeId: string): WorkflowNode => node(nodeId, "browser", { action: "navigate", url: `${base}/hit` })

async function run(workflowId: string): Promise<{ readonly status: string; readonly errors: readonly string[] }> {
  const runId = scheduler.enqueue({ workspaceId, workflowId })
  await scheduler.whenFinished(runId)
  const stored = runs.getById(runId)!
  return {
    status: stored.status,
    errors: stored.results.flatMap((result) => (result.error === undefined ? [] : [result.error])),
  }
}

function writeWorkflowFile(browser: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-browser-settings-"))
  dirs.push(dir)
  const file = path.join(dir, "workflow.json")
  const graph = browserWorkflow(navigate("open"))
  fs.writeFileSync(file, JSON.stringify({
    workflow: {
      workflowId: "wf_refusal",
      name: "Root",
      nodes: graph.nodes,
      edges: graph.edges,
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
      browser,
    },
  }))
  return file
}

async function runCliFile(file: string): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(["run", file], {
    cwd: path.dirname(file),
    env: {},
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
  })
  return { code, stdout, stderr }
}

describe("browser settings refusal", () => {
  it("refuses an unsupported setting before the first step and stores the message", async () => {
    const workflow = workflows.create({
      workspaceId,
      name: "Root",
      ...browserWorkflow(navigate("open")),
      browser: { locale: "xx-YY" },
    })

    const result = await run(workflow.workflowId)

    expect(result.status).toBe("failed")
    expect(hits).toEqual([])
    expect(result.errors).toContain(
      'Browser step: the workflow "Root" sets the language "xx-YY", which is not supported on this machine. Change it in Browser for this workflow.',
    )
  })

  it("refuses a conflict between called workflows before the first step and stores the message", async () => {
    const first = workflows.create({
      workspaceId,
      name: "A",
      ...browserWorkflow(navigate("a-open")),
      browser: { locale: "fr-FR" },
    })
    const second = workflows.create({
      workspaceId,
      name: "B",
      ...browserWorkflow(navigate("b-open")),
      browser: { locale: "en-US" },
    })
    const root = workflows.create({
      workspaceId,
      name: "Root",
      ...browserWorkflow(
        node("call-a", "workflow", { targetWorkflowId: first.workflowId }),
        node("call-b", "workflow", { targetWorkflowId: second.workflowId }),
      ),
    })

    const result = await run(root.workflowId)

    expect(result.status).toBe("failed")
    expect(hits).toEqual([])
    expect(result.errors).toContain(
      'Browser step: the called workflows "A" (fr-FR) and "B" (en-US) need different languages, but a run has one browser. Set the language on "Root".',
    )
  })

  it("refuses und with the unsupported message instead of crashing", async () => {
    const workflow = workflows.create({
      workspaceId,
      name: "Root",
      ...browserWorkflow(navigate("open")),
      browser: { locale: "und" },
    })

    const result = await run(workflow.workflowId)

    expect(result.status).toBe("failed")
    expect(hits).toEqual([])
    expect(result.errors).toContain(
      'Browser step: the workflow "Root" sets the language "und", which is not supported on this machine. Change it in Browser for this workflow.',
    )
  })

  it("counts a middle workflow's settings for the run and the analyzer", async () => {
    const login = workflows.create({
      workspaceId,
      name: "Login",
      ...browserWorkflow(navigate("login-open")),
      browser: { locale: "en-US" },
    })
    const middle = workflows.create({
      workspaceId,
      name: "Middle",
      ...browserWorkflow(node("call-login", "workflow", { targetWorkflowId: login.workflowId })),
      browser: { locale: "fr-FR" },
    })
    const root = workflows.create({
      workspaceId,
      name: "Root",
      ...browserWorkflow(node("call-middle", "workflow", { targetWorkflowId: middle.workflowId })),
    })

    const result = await run(root.workflowId)

    expect(result.status).toBe("failed")
    expect(hits).toEqual([])
    expect(result.errors).toContain(
      'Browser step: the called workflows "Middle" (fr-FR) and "Login" (en-US) need different languages, but a run has one browser. Set the language on "Root".',
    )

    const scopeResolver = new ScopeResolver({
      workspaceExists: (id) => id === workspaceId,
      environmentExists: () => false,
    })
    const analysis = new WorkflowAnalysisService(
      new WorkflowService(workflows, scopeResolver),
      new RunService(runs, scopeResolver),
    )
    const diagnosis = await analysis.diagnose(workspaceId, root.workflowId)
    expect(diagnosis.diagnostics.find((item) => item.code === "browser_settings_conflict")).toMatchObject({
      severity: "error",
      message: 'the called workflows "Middle" (fr-FR) and "Login" (en-US) need different languages, but a run has one browser. Set the language on "Root".',
    })
  })

  it("ignores HTTP-only called workflows' settings in the run and the analyzer, cycles included", async () => {
    const httpOnly = (name: string, browser?: { locale: string }) =>
      workflows.create({
        workspaceId,
        name,
        ...browserWorkflow(node("h", "http-request", { method: "GET", url: `${base}/api` })),
        ...(browser !== undefined ? { browser } : {}),
      })
    const a = httpOnly("API A", { locale: "fr-FR" })
    const b = httpOnly("API B", { locale: "en-US" })
    const bad = httpOnly("API bad", { locale: "xx-YY" })
    const cycleA = httpOnly("Cycle A", { locale: "fr-FR" })
    const cycleB = workflows.create({
      workspaceId,
      name: "Cycle B",
      ...browserWorkflow(node("call-a", "workflow", { targetWorkflowId: cycleA.workflowId })),
      browser: { locale: "fr-FR" },
    })
    const cycleGraph = browserWorkflow(node("call-b", "workflow", { targetWorkflowId: cycleB.workflowId }))
    workflows.update(cycleA.workflowId, { nodes: cycleGraph.nodes, edges: cycleGraph.edges })
    const call = (nodeId: string, target: { workflowId: string }) => node(nodeId, "workflow", { targetWorkflowId: target.workflowId })
    const scopeResolver = new ScopeResolver({
      workspaceExists: (id) => id === workspaceId,
      environmentExists: () => false,
    })
    const analysis = new WorkflowAnalysisService(
      new WorkflowService(workflows, scopeResolver),
      new RunService(runs, scopeResolver),
    )
    const cases = [
      { name: "one HTTP-only", nodes: [call("ca", a), navigate("open")], browser: undefined, expected: {} },
      { name: "two HTTP-only disagree", nodes: [call("ca", a), call("cb", b), navigate("open")], browser: undefined, expected: {} },
      { name: "HTTP-only unsupported", nodes: [call("cx", bad), navigate("open")], browser: undefined, expected: {} },
      { name: "root overrides", nodes: [call("ca", a), navigate("open")], browser: { locale: "en-US" }, expected: { locale: "en-US" } },
      { name: "HTTP-only cycle", nodes: [call("cc", cycleA), navigate("open")], browser: undefined, expected: {} },
    ]
    for (const entry of cases) {
      const root = workflows.create({
        workspaceId,
        name: `Root ${entry.name}`,
        ...browserWorkflow(...entry.nodes),
        ...(entry.browser !== undefined ? { browser: entry.browser } : {}),
      })
      const reachable = reachableWorkflows(workflows, root.workflowId, root, workspaceId)
      const resolution = resolveWorkflowBrowser(
        { name: root.name, ...(root.browser !== undefined ? { browser: root.browser } : {}) },
        calledBrowserSources(reachable.workflows, root.workflowId),
      )
      expect(resolution, entry.name).toEqual({ kind: "settings", settings: entry.expected })
      const diagnosis = await analysis.diagnose(workspaceId, root.workflowId)
      expect(diagnosis.diagnostics.filter((item) => item.code.startsWith("browser_settings")), entry.name).toEqual([])
    }
  })

  it("exits 1 from the CLI for an unsupported setting, and 2 for a malformed one", async () => {
    const unsupported = await runCliFile(writeWorkflowFile({ locale: "xx-YY" }))
    expect(unsupported.code).toBe(EXIT_FAILED)
    expect(unsupported.stdout).toContain('the workflow "Root" sets the language "xx-YY"')
    expect(hits).toEqual([])

    const malformed = await runCliFile(writeWorkflowFile({ locale: "fr_FR" }))
    expect(malformed.code).toBe(EXIT_USAGE)
    expect(malformed.stderr).toContain("Use a language tag such as")
    expect(hits).toEqual([])
    expect(EXIT_PASSED).not.toBe(unsupported.code)
  })
})
