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
import type { WorkflowNode } from "@shared/types/WorkflowNode"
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

function httpNode(nodeId: string, config: Record<string, unknown>): WorkflowNode {
  return { nodeId, type: "http-request", position: { x: 0, y: 0 }, config } as WorkflowNode
}

function seedRun(workspaceId: string, workflowId: string, at: string, environmentId: string | null): string {
  const { runId } = runs.create({ workspaceId, workflowId, selectedEnvironmentId: environmentId, startedBy: { kind: "user" } })
  runs.update(runId, { status: "completed", duration: 100 })
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [
    at,
    at,
    new Date(Date.parse(at) + 100).toISOString(),
    runId,
  ])
  return runId
}

describe("runs.operations", () => {
  it("returns per-operation callers, latency slots, pace and counts through the typed read with no bodies or secrets", async () => {
    const workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const orders = workflows.create({
      workspaceId,
      name: "Orders",
      nodes: [
        httpNode("login", { method: "GET", url: "{{env.BASE_URL}}/users/{{variables.id}}" }),
        httpNode("order", {
          method: "POST",
          url: "https://api.shop.test/orders",
          openapiMeta: { source: "openapi", method: "POST", path: "/orders", operationId: null, fingerprint: "f" },
        }),
      ],
    }).workflowId
    const notifications = workflows.create({
      workspaceId,
      name: "Notifications",
      nodes: [httpNode("user", { method: "GET", url: "https://other.test/users/{{id}}" })],
    }).workflowId

    const first = seedRun(workspaceId, orders, minutesAgo(40), staging)
    runs.upsertNodeResult(first, {
      nodeId: "login",
      status: "passed",
      duration: 120,
      request: { headers: [{ key: "Authorization", value: "Bearer handler-secret" }] },
      response: { statusCode: 200, body: { token: "handler-secret-body" } },
    })
    runs.upsertNodeResult(first, { nodeId: "order", status: "failed", duration: 80, error: "secret-error" })
    const second = seedRun(workspaceId, notifications, minutesAgo(20), staging)
    runs.upsertNodeResult(second, { nodeId: "user", status: "passed", duration: 60 })

    const report = await ok<{
      workspaceId: string
      environmentId: string | null
      operations: {
        label: string
        workflows: { workflowId: string; name: string; nodeIds: string[] }[]
        calls: number
        failures: number
        latency: { at: string; medianMs: number; count: number }[]
      }[]
    }>("runs", "operations", { workspaceId })

    expect(report).toMatchObject({ workspaceId, environmentId: staging })
    expect(report.operations.map((operation) => operation.label)).toEqual(["GET /users/{id}", "POST /orders"])
    const users = report.operations.find((operation) => operation.label === "GET /users/{id}")!
    expect(users.workflows).toEqual([
      { workflowId: notifications, name: "Notifications", nodeIds: ["user"] },
      { workflowId: orders, name: "Orders", nodeIds: ["login"] },
    ])
    expect(users).toMatchObject({ calls: 2, failures: 0 })
    expect(report.operations.find((operation) => operation.label === "POST /orders")).toMatchObject({ calls: 1, failures: 1 })
    expect(users.latency).toHaveLength(1)

    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain("handler-secret")
    expect(serialized).not.toContain("secret-error")
    expect(serialized).not.toContain("response")
    expect(serialized).not.toContain("request")
  })

  it("validates its input shape and isolates environments and workspaces", async () => {
    const workspaceId = workspaces.create({ name: "Mine", slug: "mine" }).workspaceId
    const otherWorkspaceId = workspaces.create({ name: "Other", slug: "other" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const foreignEnv = environments.create({ workspaceId: otherWorkspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({
      workspaceId,
      name: "Orders",
      nodes: [httpNode("login", { method: "GET", url: "https://api.test/users" })],
    }).workflowId
    const runId = seedRun(workspaceId, workflowId, minutesAgo(10), staging)
    runs.upsertNodeResult(runId, { nodeId: "login", status: "passed", duration: 50 })
    const otherWorkflowId = workflows.create({
      workspaceId: otherWorkspaceId,
      name: "Other",
      nodes: [httpNode("other", { method: "POST", url: "https://api.test/other" })],
    }).workflowId
    const otherRun = seedRun(otherWorkspaceId, otherWorkflowId, minutesAgo(5), foreignEnv)
    runs.upsertNodeResult(otherRun, { nodeId: "other", status: "passed", duration: 70 })

    for (const payload of [
      { workspaceId, runsPerWorkflow: 31 },
      { workspaceId, runsPerWorkflow: 0 },
      { workspaceId, environmentId: "" },
      { workspaceId, extra: true },
      {},
    ]) {
      const res = await router.dispatch({ domain: "runs", action: "operations", payload })
      expect(res, JSON.stringify(payload)).toMatchObject({ ok: false, error: { code: "validation" } })
    }
    for (const payload of [
      { workspaceId, environmentId: foreignEnv },
      { workspaceId: "missing" },
    ]) {
      const res = await router.dispatch({ domain: "runs", action: "operations", payload })
      expect(res, JSON.stringify(payload)).toMatchObject({ ok: false, error: { code: "not_found" } })
    }
    const mine = await ok<{ environmentId: string | null; operations: { label: string }[] }>("runs", "operations", {
      workspaceId,
      environmentId: staging,
    })
    expect(mine).toMatchObject({ workspaceId, environmentId: staging })
    expect(mine.operations.map((operation) => operation.label)).toEqual(["GET /users"])
    const theirs = await ok<{ operations: { label: string }[] }>("runs", "operations", {
      workspaceId: otherWorkspaceId,
      environmentId: foreignEnv,
    })
    expect(theirs.operations.map((operation) => operation.label)).toEqual(["POST /other"])
    await expect(
      ok<{ environmentId: string | null }>("runs", "operations", { workspaceId, environmentId: null }),
    ).resolves.toMatchObject({ environmentId: null })
  })
})

describe("runs.overview workflowIds", () => {
  it("reads just the named workflows, and bounds the list", async () => {
    const workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
    const first = workflows.create({ workspaceId, name: "First" }).workflowId
    const second = workflows.create({ workspaceId, name: "Second" }).workflowId
    seedRun(workspaceId, first, minutesAgo(5), null)
    seedRun(workspaceId, second, minutesAgo(6), null)

    const scoped = await ok<{ groups: { workflows: { workflowId: string }[] }[] }>("runs", "overview", {
      workspaceId,
      environmentId: null,
      workflowIds: [second],
    })
    expect(scoped.groups.flatMap((group) => group.workflows.map((workflow) => workflow.workflowId))).toEqual([second])

    const invalid = async (workflowIds: unknown) =>
      (await router.dispatch({ domain: "runs", action: "overview", payload: { workspaceId, workflowIds } })).ok
    expect(await invalid([])).toBe(false)
    expect(await invalid([""])).toBe(false)
    expect(await invalid(Array.from({ length: 51 }, (_, index) => `wf-${index}`))).toBe(false)
    expect(await invalid(Array.from({ length: 50 }, (_, index) => `wf-${index}`))).toBe(true)
  })
})
