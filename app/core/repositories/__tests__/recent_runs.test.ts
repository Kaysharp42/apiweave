import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
import type { RunIteration } from "@shared/types/RunIteration"
import type { RunStartedBy } from "@shared/types/RunStartedBy"
import { CollectionRepository, EnvironmentRepository, ProjectRunRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../index"

let db: InitializedDatabase
let runs: RunRepository
let workflows: WorkflowRepository
let workspaceId: string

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
  readonly startedBy?: RunStartedBy
  readonly iteration?: RunIteration
  readonly failureMessage?: string
  readonly duration?: number
  readonly workspace?: string
}

/** A finished run of `workflowId` that started at `at`. */
function seedRun(workflowId: string, seed: SeedRun): string {
  const { runId } = runs.create({
    workspaceId: seed.workspace ?? workspaceId,
    workflowId,
    selectedEnvironmentId: seed.environmentId ?? null,
    ...(seed.startedBy !== undefined ? { startedBy: seed.startedBy } : {}),
    ...(seed.iteration !== undefined ? { iteration: seed.iteration } : {}),
  })
  runs.update(runId, {
    status: seed.status ?? "completed",
    duration: seed.duration ?? 100,
    ...(seed.failureMessage !== undefined ? { failureMessage: seed.failureMessage } : {}),
  })
  const completed = new Date(Date.parse(seed.at) + (seed.duration ?? 100)).toISOString()
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [seed.at, seed.at, completed, runId])
  return runId
}

const minute = (n: number): string => new Date(Date.UTC(2026, 11, 15, 10, n)).toISOString()

describe("RunRepository — who started a run", () => {
  it("stores startedBy and reads it back on full and summary rows; an old row reads null", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const agentRun = runs.create({ workspaceId, workflowId, startedBy: { kind: "agent", name: "claude-code" } }).runId
    const legacy = runs.create({ workspaceId, workflowId }).runId
    db.kvStore.set("UPDATE runs SET response_metadata_json = '{}' WHERE id = ?", [legacy])

    expect(runs.getById(agentRun)?.startedBy).toEqual({ kind: "agent", name: "claude-code" })
    expect(runs.getById(legacy)?.startedBy).toBeNull()
    const summaries = new Map(runs.listRunSummaries(workspaceId, {}, undefined, 10).items.map((row) => [row.runId, row]))
    expect(summaries.get(agentRun)?.startedBy).toEqual({ kind: "agent", name: "claude-code" })
    expect(summaries.get(legacy)?.startedBy).toBeNull()

    // A whole-row write keeps it.
    runs.update(agentRun, { status: "completed" })
    expect(runs.getById(agentRun)?.startedBy).toEqual({ kind: "agent", name: "claude-code" })
  })
})

describe("RunRepository.listRecentRunsByWorkflow", () => {
  it("returns each workflow's newest runs, capped per workflow, newest first, in its own workspace only", () => {
    const first = workflows.create({ workspaceId, name: "first" }).workflowId
    const second = workflows.create({ workspaceId, name: "second" }).workflowId
    const runIds = [1, 2, 3, 4].map((n) => seedRun(first, { at: minute(n) }))
    const failed = seedRun(second, { at: minute(5), status: "failed", failureMessage: "POST /orders → 500", startedBy: { kind: "user" } })
    const otherWorkspace = new WorkspaceRepository(db.kvStore).create({ name: "Other", slug: "other" }).workspaceId
    seedRun(workflows.create({ workspaceId: otherWorkspace, name: "theirs" }).workflowId, { at: minute(6), workspace: otherWorkspace })

    const rows = runs.listRecentRunsByWorkflow(workspaceId, 3)
    expect(rows.filter((row) => row.workflowId === first).map((row) => row.runId)).toEqual([runIds[3], runIds[2], runIds[1]])
    expect(rows.find((row) => row.workflowId === second)).toMatchObject({
      runId: failed,
      status: "failed",
      failureMessage: "POST /orders → 500",
      startedBy: { kind: "user" },
      startedAt: minute(5),
      duration: 100,
      iterationCount: 1,
    })
    expect(rows).toHaveLength(4)
  })

  it("counts a data-driven run's iterations as one mark: failed when any failed, opening the failed one", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const before = seedRun(workflowId, { at: minute(1) })
    const groupId = "group-1"
    seedRun(workflowId, { at: minute(2), iteration: { groupId, index: 1, count: 3 }, duration: 1000 })
    const failedIteration = seedRun(workflowId, { at: minute(3), status: "failed", iteration: { groupId, index: 2, count: 3 }, duration: 1000 })
    seedRun(workflowId, { at: minute(4), iteration: { groupId, index: 3, count: 3 }, duration: 1000 })

    const rows = runs.listRecentRunsByWorkflow(workspaceId, 30)
    expect(rows.map((row) => row.runId)).toEqual([failedIteration, before])
    expect(rows[0]).toMatchObject({ status: "failed", iterationCount: 3, startedAt: minute(2) })
    // First start to last finish: 10:02:00 → 10:04:01.
    expect(rows[0]?.duration).toBe(2 * 60_000 + 1000)
  })

  it("keeps only runs against the named environment", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const staging = seedRun(workflowId, { at: minute(1), environmentId: "env-staging" })
    seedRun(workflowId, { at: minute(2), environmentId: "env-dev" })
    seedRun(workflowId, { at: minute(3) })

    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, "env-staging").map((row) => row.runId)).toEqual([staging])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30)).toHaveLength(3)
  })
})

describe("RunRepository.countRunsByEnvironment", () => {
  it("counts each environment's runs since a time, most used first, a data-driven run once", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    seedRun(workflowId, { at: minute(1), environmentId: "env-old" })
    for (const index of [1, 2, 3]) {
      seedRun(workflowId, { at: minute(10 + index), environmentId: "env-dev", iteration: { groupId: "g", index, count: 3 } })
    }
    seedRun(workflowId, { at: minute(20), environmentId: "env-staging" })
    seedRun(workflowId, { at: minute(21), environmentId: "env-staging" })
    seedRun(workflowId, { at: minute(22) })

    expect(runs.countRunsByEnvironment(workspaceId, minute(5))).toEqual([
      { environmentId: "env-staging", count: 2 },
      { environmentId: "env-dev", count: 1 },
    ])
  })
})

describe("ProjectRunRepository.listRecentByProjects", () => {
  it("returns each project's newest runs, capped, optionally in one environment", () => {
    const projectRuns = new ProjectRunRepository(db.kvStore)
    const collections = new CollectionRepository(db.kvStore)
    const project = collections.create({ workspaceId, name: "Checkout" }).collectionId
    const other = collections.create({ workspaceId, name: "Admin" }).collectionId
    const envRepo = new EnvironmentRepository(db.kvStore)
    const envA = envRepo.create({ workspaceId, name: "a", variables: {} }).environmentId
    const envB = envRepo.create({ workspaceId, name: "b", variables: {} }).environmentId
    const ids = [envA, envB, envA].map((environmentId, index) => {
      const { projectRunId } = projectRuns.create({ projectId: project, environmentId, items: [] })
      db.kvStore.set("UPDATE project_runs SET startedAt = ? WHERE id = ?", [minute(index), projectRunId])
      return projectRunId
    })
    projectRuns.create({ projectId: other, environmentId: null, items: [] })

    expect(projectRuns.listRecentByProjects([project], 2).map((run) => run.projectRunId)).toEqual([ids[2], ids[1]])
    expect(projectRuns.listRecentByProjects([project], 30, envA).map((run) => run.projectRunId)).toEqual([ids[2], ids[0]])
    expect(projectRuns.listRecentByProjects([project, other], 30)).toHaveLength(4)
    expect(projectRuns.listRecentByProjects([], 30)).toEqual([])
  })
})
