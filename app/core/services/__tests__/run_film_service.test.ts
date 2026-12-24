import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { RunFilmStep } from "@shared/types/RunFilmStep"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { RunFilmService } from "../run_film_service"
import { RunService } from "../run_service"
import { ScopeResolver } from "../scope_resolver"

let db: InitializedDatabase
let workflows: WorkflowRepository
let runs: RunRepository
let collections: CollectionRepository
let projectRuns: ProjectRunRepository
let service: RunFilmService
let workspaceId: string
let environmentId: string

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  const workspaces = new WorkspaceRepository(db.kvStore)
  const environments = new EnvironmentRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  collections = new CollectionRepository(db.kvStore)
  projectRuns = new ProjectRunRepository(db.kvStore)
  service = new RunFilmService({
    runs: new RunService(runs, scopeResolver),
    workflows,
    environments,
    collections,
    // `ProjectRunService` owns the workspace check.
    projectRuns: { get: async (_workspaceId, projectRunId) => projectRuns.getById(projectRunId)! },
  })
  workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
  environmentId = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
})

afterEach(() => db.close())

const at = (ms: number): string => new Date(Date.UTC(2026, 11, 24, 10) + ms).toISOString()
const position = { x: 0, y: 0 }

/** start → create → check → pay → end */
function seedCheckout(name = "Checkout"): Workflow {
  return workflows.create({
    workspaceId,
    name,
    nodes: [
      { nodeId: "start", type: "start", position },
      { nodeId: "create", type: "http-request", label: "Create order", position },
      {
        nodeId: "check",
        type: "assertion",
        label: "Check order",
        position,
        config: {
          assertions: [
            { source: "prev", path: "response.body.total", operator: "equals", expectedValue: 42 },
            { source: "prev", path: "response.body.access_token", operator: "equals", expectedValue: "abc" },
          ],
        },
      },
      { nodeId: "pay", type: "http-request", label: "Pay order", position },
      { nodeId: "end", type: "end", position },
    ] as Workflow["nodes"],
    edges: [
      { edgeId: "e1", source: "start", target: "create" },
      { edgeId: "e2", source: "create", target: "check" },
      { edgeId: "e3", source: "check", target: "pay", sourceHandle: "pass" },
      { edgeId: "e4", source: "pay", target: "end" },
    ] as Workflow["edges"],
  })
}

const created: RunResult = {
  nodeId: "create",
  status: "passed",
  duration: 240,
  startedAt: at(0),
  request: { method: "POST", url: "https://user:pw@api.shop.test/orders?signature=QUERYSECRET" },
  response: { statusCode: 201, headers: { "x-internal": "HEADERTEXT" }, body: { total: 41, access_token: "TOKENTEXT", note: "BODYTEXT" } },
}

const rule = (ruleIndex: number, path: string, outcome: "pass" | "fail") =>
  ({
    ruleIndex,
    source: "prev",
    path,
    operator: "equals",
    sourceNodeId: "create",
    expectedState: "literal",
    expectedType: "number",
    actualState: "present",
    actualType: "number",
    outcome,
    reasonCode: outcome === "pass" ? "passed" : "comparison-failed",
  }) as const

function finish(workflow: Workflow, status: "completed" | "failed", results: readonly RunResult[]): string {
  const { runId } = runs.create({ workspaceId, workflowId: workflow.workflowId, selectedEnvironmentId: environmentId, workflowRev: workflow.rev })
  for (const result of results) runs.upsertNodeResult(runId, result)
  runs.updateStatus(runId, status)
  return runId
}

const named = (steps: readonly RunFilmStep[], name: string): RunFilmStep => steps.find((step) => step.name === name)!

describe("RunFilmService", () => {
  it("tells a failed run: what was sent, expected against received, and what was never reached", async () => {
    const runId = finish(seedCheckout(), "failed", [
      created,
      {
        nodeId: "check",
        status: "failed",
        duration: 1,
        startedAt: at(250),
        assertions: [rule(0, "response.body.total", "fail"), rule(1, "response.body.access_token", "fail")],
      },
    ])

    const film = await service.get(workspaceId, runId)

    expect([film.title, film.environmentName, film.status]).toEqual(["Checkout", "staging", "failed"])
    expect(film.steps.map((step) => [step.name, step.outcome])).toEqual([
      ["Create order", "passed"],
      ["Check order", "failed"],
      ["Pay order", "not-run"],
    ])
    expect(film.steps[0]!.caption).toBe("Create order · POST /orders · 201 in 240 ms")
    expect([film.steps[0]!.statusText, film.steps[0]!.attempts]).toEqual(["Created", 1])
    expect(named(film.steps, "Check order").checks[0]).toEqual({ text: "total equals 42", outcome: "failed", expected: "42", received: "41" })
    expect(named(film.steps, "Pay order").note).toBe("Check order failed")
    expect(film.parts[0]!.note).toBe("Check order: total equals 42, received 41")
    // A film leaves the app: no body, header, query, login or token reaches it.
    expect(JSON.stringify(film)).not.toMatch(/BODYTEXT|HEADERTEXT|TOKENTEXT|QUERYSECRET|user:pw/)
  })

  it("reads the version that ran, not the one on the canvas now", async () => {
    const workflow = seedCheckout()
    const runId = finish(workflow, "completed", [created])
    workflows.update(workflow.workflowId, { nodes: workflow.nodes.map((node) => (node.nodeId === "create" ? { ...node, label: "Renamed" } : node)) })

    const film = await service.get(workspaceId, runId)

    expect(film.versionKept).toBe(true)
    expect(film.steps[0]!.name).toBe("Create order")
  })

  it("plays a called workflow's steps as a chapter that points at the calling node", async () => {
    const child = seedCheckout("Order flow")
    const childRunId = finish(child, "completed", [created])
    const parent = workflows.create({
      workspaceId,
      name: "Nightly",
      nodes: [{ nodeId: "call", type: "workflow", label: "Run orders", position }] as Workflow["nodes"],
      edges: [],
    })
    const subWorkflow = { workflowId: child.workflowId, runId: childRunId, status: "passed", nodeCount: 1, failedNodeCount: 0, outputVariableNames: [] } as const
    const runId = finish(parent, "completed", [{ nodeId: "call", status: "passed", duration: 300, startedAt: at(0), subWorkflow: { ...subWorkflow, outputVariableNames: [] } }])

    const [first] = (await service.get(workspaceId, runId)).steps

    expect([first!.name, first!.chapter, first!.nodeId]).toEqual(["Create order", "Order flow", "call"])
  })

  it("tells a project run by workflow: what passed, what failed and why, and what never started", async () => {
    const projectId = collections.create({ workspaceId, name: "Shop" }).collectionId
    const checkout = seedCheckout()
    const passed = finish(checkout, "completed", [created])
    const failed = finish(checkout, "failed", [{ ...created, status: "failed", error: "Connection refused" }])
    const item = { workflowId: checkout.workflowId, continueOnFail: false, durationMs: null }
    const { projectRunId } = projectRuns.create({ projectId, environmentId, items: [] })
    projectRuns.update(projectRunId, "failed", [
      { ...item, workflowName: "Browse", runId: passed, status: "completed" },
      { ...item, workflowName: "Deleted", runId: "gone", status: "completed" },
      { ...item, workflowName: "Pay", runId: failed, status: "failed" },
      { ...item, workflowName: "Refund", runId: null, status: "skipped" },
    ])

    const film = await service.getProject(workspaceId, projectRunId)

    expect([film.project, film.environmentName, film.status]).toEqual(["Shop", "staging", "failed"])
    expect(film.parts.map((part) => [part.name, part.outcome, part.note])).toEqual([
      ["Browse", "passed", "1 step passed"],
      ["Deleted", "passed", "Its run is no longer in the history"],
      ["Pay", "failed", "Create order: Connection refused"],
      ["Refund", "not-run", "An earlier workflow stopped the project run"],
    ])
    expect(film.steps.map((step) => step.part)).toEqual([0, 0, 0, 2, 2, 2])
  })

  it("refuses a run that is still going and a run of another workspace", async () => {
    const workflow = seedCheckout()
    const live = runs.create({ workspaceId, workflowId: workflow.workflowId }).runId
    const done = finish(workflow, "completed", [created])

    await expect(service.get(workspaceId, live)).rejects.toThrow("has not finished")
    await expect(service.get("another-workspace", done)).rejects.toThrow()
  })
})
