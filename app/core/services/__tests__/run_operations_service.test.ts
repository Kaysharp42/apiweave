import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { NotFoundError } from "../../ipc/errors"
import { RunOverviewService } from "../run_overview_service"
import { ScopeResolver } from "../scope_resolver"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository
let service: RunOverviewService

const NOW = new Date(Date.UTC(2026, 11, 15, 14, 30))
const minutesAgo = (n: number): string => new Date(NOW.getTime() - n * 60_000).toISOString()

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  const collections = new CollectionRepository(db.kvStore)
  const projectRuns = new ProjectRunRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  service = new RunOverviewService({ runs, workflows, collections, projectRuns, environments, scopeResolver, now: () => NOW })
})

afterEach(() => db.close())

function seedRun(
  workspaceId: string,
  workflowId: string,
  seed: { readonly at: string; readonly environmentId: string | null; readonly status?: Run["status"] },
): string {
  const { runId } = runs.create({ workspaceId, workflowId, selectedEnvironmentId: seed.environmentId, startedBy: { kind: "user" } })
  runs.update(runId, { status: seed.status ?? "completed", duration: 100 })
  const completed = new Date(Date.parse(seed.at) + 100).toISOString()
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [seed.at, seed.at, completed, runId])
  return runId
}

function httpNode(nodeId: string, config: Record<string, unknown>): WorkflowNode {
  return { nodeId, type: "http-request", position: { x: 0, y: 0 }, config } as WorkflowNode
}

function seedWorkspace(slug: string) {
  const workspaceId = workspaces.create({ name: slug, slug }).workspaceId
  const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
  const dev = environments.create({ workspaceId, name: "dev", variables: {} }).environmentId
  return { workspaceId, staging, dev }
}

describe("RunOverviewService.operations", () => {
  it("groups node timings by operation, applies environment defaults and scoping, and caps per-workflow runs", async () => {
    const { workspaceId, staging, dev } = seedWorkspace("shop")
    const orders = workflows.create({
      workspaceId,
      name: "Orders",
      nodes: [
        httpNode("login", { method: "GET", url: "{{env.BASE_URL}}/users/{{variables.id}}?x=1" }),
        httpNode("order", {
          method: "POST",
          url: "https://api.shop.test/orders",
          openapiMeta: { source: "openapi", method: "POST", path: "/orders", operationId: "createOrder", fingerprint: "f" },
        }),
      ],
    }).workflowId
    const admin = workflows.create({
      workspaceId,
      name: "Admin",
      nodes: [httpNode("user-check", { method: "GET", url: "https://other.test/users/{{id}}" })],
    }).workflowId
    const other = seedWorkspace("other")
    const foreignWorkflow = workflows.create({
      workspaceId: other.workspaceId,
      name: "Foreign",
      nodes: [httpNode("login", { method: "GET", url: "https://other.test/users" })],
    }).workflowId
    const foreignRun = seedRun(other.workspaceId, foreignWorkflow, { at: minutesAgo(5), environmentId: other.staging })
    runs.upsertNodeResult(foreignRun, { nodeId: "login", status: "passed", duration: 9999 })

    for (const [index, duration] of [100, 120, 140].entries()) {
      const runId = seedRun(workspaceId, orders, { at: minutesAgo(60 - index), environmentId: staging })
      runs.upsertNodeResult(runId, { nodeId: "login", status: "passed", duration })
      runs.upsertNodeResult(runId, { nodeId: "order", status: "passed", duration: duration + 50 })
    }
    const failed = seedRun(workspaceId, orders, { at: minutesAgo(30), environmentId: staging })
    runs.upsertNodeResult(failed, { nodeId: "login", status: "failed", duration: 500 })
    const adminRun = seedRun(workspaceId, admin, { at: minutesAgo(20), environmentId: staging })
    runs.upsertNodeResult(adminRun, { nodeId: "user-check", status: "passed", duration: 160 })
    const devRun = seedRun(workspaceId, orders, { at: minutesAgo(10), environmentId: dev })
    runs.upsertNodeResult(devRun, { nodeId: "login", status: "passed", duration: 900 })

    const defaultReport = await service.operations(workspaceId)
    expect(defaultReport).toMatchObject({ workspaceId, environmentId: staging, defaultEnvironmentId: staging })
    expect(defaultReport.operations.map((operation) => operation.label)).toEqual(["GET /users/{id}", "POST /orders"])
    const users = defaultReport.operations.find((operation) => operation.label === "GET /users/{id}")!
    expect(users.workflows).toEqual([
      { workflowId: admin, name: "Admin", nodeIds: ["user-check"] },
      { workflowId: orders, name: "Orders", nodeIds: ["login"] },
    ])
    expect(users.calls).toBe(5)
    expect(users.failures).toBe(1)
    expect(users.pace).toMatchObject({ usualMs: 130, recentMs: 130, slower: false })
    expect(JSON.stringify(defaultReport)).not.toContain("9999")

    const allReport = await service.operations(workspaceId, { environmentId: null })
    expect(allReport.environmentId).toBeNull()
    // Latest sample is the dev run, so pacing uses dev only while calls cover every environment.
    expect(allReport.operations.find((operation) => operation.label === "GET /users/{id}")?.calls).toBe(6)
    expect(allReport.operations.find((operation) => operation.label === "GET /users/{id}")?.pace).toMatchObject({
      usualMs: null,
      recentMs: 900,
      slower: false,
    })

    const devReport = await service.operations(workspaceId, { environmentId: dev })
    expect(devReport.operations).toHaveLength(1)
    expect(devReport.operations[0]?.label).toBe("GET /users/{id}")
    expect(devReport.operations[0]?.calls).toBe(1)

    const capped = await service.operations(workspaceId, { runsPerWorkflow: 1 })
    expect(capped.operations.find((operation) => operation.label === "GET /users/{id}")?.calls).toBe(2)
  })

  it("rejects an unknown or foreign environment and an unknown workspace", async () => {
    const workspace = seedWorkspace("one")
    const other = seedWorkspace("two")
    await expect(service.operations(workspace.workspaceId, { environmentId: other.staging })).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.operations("missing-workspace")).rejects.toBeInstanceOf(NotFoundError)
  })
})
