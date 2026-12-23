import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
import type { RunIteration } from "@shared/types/RunIteration"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../index"

let db: InitializedDatabase
let runs: RunRepository
let workflows: WorkflowRepository
let workspaceId: string

const minute = (n: number): string => new Date(Date.UTC(2026, 11, 15, 10, n)).toISOString()

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  runs = new RunRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
})

afterEach(() => db.close())

interface SeedRun {
  readonly at: string
  readonly status?: Run["status"]
  readonly environmentId?: string | null
  readonly duration?: number
  readonly iteration?: RunIteration
  readonly workspace?: string
}

function seedRun(workflowId: string, seed: SeedRun): string {
  const { runId } = runs.create({
    workspaceId: seed.workspace ?? workspaceId,
    workflowId,
    selectedEnvironmentId: seed.environmentId ?? null,
    ...(seed.iteration !== undefined ? { iteration: seed.iteration } : {}),
  })
  runs.update(runId, { status: seed.status ?? "completed", duration: seed.duration ?? 100 })
  const completed = new Date(Date.parse(seed.at) + (seed.duration ?? 100)).toISOString()
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [seed.at, seed.at, completed, runId])
  return runId
}

describe("RunRepository.listOperationNodeTimings", () => {
  it("returns newest runs per workflow capped, oldest first, with only timing fields and no bodies or secrets", () => {
    const first = workflows.create({ workspaceId, name: "first" }).workflowId
    const second = workflows.create({ workspaceId, name: "second" }).workflowId
    const ids = [1, 2, 3, 4].map((n) => seedRun(first, { at: minute(n), environmentId: "env-staging", duration: 100 + n }))
    runs.upsertNodeResult(ids[0]!, { nodeId: "old", status: "passed", duration: 11 })
    for (const id of ids.slice(1)) {
      runs.upsertNodeResult(id, {
        nodeId: "login",
        status: "passed",
        duration: 20,
        request: { headers: [{ key: "Authorization", value: "Bearer secret-token" }] },
        response: { statusCode: 200, body: { token: "secret-body" } },
      })
      runs.upsertNodeResult(id, { nodeId: "order", status: "failed", duration: 30, error: "secret-error" })
    }
    const secondRun = seedRun(second, { at: minute(6), environmentId: "env-staging" })
    runs.upsertNodeResult(secondRun, { nodeId: "health", status: "passed", duration: 7 })

    const rows = runs.listOperationNodeTimings(workspaceId, 3, "env-staging")
    expect(rows.map((row) => [row.runId, row.nodeId, row.at])).toEqual([
      [ids[1], "login", minute(2)],
      [ids[1], "order", minute(2)],
      [ids[2], "login", minute(3)],
      [ids[2], "order", minute(3)],
      [ids[3], "login", minute(4)],
      [ids[3], "order", minute(4)],
      [secondRun, "health", minute(6)],
    ])
    expect(rows[0]).toEqual({
      runId: ids[1],
      workflowId: first,
      nodeId: "login",
      status: "passed",
      durationMs: 20,
      environmentId: "env-staging",
      at: minute(2),
    })
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain("secret-token")
    expect(serialized).not.toContain("secret-body")
    expect(serialized).not.toContain("secret-error")
    expect(serialized).not.toContain("request")
    expect(serialized).not.toContain("response")
  })

  it("counts a data-driven run group once, representing it with its failed iteration", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const groupId = "group-1"
    const iterations = [1, 2, 3].map((index) =>
      seedRun(workflowId, {
        at: minute(index),
        environmentId: "env-staging",
        status: index === 2 ? "failed" : "completed",
        iteration: { groupId, index, count: 3 },
      }),
    )
    for (const [index, runId] of iterations.entries()) {
      runs.upsertNodeResult(runId, { nodeId: "login", status: index === 1 ? "failed" : "passed", duration: 10 + index })
    }
    const rows = runs.listOperationNodeTimings(workspaceId, 30, "env-staging")
    expect(rows.map((row) => row.runId)).toEqual([iterations[1]])
    expect(rows[0]).toMatchObject({ nodeId: "login", status: "failed", durationMs: 11, at: minute(2) })
  })

  it("filters by environment and scopes to the workspace", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const staging = seedRun(workflowId, { at: minute(1), environmentId: "env-staging" })
    const dev = seedRun(workflowId, { at: minute(2), environmentId: "env-dev" })
    const noEnv = seedRun(workflowId, { at: minute(3), environmentId: null })
    for (const [runId, duration] of [[staging, 100], [dev, 200], [noEnv, 300]] as const) {
      runs.upsertNodeResult(runId, { nodeId: "login", status: "passed", duration })
    }
    const otherWorkspace = new WorkspaceRepository(db.kvStore).create({ name: "Other", slug: "other" }).workspaceId
    const foreign = seedRun(workflows.create({ workspaceId: otherWorkspace, name: "theirs" }).workflowId, {
      at: minute(4),
      environmentId: "env-staging",
      workspace: otherWorkspace,
    })
    runs.upsertNodeResult(foreign, { nodeId: "login", status: "passed", duration: 999 })

    expect(runs.listOperationNodeTimings(workspaceId, 30, "env-staging").map((row) => row.durationMs)).toEqual([100])
    expect(runs.listOperationNodeTimings(workspaceId, 30, "env-dev").map((row) => row.durationMs)).toEqual([200])
    expect(runs.listOperationNodeTimings(workspaceId, 30).map((row) => row.durationMs)).toEqual([100, 200, 300])
  })
})
