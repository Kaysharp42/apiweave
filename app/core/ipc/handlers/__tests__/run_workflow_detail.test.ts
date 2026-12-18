import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  ProjectRunRepository,
  RunRepository,
  SecretRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../../repositories"
import { ScopeResolver, type ScopeExistence } from "../../../services/scope_resolver"
import { WorkspaceService } from "../../../services/workspace_service"
import { CollectionService } from "../../../services/collection_service"
import { WorkflowService } from "../../../services/workflow_service"
import { WorkflowAnalysisService } from "../../../services/workflow_analysis_service"
import { AssertionAuthoringService } from "../../../services/assertion_authoring_service"
import { EnvironmentService } from "../../../services/environment_service"
import { NodePresetService } from "../../../services/node_preset_service"
import { RunService } from "../../../services/run_service"
import { SecretService } from "../../../services/secret_service"
import { ProjectExportService } from "../../../services/project_export_service"
import { ImportService } from "../../../services/import_service"
import { RunOverviewService } from "../../../services/run_overview_service"
import { IpcRouter } from "../../router"
import { registerAllHandlers, type HandlerDeps } from ".."

const NOW = new Date(Date.UTC(2026, 11, 15, 14, 30))
const minutesAgo = (n: number): string => new Date(NOW.getTime() - n * 60_000).toISOString()

let db: InitializedDatabase
let router: IpcRouter
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  const nodePresets = new NodePresetRepository(db.kvStore)
  const collections = new CollectionRepository(db.kvStore)
  const projectRuns = new ProjectRunRepository(db.kvStore)
  const secretStore = new SecretRepository(db.kvStore)
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  const scopeResolver = new ScopeResolver(existence)
  const workflowService = new WorkflowService(workflows, scopeResolver, collections, environments)
  const runService = new RunService(runs, scopeResolver)
  const deps: HandlerDeps = {
    workspaces: new WorkspaceService(workspaces, workflows, scopeResolver),
    collections: new CollectionService(collections, workflows, scopeResolver),
    workflows: workflowService,
    workflowAnalysis: new WorkflowAnalysisService(workflowService, runService),
    assertionAuthoring: new AssertionAuthoringService(workflowService, runService),
    environments: new EnvironmentService(environments, scopeResolver),
    nodePresets: new NodePresetService(nodePresets, scopeResolver),
    runs: runService,
    secrets: new SecretService(secretStore, scopeResolver, environments, new Uint8Array(32)),
    projects: new ProjectExportService(
      collections,
      workflows,
      environments,
      scopeResolver,
      secretStore,
      () => NOW.toISOString(),
    ),
    imports: new ImportService(workflows, environments, collections, scopeResolver),
    runOverview: new RunOverviewService({
      runs,
      workflows,
      collections,
      projectRuns,
      environments,
      scopeResolver,
      now: () => NOW,
    }),
  }
  router = new IpcRouter()
  registerAllHandlers(router, deps)
})

afterEach(() => db.close())

async function ok<T = unknown>(domain: string, action: string, payload?: unknown): Promise<T> {
  const res = await router.dispatch({ domain, action, payload })
  if (!res.ok) throw new Error(`expected ok, got ${JSON.stringify(res.error)}`)
  return res.data as T
}

function seedRun(
  workspaceId: string,
  workflowId: string,
  at: string,
  environmentId: string | null,
  workflowRev: number | null,
): string {
  const { runId } = runs.create({
    workspaceId,
    workflowId,
    selectedEnvironmentId: environmentId,
    startedBy: { kind: "user" },
    ...(workflowRev !== null ? { workflowRev } : {}),
  })
  runs.update(runId, { status: "completed", duration: 100 })
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [
    at,
    at,
    new Date(Date.parse(at) + 100).toISOString(),
    runId,
  ])
  return runId
}

describe("runs.workflowDetail", () => {
  it("returns the expanded workflow through the typed read with edit markers and no bodies or secrets", async () => {
    const workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Orders" }).workflowId
    workflows.update(workflowId, { name: "Orders v2" }, "agent:Claude Code")
    const revision = workflows.revisions.list(workflowId)[0]!
    db.kvStore.set("UPDATE workflow_revisions SET createdAt = ? WHERE id = ?", [minutesAgo(55), revision.revisionId])

    const first = seedRun(workspaceId, workflowId, minutesAgo(60), staging, 1)
    const second = seedRun(workspaceId, workflowId, minutesAgo(40), staging, 2)
    runs.upsertNodeResult(first, {
      nodeId: "login",
      status: "passed",
      duration: 20,
      request: { headers: [{ key: "Authorization", value: "Bearer handler-secret" }] },
      response: { statusCode: 200, body: { token: "handler-secret-body" } },
    })

    const detail = await ok<{
      workflowId: string
      marks: { runId: string }[]
      runs: { runId: string; steps: Record<string, unknown>[] }[]
      editMarkers: Record<string, unknown>[]
    }>("runs", "workflowDetail", { workspaceId, workflowId })

    expect(detail.workflowId).toBe(workflowId)
    expect(detail.marks.map((mark) => mark.runId)).toEqual([first, second])
    expect(detail.runs).toEqual([
      {
        runId: first,
        steps: [{ nodeId: "login", status: "passed", durationMs: 20, order: 0, usualMs: null }],
      },
      { runId: second, steps: [] },
    ])
    expect(detail.editMarkers).toEqual([
      {
        beforeRunId: first,
        afterRunId: second,
        beforeRev: 1,
        afterRev: 2,
        source: "agent:Claude Code",
        at: minutesAgo(55),
        approximate: false,
      },
    ])
    const serialized = JSON.stringify(detail)
    expect(serialized).not.toContain("handler-secret")
    expect(serialized).not.toContain("response")
    expect(serialized).not.toContain("request")
  })

  it("caps at 30 runs and validates its input shape", async () => {
    const workspaceId = workspaces.create({ name: "Cap", slug: "cap" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Order" }).workflowId
    const ids = Array.from({ length: 35 }, (_, index) =>
      seedRun(workspaceId, workflowId, minutesAgo(40 - index), staging, 1),
    )

    const detail = await ok<{ marks: { runId: string }[]; runs: { runId: string }[] }>("runs", "workflowDetail", {
      workspaceId,
      workflowId,
    })
    expect(detail.marks).toHaveLength(30)
    expect(detail.runs).toHaveLength(30)
    expect(detail.marks[0]?.runId).toBe(ids[5])
    expect(detail.marks[29]?.runId).toBe(ids[34])

    for (const payload of [
      { workspaceId, workflowId, runsPerWorkflow: 31 },
      { workspaceId, workflowId, runsPerWorkflow: 0 },
      { workspaceId, workflowId, environmentId: "" },
      { workspaceId, workflowId, extra: true },
      { workspaceId },
    ]) {
      const res = await router.dispatch({ domain: "runs", action: "workflowDetail", payload })
      expect(res, JSON.stringify(payload)).toMatchObject({ ok: false, error: { code: "validation" } })
    }
  })

  it("isolates workspaces, workflows and environments", async () => {
    const workspaceId = workspaces.create({ name: "Mine", slug: "mine" }).workspaceId
    const otherWorkspaceId = workspaces.create({ name: "Other", slug: "other" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const foreignEnv = environments.create({ workspaceId: otherWorkspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Mine" }).workflowId
    const foreignWorkflowId = workflows.create({ workspaceId: otherWorkspaceId, name: "Theirs" }).workflowId

    for (const payload of [
      { workspaceId, workflowId: foreignWorkflowId },
      { workspaceId, workflowId: "missing" },
      { workspaceId, workflowId, environmentId: foreignEnv },
      { workspaceId: "missing", workflowId },
    ]) {
      const res = await router.dispatch({ domain: "runs", action: "workflowDetail", payload })
      expect(res, JSON.stringify(payload)).toMatchObject({ ok: false, error: { code: "not_found" } })
    }
    await expect(ok("runs", "workflowDetail", { workspaceId, workflowId, environmentId: staging })).resolves.toMatchObject({
      workflowId,
      environmentId: staging,
    })
  })
})
