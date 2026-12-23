import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../index"
import type { JsonValue } from "@shared/types/JsonValue"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let seedCounter = 0

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
})

afterEach(() => db.close())

function seedRun(): { workspaceId: string; workflowId: string; runId: string } {
  seedCounter += 1
  const workspaceId = workspaces.create({ name: `Local ${seedCounter}`, slug: `local-${seedCounter}` }).workspaceId
  const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
  const runId = runs.create({ workspaceId, workflowId }).runId
  return { workspaceId, workflowId, runId }
}

function statusRowCount(runId: string): number {
  return db.kvStore.get<{ n: number }>("SELECT COUNT(*) AS n FROM run_node_statuses WHERE run_id = ?", [runId])!.n
}

describe("RunRepository node statuses", () => {
  it("upserts one row per node and keeps first-seen key order", () => {
    const { runId } = seedRun()
    runs.appendNodeStatus(runId, "n1", { status: "running" })
    runs.appendNodeStatus(runId, "n2", "passed")
    runs.appendNodeStatus(runId, "n1", { status: "failed" })

    const run = runs.getById(runId)!
    expect(run.nodeStatuses).toEqual({ n1: { status: "failed" }, n2: "passed" })
    expect(Object.keys(run.nodeStatuses)).toEqual(["n1", "n2"])
  })

  it("bumps rev by exactly 1 and advances updatedAt on every append", () => {
    const { runId } = seedRun()
    const created = runs.getById(runId)!
    runs.appendNodeStatus(runId, "n1", "a")
    const once = runs.getById(runId)!
    expect(once.rev).toBe(created.rev + 1)
    expect(once.updatedAt).not.toBe(created.updatedAt)

    runs.appendNodeStatus(runId, "n2", "b")
    const twice = runs.getById(runId)!
    expect(twice.rev).toBe(once.rev + 1)
    expect(twice.updatedAt).not.toBe(once.updatedAt)
  })

  it("stores nothing and does not throw for a missing run", () => {
    expect(() => runs.appendNodeStatus("missing-run", "n1", "x")).not.toThrow()
    expect(db.kvStore.get("SELECT COUNT(*) AS n FROM run_node_statuses")).toEqual({ n: 0 })
  })

  it("round-trips node statuses given to create, preserving key order", () => {
    seedCounter += 1
    const workspaceId = workspaces.create({ name: `Local ${seedCounter}`, slug: `local-${seedCounter}` }).workspaceId
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const withStatuses = runs.create({
      workspaceId,
      workflowId,
      nodeStatuses: { b: "x", a: { status: "passed" } },
    })
    expect(runs.getById(withStatuses.runId)?.nodeStatuses).toEqual({ b: "x", a: { status: "passed" } })
    expect(Object.keys(runs.getById(withStatuses.runId)!.nodeStatuses)).toEqual(["b", "a"])

    const without = runs.create({ workspaceId, workflowId })
    const read = runs.getById(without.runId)!
    expect(read.nodeStatuses).toEqual({})
    expect(read.rev).toBe(1)
  })

  it("replaces node statuses on update and keeps them when nodeStatuses is omitted", () => {
    const { runId } = seedRun()
    runs.appendNodeStatus(runId, "stale", "x")
    runs.update(runId, { nodeStatuses: { b: 1, a: 2 } })
    expect(runs.getById(runId)?.nodeStatuses).toEqual({ b: 1, a: 2 })

    runs.update(runId, { status: "completed" })
    const run = runs.getById(runId)!
    expect(run.nodeStatuses).toEqual({ b: 1, a: 2 })
    expect(Object.keys(run.nodeStatuses)).toEqual(["b", "a"])
  })

  it("round-trips every JSON value kind byte-identically", () => {
    const { runId } = seedRun()
    const input: Record<string, JsonValue> = {
      text: "passed",
      num: 7,
      yes: true,
      no: false,
      nothing: null,
      nested: { status: "failed", variables: { x: [1, null, "y"] } },
      list: ["a", { b: 2 }],
    }
    runs.update(runId, { nodeStatuses: input })
    expect(JSON.stringify(runs.getById(runId)?.nodeStatuses)).toBe(JSON.stringify(input))
  })

  it("round-trips node ids that need JSON quoting", () => {
    const { runId } = seedRun()
    const ids = ['a"b', "a\\b", "a.b", "é☃", "$.x"]
    for (const id of ids) {
      runs.appendNodeStatus(runId, id, { id })
    }
    const statuses = runs.getById(runId)!.nodeStatuses
    expect(Object.keys(statuses)).toEqual(ids)
    expect(JSON.stringify(statuses)).toBe(JSON.stringify(Object.fromEntries(ids.map((id) => [id, { id }]))))
  })

  it("cascades status rows on delete and deleteByWorkflow, keeping a live run's rows", () => {
    const deleted = seedRun()
    runs.appendNodeStatus(deleted.runId, "n1", "x")
    const live = runs.create({ workspaceId: deleted.workspaceId, workflowId: deleted.workflowId })
    runs.appendNodeStatus(live.runId, "n1", "y")
    runs.updateStatus(deleted.runId, "completed")

    expect(runs.delete(deleted.runId, deleted.workspaceId)).toBe(true)
    expect(statusRowCount(deleted.runId)).toBe(0)
    expect(statusRowCount(live.runId)).toBe(1)

    const finished = runs.create({ workspaceId: deleted.workspaceId, workflowId: deleted.workflowId, status: "completed" })
    runs.appendNodeStatus(finished.runId, "n1", "z")
    expect(runs.deleteByWorkflow(deleted.workflowId, deleted.workspaceId)).toBe(1)
    expect(statusRowCount(finished.runId)).toBe(0)
    expect(statusRowCount(live.runId)).toBe(1)
  })

  it("prunes status rows with old history, keeping a live run's rows", () => {
    const { workspaceId, workflowId } = seedRun()
    const live = runs.create({ workspaceId, workflowId })
    runs.appendNodeStatus(live.runId, "n1", "live")
    const ids: string[] = []
    for (let index = 0; index < DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 1; index += 1) {
      const run = runs.create({ workspaceId, workflowId })
      ids.push(run.runId)
      runs.appendNodeStatus(run.runId, "n1", "done")
      runs.updateStatus(run.runId, "completed")
    }
    runs.pruneHistory(workflowId)
    expect(statusRowCount(ids[0]!)).toBe(0)
    expect(statusRowCount(ids.at(-1)!)).toBe(1)
    expect(statusRowCount(live.runId)).toBe(1)
  })

  it("listNonTerminal returns the statuses of a running run", () => {
    const { workspaceId, workflowId } = seedRun()
    const run = runs.create({ workspaceId, workflowId, status: "running" })
    runs.appendNodeStatus(run.runId, "n1", { status: "passed" })

    const listed = runs.listNonTerminal()
    expect(listed.find((item) => item.runId === run.runId)?.nodeStatuses).toEqual({ n1: { status: "passed" } })
  })

  it("updateStatus and getStatus never touch node statuses", () => {
    const { runId } = seedRun()
    runs.appendNodeStatus(runId, "n1", { status: "running" })
    const before = runs.getById(runId)!.nodeStatuses

    expect(runs.updateStatus(runId, "running")).toBe(true)
    expect(runs.getStatus(runId)).toBe("running")
    expect(runs.getById(runId)?.nodeStatuses).toEqual(before)
  })

  it("clearNodeResults leaves node statuses intact", () => {
    const { runId } = seedRun()
    runs.appendNodeStatus(runId, "n1", { status: "passed" })
    runs.clearNodeResults(runId)
    expect(runs.getById(runId)?.nodeStatuses).toEqual({ n1: { status: "passed" } })
  })

  it("handles many transitions across nodes without rewriting earlier entries", () => {
    const { runId } = seedRun()
    const big = "x".repeat(64 * 1024)
    for (let step = 0; step < 50; step += 1) {
      for (const nodeId of ["n1", "n2", "n3"]) {
        runs.appendNodeStatus(runId, nodeId, { status: "passed", step, variables: big })
      }
    }
    const statuses = runs.getById(runId)!.nodeStatuses
    expect(Object.keys(statuses)).toEqual(["n1", "n2", "n3"])
    for (const nodeId of ["n1", "n2", "n3"]) {
      expect(statuses[nodeId]).toEqual({ status: "passed", step: 49, variables: big })
    }
  })

  it("migration 036 strips stored variables without touching the run", () => {
    const { runId } = seedRun()
    runs.appendNodeStatus(runId, "n1", { status: "passed", variables: { token: "x" }, statusCode: 200 })
    runs.appendNodeStatus(runId, "n2", "passed")
    runs.appendNodeStatus(runId, "n3", ["variables"])
    runs.appendNodeStatus(runId, "n4", null)
    const before = runs.getById(runId)!

    db.database.exec(readFileSync(path.join(__dirname, "../../db/migrations/036_strip_node_status_variables.sql"), "utf8"))

    const after = runs.getById(runId)!
    expect(after.nodeStatuses).toEqual({ n1: { status: "passed", statusCode: 200 }, n2: "passed", n3: ["variables"], n4: null })
    expect([after.rev, after.updatedAt]).toEqual([before.rev, before.updatedAt])
    runs.appendNodeStatus(runId, "n1", { status: "failed" })
    expect(runs.getById(runId)?.rev).toBe(before.rev + 1)
  })
})
