import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
import type { RunIteration } from "@shared/types/RunIteration"
import type { RunStartedBy } from "@shared/types/RunStartedBy"
import { CollectionRepository, EnvironmentRepository, ProjectRunRepository, RunRepository, WorkflowRepository, WorkspaceGitRepository, WorkspaceRepository } from "../index"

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
  it("reads just the broadcast identity for a run iteration", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    const iteration = { groupId: "group", index: 1, count: 2 }
    const runId = seedRun(workflowId, { at: minute(1), iteration })
    expect(runs.getEventIdentity(runId)).toEqual({ runId, workspaceId, workflowId, iteration, startedBy: null })
    expect(runs.getEventIdentity("missing")).toBeUndefined()
  })

  it("carries who started the run in the broadcast identity", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    const startedBy = { kind: "agent", name: "claude-code" } as const
    const runId = seedRun(workflowId, { at: minute(1), startedBy })
    expect(runs.getEventIdentity(runId)?.startedBy).toEqual(startedBy)
  })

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

    const scoped = runs.listRecentRunsByWorkflow(workspaceId, 2, undefined, [first])
    expect(scoped.map((row) => row.runId)).toEqual([runIds[3], runIds[2]])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, ["missing"])).toEqual([])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, [])).toEqual([])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, [first, second]).map((row) => row.runId)).toEqual(
      runs.listRecentRunsByWorkflow(workspaceId, 30).map((row) => row.runId),
    )
  })

  it("reads a scoped set through the per-workflow index, not a scan of the workspace's runs", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    seedRun(workflowId, { at: minute(1) })
    const query = vi.spyOn(db.kvStore, "query")
    runs.listRecentRunsByWorkflow(workspaceId, 30, "env-staging", [workflowId, "other"])
    runs.listPassingDurations(workspaceId, minute(0), 5, "env-staging", [workflowId, "other"])
    const statements = query.mock.calls.map(([sql, params]) => ({ sql, params }))
    expect(statements).toHaveLength(2)
    for (const { sql, params } of statements) {
      const plan = db.kvStore
        .query<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
        .map((row) => row.detail)
        .join(" ")
      expect(plan).toMatch(/SEARCH runs USING INDEX idx_runs_\w+ \(workflow_id=\?\)/)
    }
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

  it("orders and caps single runs and data-driven runs together, newest first", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    seedRun(workflowId, { at: minute(1) })
    const older = seedRun(workflowId, { at: minute(2), status: "failed", failureMessage: "boom" })
    const iteration = seedRun(workflowId, { at: minute(3), iteration: { groupId: "g-1", index: 1, count: 2 }, duration: 500 })
    seedRun(workflowId, { at: minute(4), iteration: { groupId: "g-1", index: 2, count: 2 }, duration: 500 })
    const newest = seedRun(workflowId, { at: minute(5) })

    // The oldest single run falls past the cap; the two iterations are one mark, the newer one.
    const rows = runs.listRecentRunsByWorkflow(workspaceId, 3)
    expect(rows.map((row) => row.runId)).toEqual([newest, expect.not.stringMatching(iteration), older])
    expect(rows[1]).toMatchObject({ status: "completed", iterationCount: 2, startedAt: minute(3) })
    expect(rows[2]).toMatchObject({ status: "failed", failureMessage: "boom", iterationCount: 1 })

    // Pace: the passing single runs at their own durations, the data-driven run once at its elapsed time.
    expect(runs.listPassingDurations(workspaceId, minute(0), 5).map((row) => [row.at, row.durationMs])).toEqual([
      [minute(1), 100],
      [minute(3), 60_000 + 500],
      [minute(5), 100],
    ])
  })

  it("keeps only runs against the named environment", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const staging = seedRun(workflowId, { at: minute(1), environmentId: "env-staging" })
    seedRun(workflowId, { at: minute(2), environmentId: "env-dev" })
    seedRun(workflowId, { at: minute(3) })

    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, "env-staging").map((row) => row.runId)).toEqual([staging])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, "env-staging", [workflowId]).map((row) => row.runId)).toEqual([staging])
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30)).toHaveLength(3)
  })
})

describe("RunRepository.listPassingDurations", () => {
  it("keeps recent passes per environment even outside the baseline window", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    seedRun(workflowId, { at: minute(1), environmentId: "staging" })
    seedRun(workflowId, { at: minute(2), environmentId: "dev" })
    seedRun(workflowId, { at: minute(3), environmentId: "staging", status: "failed" })
    expect(runs.listPassingDurations(workspaceId, minute(10), 1).map((row) => row.environmentId)).toEqual(["staging", "dev"])
  })

  it("returns passing run groups since the window plus each workflow's newest 5, grouped and workspace-scoped", () => {
    const first = workflows.create({ workspaceId, name: "first" }).workflowId
    const second = workflows.create({ workspaceId, name: "second" }).workflowId
    for (const [index, duration] of [111, 222, 333, 444].entries()) {
      seedRun(first, { at: minute(index + 1), duration, environmentId: "env-staging" })
    }
    seedRun(first, { at: minute(5), duration: 555, environmentId: "env-staging" })
    seedRun(first, { at: minute(6), status: "failed", environmentId: "env-staging" })
    seedRun(first, { at: minute(7), status: "running", environmentId: "env-staging" })
    const groupId = "group-1"
    seedRun(first, { at: minute(10), duration: 1000, environmentId: "env-staging", iteration: { groupId, index: 1, count: 3 } })
    seedRun(first, { at: minute(11), duration: 1000, environmentId: "env-staging", iteration: { groupId, index: 2, count: 3 } })
    seedRun(first, { at: minute(12), duration: 1000, environmentId: "env-staging", iteration: { groupId, index: 3, count: 3 } })
    const badGroup = "group-bad"
    seedRun(first, { at: minute(20), duration: 1000, environmentId: "env-staging", iteration: { groupId: badGroup, index: 1, count: 2 } })
    seedRun(first, { at: minute(21), status: "failed", duration: 1000, environmentId: "env-staging", iteration: { groupId: badGroup, index: 2, count: 2 } })

    const early = (seconds: number, duration: number) =>
      seedRun(second, { at: new Date(Date.UTC(2026, 11, 15, 9, 0, seconds)).toISOString(), duration, environmentId: "env-dev" })
    for (let index = 0; index < 7; index += 1) early(index, (index + 1) * 10)
    const otherWorkspace = new WorkspaceRepository(db.kvStore).create({ name: "Other", slug: "other" }).workspaceId
    seedRun(workflows.create({ workspaceId: otherWorkspace, name: "theirs" }).workflowId, {
      at: minute(30),
      environmentId: "env-staging",
      workspace: otherWorkspace,
    })

    const rows = runs.listPassingDurations(workspaceId, minute(5), 5)
    const firstRows = rows.filter((row) => row.workflowId === first)
    expect(firstRows.map((row) => [row.at, row.durationMs, row.environmentId])).toEqual([
      [minute(2), 222, "env-staging"],
      [minute(3), 333, "env-staging"],
      [minute(4), 444, "env-staging"],
      [minute(5), 555, "env-staging"],
      // First start 10:10:00 to last finish 10:12:01, counted once.
      [minute(10), 2 * 60_000 + 1000, "env-staging"],
    ])
    // All 7 passes are older than the window; the newest 5 still come back.
    expect(rows.filter((row) => row.workflowId === second).map((row) => row.durationMs)).toEqual([30, 40, 50, 60, 70])
  })

  it("keeps only runs against the named environment when one is given", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    seedRun(workflowId, { at: minute(10), environmentId: "env-staging", duration: 100 })
    seedRun(workflowId, { at: minute(11), environmentId: "env-dev", duration: 200 })
    seedRun(workflowId, { at: minute(12), environmentId: null, duration: 300 })

    expect(runs.listPassingDurations(workspaceId, minute(5), 5, "env-staging")).toEqual([
      { workflowId, environmentId: "env-staging", at: minute(10), durationMs: 100 },
    ])
    expect(runs.listPassingDurations(workspaceId, minute(5), 5).map((row) => row.environmentId)).toEqual([
      "env-staging",
      "env-dev",
      null,
    ])
  })

  it("reads only the named workflows, each exactly as an unscoped read does", () => {
    const first = workflows.create({ workspaceId, name: "first" }).workflowId
    const second = workflows.create({ workspaceId, name: "second" }).workflowId
    for (let index = 1; index <= 7; index += 1) {
      seedRun(first, { at: minute(index), duration: index * 10 })
      seedRun(second, { at: minute(index), duration: index * 100 })
    }
    const all = runs.listPassingDurations(workspaceId, minute(100), 5)

    const scoped = runs.listPassingDurations(workspaceId, minute(100), 5, undefined, [second])
    expect(scoped).toEqual(all.filter((row) => row.workflowId === second))
    expect(scoped).toHaveLength(5)
    expect(runs.listPassingDurations(workspaceId, minute(100), 5, undefined, [])).toEqual([])
  })
})

describe("RunRepository overview aggregation parity", () => {
  it("recent runs: mixed history, failure-preferred representatives, caps, filters and scope", () => {
    const wf = workflows.create({ workspaceId, name: "wf" }).workflowId
    const plainNoEnv = seedRun(wf, { at: minute(0), environmentId: null })
    const plain1 = seedRun(wf, { at: minute(1), environmentId: "env-a" })
    const g1 = [2, 3, 4].map((n, index) =>
      seedRun(wf, { at: minute(n), environmentId: "env-a", iteration: { groupId: "g1", index: index + 1, count: 3 } }),
    )
    const g2 = [5, 6, 7].map((n, index) =>
      seedRun(wf, {
        at: minute(n),
        status: n === 7 ? "completed" : "failed",
        environmentId: "env-a",
        iteration: { groupId: "g2", index: index + 1, count: 3 },
      }),
    )
    const g3 = [8, 8].map((n, index) =>
      seedRun(wf, {
        at: minute(n),
        status: "failed",
        environmentId: "env-a",
        iteration: { groupId: "g3", index: index + 1, count: 2 },
      }),
    )
    const g4First = seedRun(wf, { at: minute(9), environmentId: "env-a", iteration: { groupId: "g4", index: 1, count: 2 } })
    const g4Live = seedRun(wf, {
      at: minute(10),
      status: "running",
      environmentId: "env-a",
      iteration: { groupId: "g4", index: 2, count: 2 },
    })
    const plainFailed = seedRun(wf, { at: minute(11), status: "failed", failureMessage: "boom", environmentId: "env-b" })
    const tieA = seedRun(wf, { at: minute(12), environmentId: "env-a" })
    const tieB = seedRun(wf, { at: minute(12), environmentId: "env-a" })
    const [tieLow, tieHigh] = [tieA, tieB].sort()
    const [g3Low, g3High] = g3.sort()

    const g2Duration = Date.parse(minute(7)) + 100 - Date.parse(minute(5))
    const g1Duration = Date.parse(minute(4)) + 100 - Date.parse(minute(2))
    const expected = [
      { runId: tieHigh, status: "completed", iterationCount: 1, startedAt: minute(12), duration: 100 },
      { runId: tieLow, status: "completed", iterationCount: 1, startedAt: minute(12), duration: 100 },
      { runId: plainFailed, status: "failed", iterationCount: 1, startedAt: minute(11), duration: 100 },
      { runId: g4Live, status: "running", iterationCount: 2, startedAt: minute(9), duration: null },
      { runId: g3High, status: "failed", iterationCount: 2, startedAt: minute(8), duration: 100 },
      { runId: g2[1], status: "failed", iterationCount: 3, startedAt: minute(5), duration: g2Duration },
      { runId: g1[2], status: "completed", iterationCount: 3, startedAt: minute(2), duration: g1Duration },
      { runId: plain1, status: "completed", iterationCount: 1, startedAt: minute(1), duration: 100 },
      { runId: plainNoEnv, status: "completed", iterationCount: 1, startedAt: minute(0), duration: 100 },
    ]
    expect(g3Low).not.toBe(g3High)
    expect(g4First).not.toBe(g4Live)

    const wfRows = runs.listRecentRunsByWorkflow(workspaceId, 30).filter((row) => row.workflowId === wf)
    expect(wfRows.map((row) => ({
      runId: row.runId,
      status: row.status,
      iterationCount: row.iterationCount,
      startedAt: row.startedAt,
      duration: row.duration,
    }))).toEqual(expected)
    expect(wfRows.find((row) => row.runId === plainFailed)?.failureMessage).toBe("boom")

    expect(runs.listRecentRunsByWorkflow(workspaceId, 3).filter((row) => row.workflowId === wf).map((row) => row.runId))
      .toEqual(expected.slice(0, 3).map((row) => row.runId))

    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, "env-a").filter((row) => row.workflowId === wf).map((row) => row.runId))
      .toEqual(expected.filter((row) => row.runId !== plainFailed && row.runId !== plainNoEnv).map((row) => row.runId))

    // Mixed createdAt width: the representative key compares raw text with a separator below every timestamp character.
    const wf2 = workflows.create({ workspaceId, name: "wf2" }).workflowId
    const w1 = seedRun(wf2, {
      at: "2026-12-15T10:20:00Z",
      environmentId: "env-a",
      iteration: { groupId: "gw", index: 1, count: 2 },
    })
    seedRun(wf2, {
      at: "2026-12-15T10:20:00.500Z",
      environmentId: "env-a",
      iteration: { groupId: "gw", index: 2, count: 2 },
    })
    const wf2Rows = runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, [wf2])
    expect(wf2Rows).toHaveLength(1)
    expect(wf2Rows[0]).toMatchObject({ runId: w1, iterationCount: 2 })

    const other = workflows.create({ workspaceId, name: "other" }).workflowId
    const otherRun = seedRun(other, { at: minute(13), environmentId: "env-a" })
    const unscoped = runs.listRecentRunsByWorkflow(workspaceId, 30)
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, [wf]))
      .toEqual(unscoped.filter((row) => row.workflowId === wf))
    expect(runs.listRecentRunsByWorkflow(workspaceId, 30, undefined, [other]).map((row) => row.runId)).toEqual([otherRun])
  })

  it("passing durations: windows, groups, environments and scope", () => {
    const wf = workflows.create({ workspaceId, name: "wf" }).workflowId
    for (const [n, duration] of [[1, 11], [2, 22], [3, 33]] as const) {
      seedRun(wf, { at: minute(n), environmentId: "env-a", duration })
    }
    seedRun(wf, { at: minute(4), status: "failed", environmentId: "env-a" })
    seedRun(wf, { at: minute(5), environmentId: "env-a", duration: 50 })
    for (const [index, n] of [6, 7, 8].entries()) {
      seedRun(wf, {
        at: minute(n),
        environmentId: "env-a",
        duration: 100,
        iteration: { groupId: "p", index: index + 1, count: 3 },
      })
    }
    seedRun(wf, {
      at: minute(9),
      environmentId: "env-a",
      duration: 100,
      iteration: { groupId: "q", index: 1, count: 2 },
    })
    seedRun(wf, {
      at: minute(10),
      status: "failed",
      environmentId: "env-a",
      duration: 100,
      iteration: { groupId: "q", index: 2, count: 2 },
    })
    seedRun(wf, {
      at: minute(11),
      environmentId: "env-a",
      duration: 100,
      iteration: { groupId: "r", index: 1, count: 2 },
    })
    seedRun(wf, {
      at: minute(12),
      status: "running",
      environmentId: "env-a",
      duration: 100,
      iteration: { groupId: "r", index: 2, count: 2 },
    })
    seedRun(wf, { at: minute(1), environmentId: "env-b", duration: 44 })
    seedRun(wf, { at: minute(14), environmentId: "env-b", duration: 55 })
    seedRun(wf, { at: minute(15), environmentId: "env-b", duration: 66 })
    seedRun(wf, { at: minute(2), environmentId: "env-c", duration: 88 })
    seedRun(wf, { at: minute(16), environmentId: null, duration: 77 })

    const pDuration = Date.parse(minute(8)) + 100 - Date.parse(minute(6))
    const rows = runs.listPassingDurations(workspaceId, minute(5), 1)
    expect(rows.map((row) => [row.at, row.environmentId, row.durationMs])).toEqual([
      [minute(2), "env-c", 88],
      [minute(5), "env-a", 50],
      [minute(6), "env-a", pDuration],
      [minute(14), "env-b", 55],
      [minute(15), "env-b", 66],
      [minute(16), null, 77],
    ])

    expect(runs.listPassingDurations(workspaceId, minute(5), 1, "env-a").map((row) => [row.at, row.environmentId, row.durationMs]))
      .toEqual([
        [minute(5), "env-a", 50],
        [minute(6), "env-a", pDuration],
      ])
    expect(runs.listPassingDurations(workspaceId, minute(5), 1, "env-b").map((row) => [row.at, row.environmentId, row.durationMs]))
      .toEqual([
        [minute(14), "env-b", 55],
        [minute(15), "env-b", 66],
      ])
    expect(runs.listPassingDurations(workspaceId, minute(5), 1, undefined, [wf])).toEqual(rows)
  })
})

describe("RunRepository.listNodeTimings", () => {
  it("returns only node identity, status, duration and order for the scoped workflow's runs, never bodies or secrets", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const otherWorkflowId = workflows.create({ workspaceId, name: "other" }).workflowId
    const first = seedRun(workflowId, { at: minute(1) })
    const second = seedRun(workflowId, { at: minute(2) })
    const noResults = seedRun(workflowId, { at: minute(3) })
    seedRun(otherWorkflowId, { at: minute(4) })
    runs.upsertNodeResult(first, {
      nodeId: "login",
      status: "passed",
      duration: 12,
      request: { headers: [{ key: "Authorization", value: "Bearer secret-token" }] },
      response: { statusCode: 200, body: { token: "secret-body" } },
    })
    runs.upsertNodeResult(first, { nodeId: "order", status: "failed", duration: 34, error: "secret-error" })
    // Upserting an existing node keeps its completion order and replaces its timing.
    runs.upsertNodeResult(first, { nodeId: "login", status: "failed", duration: 56 })
    runs.upsertNodeResult(second, { nodeId: "health", status: "passed", duration: 7 })

    const rows = runs.listNodeTimings(workspaceId, workflowId, [second, first, noResults, first])
    expect(rows.filter((row) => row.runId === first)).toEqual([
      { runId: first, nodeId: "login", status: "failed", durationMs: 56, order: 0 },
      { runId: first, nodeId: "order", status: "failed", durationMs: 34, order: 1 },
    ])
    expect(rows.filter((row) => row.runId === second)).toEqual([
      { runId: second, nodeId: "health", status: "passed", durationMs: 7, order: 0 },
    ])
    expect(rows.some((row) => row.runId === noResults)).toBe(false)
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(["durationMs", "nodeId", "order", "runId", "status"])
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain("secret-token")
    expect(serialized).not.toContain("secret-body")
    expect(serialized).not.toContain("secret-error")
    expect(runs.listNodeTimings(workspaceId, workflowId, [])).toEqual([])
  })

  it("returns nothing for foreign, other-workflow or missing run ids", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const otherWorkflowId = workflows.create({ workspaceId, name: "other" }).workflowId
    const mine = seedRun(workflowId, { at: minute(1) })
    const wrongWorkflow = seedRun(otherWorkflowId, { at: minute(2) })
    const otherWorkspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Other", slug: "other" }).workspaceId
    const otherWorkflowIdInOther = workflows.create({ workspaceId: otherWorkspaceId, name: "theirs" }).workflowId
    const foreign = seedRun(otherWorkflowIdInOther, { at: minute(3), workspace: otherWorkspaceId })
    for (const runId of [mine, wrongWorkflow, foreign]) runs.upsertNodeResult(runId, { nodeId: "n", status: "passed", duration: 1 })

    expect(runs.listNodeTimings(workspaceId, workflowId, [mine, wrongWorkflow, foreign, "missing-run"]).map((row) => row.runId)).toEqual([mine])
  })
})

describe("RunRepository.listRecentRunsByWorkflow — durations", () => {
  it("clamps a negative run duration (clock skew) to zero", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    seedRun(workflowId, { at: minute(1), duration: -40 })
    expect(runs.listRecentRunsByWorkflow(workspaceId, 5).map((row) => row.duration)).toEqual([0])
  })
})

describe("RunRepository.listPassingNodeDurations", () => {
  it("returns passed node durations from passing groups in the environment and window, one run per group", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const otherWorkflowId = workflows.create({ workspaceId, name: "other" }).workflowId
    const single = (at: string, environmentId: string | null, duration: number, status: Run["status"] = "completed") => {
      const runId = seedRun(workflowId, { at, environmentId, status, duration })
      runs.upsertNodeResult(runId, { nodeId: "login", status: status === "failed" ? "failed" : "passed", duration })
      return runId
    }
    single(minute(1), "env-staging", 100)
    single(minute(2), "env-staging", 120)
    const groupId = "group-1"
    const groupIterations = [3, 4, 5].map((n) =>
      seedRun(workflowId, {
        at: minute(n),
        environmentId: "env-staging",
        iteration: { groupId, index: n - 2, count: 3 },
      }),
    )
    // Only the newest iteration of a passing group represents the group.
    runs.upsertNodeResult(groupIterations[0]!, { nodeId: "login", status: "passed", duration: 900 })
    runs.upsertNodeResult(groupIterations[1]!, { nodeId: "login", status: "passed", duration: 800 })
    runs.upsertNodeResult(groupIterations[2]!, { nodeId: "login", status: "passed", duration: 200 })
    runs.upsertNodeResult(groupIterations[2]!, { nodeId: "skipped-branch", status: "failed", duration: 999 })
    // Excluded: failed, other environment, outside the window, other workflow, other workspace.
    single(minute(3), "env-staging", 500, "failed")
    single(minute(4), "env-dev", 600)
    single(minute(-1), "env-staging", 700)
    single(minute(6), "env-staging", 800)
    const wrongWorkflow = seedRun(otherWorkflowId, { at: minute(2), environmentId: "env-staging" })
    runs.upsertNodeResult(wrongWorkflow, { nodeId: "login", status: "passed", duration: 42 })
    const otherWorkspace = new WorkspaceRepository(db.kvStore).create({ name: "Other", slug: "other" }).workspaceId
    const foreign = seedRun(workflows.create({ workspaceId: otherWorkspace, name: "theirs" }).workflowId, {
      at: minute(2),
      environmentId: "env-staging",
      workspace: otherWorkspace,
    })
    runs.upsertNodeResult(foreign, { nodeId: "login", status: "passed", duration: 43 })

    const rows = runs.listPassingNodeDurations(workspaceId, workflowId, minute(1), minute(5), "env-staging")
    expect(rows.map((row) => row.durationMs).sort((left, right) => left - right)).toEqual([100, 120, 200])
    expect(rows.every((row) => row.nodeId === "login")).toBe(true)
  })

  it("filters the no-environment window separately from every environment", () => {
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const noEnv = seedRun(workflowId, { at: minute(1), environmentId: null, duration: 50 })
    runs.upsertNodeResult(noEnv, { nodeId: "a", status: "passed", duration: 50 })
    const staging = seedRun(workflowId, { at: minute(2), environmentId: "env-staging", duration: 90 })
    runs.upsertNodeResult(staging, { nodeId: "a", status: "passed", duration: 90 })

    expect(runs.listPassingNodeDurations(workspaceId, workflowId, minute(0), minute(5), null)).toEqual([
      { nodeId: "a", durationMs: 50 },
    ])
    expect(runs.listPassingNodeDurations(workspaceId, workflowId, minute(0), minute(5), "env-staging")).toEqual([
      { nodeId: "a", durationMs: 90 },
    ])
    expect(runs.listPassingNodeDurations(workspaceId, workflowId, minute(0), minute(5), "env-dev")).toEqual([])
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

describe("RunRepository — runs of another branch", () => {
  it("leaves them out of every list and aggregate, keeping unlabelled runs, but not out of a read by id", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    const unlabelled = seedRun(workflowId, { at: minute(1), environmentId: "env" })
    const projectId = new CollectionRepository(db.kvStore).create({ workspaceId, name: "project" }).collectionId
    const projectRuns = new ProjectRunRepository(db.kvStore)
    const unlabelledProjectRun = projectRuns.create({ projectId, environmentId: null, items: [] }).projectRunId
    const workspaceGit = new WorkspaceGitRepository(db.kvStore)
    workspaceGit.insert(workspaceId, "auto")
    workspaceGit.openBranch(workspaceId, "feature")
    const feature = seedRun(workflowId, { at: minute(2), status: "failed", environmentId: "env" })
    const featureSnapshot = runs.runHistorySnapshot(workspaceId, {})
    const featureProjectRun = projectRuns.create({ projectId, environmentId: null, items: [] }).projectRunId
    projectRuns.update(featureProjectRun, "completed", []) // a live one would move with the branch opened next
    workspaceGit.openBranch(workspaceId, "main")

    for (const rows of [projectRuns.listByProject(projectId), projectRuns.listRecentByProjects([projectId], 5)]) {
      expect(rows.map((row) => row.projectRunId)).toEqual([unlabelledProjectRun])
    }
    expect(projectRuns.getById(featureProjectRun)?.projectRunId).toBe(featureProjectRun)
    const listed = [
      runs.listByWorkflow(workflowId, workspaceId).items.map((run) => run.runId),
      runs.listByWorkspace(workspaceId).items.map((run) => run.runId),
      [runs.getLatestRun(workflowId, workspaceId)?.runId],
      runs.listRunSummaries(workspaceId, {}, undefined, 10).items.map((row) => row.runId),
      [runs.latestRunsByWorkflow(workspaceId, [workflowId]).get(workflowId)?.runId],
      runs.listRecentRunsByWorkflow(workspaceId, 5).map((row) => row.runId),
    ]
    expect(listed).toEqual(listed.map(() => [unlabelled]))
    expect(runs.getLatestFailedRun(workflowId, workspaceId)).toBeUndefined()
    expect(runs.listPassingDurations(workspaceId, minute(0), 5)).toHaveLength(1)
    expect(runs.countRunsByEnvironment(workspaceId, minute(0))).toEqual([{ environmentId: "env", count: 1 }])
    expect(runs.listNodeTimings(workspaceId, workflowId, [feature])).toEqual([])
    expect(runs.runHistorySnapshot(workspaceId, {})).not.toBe(featureSnapshot)
    expect(runs.getById(feature)?.runId).toBe(feature)
    // Clearing the list deletes what it shows, not the other branch's history.
    expect(runs.deleteByWorkflow(workflowId, workspaceId)).toBe(1)
    expect(runs.getById(feature)?.runId).toBe(feature)
  })

  it("off the main branch, clears only that branch's runs and deletes no row of another branch", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    const unlabelled = seedRun(workflowId, { at: minute(1) })
    const workspaceGit = new WorkspaceGitRepository(db.kvStore)
    workspaceGit.insert(workspaceId, "auto")
    const onMain = seedRun(workflowId, { at: minute(2) })
    workspaceGit.openBranch(workspaceId, "feature")
    const feature = seedRun(workflowId, { at: minute(3) })

    // A row from a list read before the switch.
    expect(runs.delete(onMain, workspaceId)).toBe(false)
    expect(runs.deleteByWorkflow(workflowId, workspaceId)).toBe(1)
    expect(runs.getById(feature)).toBeUndefined()
    // Made before version history was on: main's, though every branch lists it.
    expect(runs.listByWorkflow(workflowId, workspaceId).items.map((run) => run.runId)).toEqual([unlabelled])

    workspaceGit.openBranch(workspaceId, "main")
    expect(runs.deleteByWorkflow(workflowId, workspaceId)).toBe(2)
  })

  it("hides the runs of a workflow the open branch does not have from every read and delete by workflow", () => {
    const { workflowId } = workflows.create({ workspaceId, name: "wf" })
    const run = seedRun(workflowId, { at: minute(1), status: "failed", environmentId: "env" })
    db.kvStore.set("UPDATE workflows SET parked = 1 WHERE id = ?", [workflowId])

    expect(runs.listByWorkflow(workflowId, workspaceId).total).toBe(0)
    expect(runs.getLatestRun(workflowId, workspaceId)).toBeUndefined()
    expect(runs.getLatestFailedRun(workflowId, workspaceId)).toBeUndefined()
    expect(runs.latestRunsByWorkflow(workspaceId, [workflowId]).size).toBe(0)
    expect(runs.listRecentRunsByWorkflow(workspaceId, 5, undefined, [workflowId])).toEqual([])
    expect(runs.countRunsByEnvironment(workspaceId, minute(0))).toEqual([])
    expect(runs.listNodeTimings(workspaceId, workflowId, [run])).toEqual([])
    expect(runs.delete(run, workspaceId)).toBe(false)
    expect(runs.deleteByWorkflow(workflowId, workspaceId)).toBe(0)
  })
})
