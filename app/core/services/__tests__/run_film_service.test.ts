import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { RunFilmStep } from "@shared/types/RunFilmStep"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { callAddsStep, isStep, requireVideo, RunFilmService, runEnding, whyNotRun } from "../run_film_service"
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

function finish(
  workflow: Workflow,
  status: "completed" | "failed" | "cancelled" | "interrupted",
  results: readonly RunResult[],
  rerun: { resumeFromRunId?: string; resumeFromNodeIds?: string[] } = {},
): string {
  const { runId } = runs.create({ workspaceId, workflowId: workflow.workflowId, selectedEnvironmentId: environmentId, workflowRev: workflow.rev, ...rerun })
  for (const result of results) runs.upsertNodeResult(runId, result)
  runs.updateStatus(runId, status)
  return runId
}

const named = (steps: readonly RunFilmStep[], name: string): RunFilmStep => steps.find((step) => step.name === name)!

describe("the decisions of a film", () => {
  it.each([
    ["a finished run", "completed", undefined, true],
    ["a waiting run", "pending", undefined, false],
    ["a running run", "running", undefined, false],
    ["a load run", "completed", { index: 0, count: 2, load: true }, false],
  ] as const)("gives %s a video or not", (_case, status, iteration, watchable) => {
    const asked = (): void => requireVideo({ status, iteration })

    if (watchable) expect(asked).not.toThrow()
    else expect(asked).toThrow()
  })

  const failedStep = { name: "Check", note: "It broke", checks: [] } as unknown as RunFilmStep
  it.each([
    ["completed", undefined, null, { outcome: "passed", note: null }],
    ["failed", failedStep, null, { outcome: "failed", note: "Check: It broke" }],
    ["failed", undefined, "No start", { outcome: "failed", note: "No start" }],
    ["cancelled", undefined, "No start", { outcome: "not-run", note: "No start", noteCode: "cancelled" }],
    ["interrupted", failedStep, null, { outcome: "not-run", note: "Check: It broke", noteCode: "interrupted" }],
  ] as const)("ends a %s run", (status, failed, note, part) => {
    expect(runEnding({ status, failureMessage: "No start", error: null }, failed)).toEqual({ note, part })
  })

  it.each([
    ["no node", undefined, true],
    ["a request", "http-request", true],
    ["the start", "start", false],
    ["the end", "end", false],
    ["a note on the canvas", "note", false],
  ])("counts %s as a step or not", (_case, type, step) => {
    expect(isStep(type === undefined ? undefined : ({ nodeId: "n", type, position } as WorkflowNode))).toBe(step)
  })

  it.each([
    ["no called step is shown", "passed", [], true],
    ["the call passed", "passed", ["passed"], false],
    ["a called step says why it failed", "failed", ["failed"], false],
    ["it failed for a reason of its own", "failed", ["passed"], true],
  ] as const)("adds the call itself as a step when %s, or not", (_case, status, outcomes, adds) => {
    expect(callAddsStep(status, outcomes.map((outcome) => ({ outcome })))).toBe(adds)
  })

  it.each([
    ["failed", "completed", "run", undefined],
    ["failed", "failed", "run", undefined],
    ["cancelled", "cancelled", "run", "cancelled"],
    ["interrupted", "interrupted", null, "interrupted"],
    ["failed", "failed", null, undefined],
    ["cancelled", "skipped", null, "cancelled"],
    ["interrupted", "skipped", null, "interrupted"],
    ["failed", "skipped", null, "earlier-failure"],
  ] as const)("says why a workflow of a %s project run, itself %s with run %s, did not run", (project, status, runId, noteCode) => {
    const why = whyNotRun(project, { status, runId })

    expect(why?.noteCode).toBe(noteCode)
    expect(why === undefined).toBe(runId !== null && status !== "cancelled" && status !== "interrupted")
  })
})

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
    expect(named(film.steps, "Check order").checks[0]).toEqual({ text: "total equals 42", outcome: "failed", expected: "42", received: "41", ruleIndex: 0, sourceStepId: `${runId}:create` })
    expect(film.steps[0]!.id).toBe(`${runId}:create`)
    expect([named(film.steps, "Pay order").note, named(film.steps, "Pay order").noteCode]).toEqual(["Check order failed", "earlier-failure"])
    expect(film.parts[0]!.note).toBe("Check order: total equals 42, received 41")
    // A film leaves the app: no body, header, query, login or token reaches it.
    expect(JSON.stringify(film)).not.toMatch(/BODYTEXT|HEADERTEXT|TOKENTEXT|QUERYSECRET|user:pw/)
  })

  it("names no source for a check unless it is one step that ran", async () => {
    const unnamed = { sourceNodeId: null, outcome: "fail" } as const
    const runId = finish(seedCheckout(), "failed", [
      created,
      {
        nodeId: "check",
        status: "failed",
        duration: 1,
        assertions: [
          { ...rule(0, "total", "fail"), ...unnamed, source: "variables", reasonCode: "comparison-failed" },
          { ...rule(1, "response.body.total", "fail"), ...unnamed, actualState: "ambiguous-source", reasonCode: "ambiguous-source" },
          // As a run stored before rules recorded their source reads.
          { ...rule(2, "", "fail"), ...unnamed, actualState: "not-evaluated", reasonCode: "legacy-result" },
          { ...rule(3, "response.body.total", "fail"), sourceNodeId: "pay" },
        ],
      },
    ])

    const { checks } = named((await service.get(workspaceId, runId)).steps, "Check order")

    expect(checks.map((check) => [check.ruleIndex, check.sourceStepId])).toEqual([[0, undefined], [1, undefined], [2, undefined], [3, undefined]])
  })

  it("gives each reason a workflow did not reach a step its own code", async () => {
    const workflow = seedCheckout()
    const codes = async (status: "completed" | "cancelled" | "interrupted", rerun?: Parameters<typeof finish>[3]): Promise<unknown[]> => {
      const film = await service.get(workspaceId, finish(workflow, status, [created], rerun))
      return [film.parts[0]!.noteCode, ...new Set(film.steps.filter((step) => step.outcome === "not-run").map((step) => step.noteCode))]
    }

    expect(await codes("completed")).toEqual([undefined, "not-on-path"])
    expect(await codes("completed", { resumeFromRunId: "earlier", resumeFromNodeIds: ["create"] })).toEqual([undefined, "not-on-path"])
    expect(await codes("completed", { resumeFromRunId: "earlier", resumeFromNodeIds: ["pay"] })).toEqual([undefined, "not-in-rerun", "not-on-path"])
    expect(await codes("cancelled")).toEqual(["cancelled", "cancelled"])
    expect(await codes("interrupted")).toEqual(["interrupted", "interrupted"])
  })

  it("reads the version that ran, not the one on the canvas now", async () => {
    const workflow = seedCheckout()
    const runId = finish(workflow, "completed", [created])
    workflows.update(workflow.workflowId, { nodes: workflow.nodes.map((node) => (node.nodeId === "create" ? { ...node, label: "Renamed" } : node)) })

    const film = await service.get(workspaceId, runId)

    expect(film.versionKept).toBe(true)
    expect(film.steps[0]!.name).toBe("Create order")
  })

  it("plays a called workflow's steps, each pointing at the calling node", async () => {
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

    expect([first!.name, first!.nodeId]).toEqual(["Create order", "call"])
  })

  it("leads a check inside a called workflow to the request of its own call, also two calls down", async () => {
    const child = seedCheckout("Order flow")
    const checked = (): string => finish(child, "failed", [created, { nodeId: "check", status: "failed", duration: 1, startedAt: at(250), assertions: [rule(0, "response.body.total", "fail")] }])
    const caller = (name: string, calls: readonly (readonly [string, string, string])[]): [Workflow, string] => {
      const workflow = workflows.create({
        workspaceId,
        name,
        nodes: calls.map(([nodeId]) => ({ nodeId, type: "workflow", position })) as Workflow["nodes"],
        edges: [],
      })
      const results = calls.map(([nodeId, workflowId, runId], index): RunResult => ({
        nodeId,
        status: "failed",
        duration: 1,
        startedAt: at(index),
        subWorkflow: { workflowId, runId, status: "failed", nodeCount: 1, failedNodeCount: 1, outputVariableNames: [] },
      }))
      return [workflow, finish(workflow, "failed", results)]
    }
    const [one, two] = [checked(), checked()]
    const [middle, middleRunId] = caller("Twice", [["a", child.workflowId, one], ["b", child.workflowId, two]])
    const [, runId] = caller("Nightly", [["all", middle.workflowId, middleRunId]])

    const { steps } = await service.get(workspaceId, runId)

    const sources = steps.flatMap((step) => step.checks.map((check) => check.sourceStepId))
    expect(sources).toEqual([`${one}:create`, `${two}:create`])
    expect(steps.filter((step) => sources.includes(step.id)).map((step) => step.name)).toEqual(["Create order", "Create order"])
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
    expect(film.parts.map((part) => part.noteCode)).toEqual([undefined, undefined, undefined, "earlier-failure"])
  })

  it("codes why a project's workflow did not run or not to its end", async () => {
    const projectId = collections.create({ workspaceId, name: "Shop" }).collectionId
    const workflow = seedCheckout()
    const base = { workflowId: workflow.workflowId, workflowName: "Flow", continueOnFail: false, durationMs: null }
    const codes = async (status: "cancelled" | "interrupted", items: readonly ("cancelled" | "interrupted" | "skipped")[]): Promise<unknown[]> => {
      const { projectRunId } = projectRuns.create({ projectId, environmentId, items: [] })
      projectRuns.update(projectRunId, status, items.map((item) => ({ ...base, runId: null, status: item })))
      return (await service.getProject(workspaceId, projectRunId)).parts.map((part) => part.noteCode)
    }

    expect(await codes("cancelled", ["cancelled", "skipped"])).toEqual(["cancelled", "cancelled"])
    expect(await codes("interrupted", ["interrupted", "skipped"])).toEqual(["interrupted", "interrupted"])
  })

  it("refuses a run that is still going and a run of another workspace", async () => {
    const workflow = seedCheckout()
    const live = runs.create({ workspaceId, workflowId: workflow.workflowId }).runId
    const done = finish(workflow, "completed", [created])

    await expect(service.get(workspaceId, live)).rejects.toThrow("has not finished")
    await expect(service.get("another-workspace", done)).rejects.toThrow()
  })
})
