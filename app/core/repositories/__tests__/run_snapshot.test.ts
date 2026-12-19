import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../index"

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
  const workspaceId = workspaces.create({ name: `Snapshot ${seedCounter}`, slug: `snapshot-${seedCounter}` }).workspaceId
  const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
  const runId = runs.create({ workspaceId, workflowId }).runId
  return { workspaceId, workflowId, runId }
}

function insertResultRow(runId: string, rowKey: string, result: unknown): void {
  db.kvStore.set("INSERT INTO run_node_results (run_id, node_id, result_json) VALUES (?, ?, ?)", [
    runId,
    rowKey,
    JSON.stringify(result),
  ])
}

describe("RunRepository.getRunSnapshot", () => {
  it("returns the header plus rowid-ordered statuses and results, without bodies or variables", () => {
    const { workspaceId, workflowId, runId } = seedRun()
    const secret = "snapshot-secret-body-text"
    runs.update(runId, {
      status: "failed",
      duration: 123,
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:01.000Z",
      variables: { password: secret },
      error: secret,
      failureMessage: `failed with ${secret}`,
    })
    runs.appendNodeStatus(runId, "n1", { status: "running", variables: { token: secret } })
    runs.appendNodeStatus(runId, "n2", "passed")
    runs.upsertNodeResult(runId, {
      nodeId: "n1",
      status: "passed",
      duration: 10,
      expectedStatus: 201,
      response: { statusCode: 201, body: { token: secret } },
    })
    runs.upsertNodeResult(runId, {
      nodeId: "n2",
      status: "failed",
      duration: 20,
      response: { statusCode: 500, body: secret },
    })

    const snapshot = runs.getRunSnapshot(runId, workspaceId)
    expect(snapshot).toEqual({
      runId,
      workspaceId,
      workflowId,
      status: "failed",
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:01.000Z",
      duration: 123,
      hasError: true,
      nodeStatuses: { n1: { status: "running" }, n2: "passed" },
      results: [
        { nodeId: "n1", status: "passed", duration: 10, statusCode: 201, expectedStatus: 201 },
        { nodeId: "n2", status: "failed", duration: 20, statusCode: 500 },
      ],
    })
    expect(JSON.stringify(snapshot)).not.toContain(secret)
  })

  it("is undefined for a foreign workspace or an unknown run id", () => {
    const { workspaceId, runId } = seedRun()
    expect(runs.getRunSnapshot(runId, "ws-other")).toBeUndefined()
    expect(runs.getRunSnapshot("missing-run", workspaceId)).toBeUndefined()
  })

  it("keeps a node's first-seen rowid order when its status is updated in place", () => {
    const { workspaceId, runId } = seedRun()
    runs.appendNodeStatus(runId, "n1", { status: "running" })
    runs.appendNodeStatus(runId, "n2", { status: "running" })
    runs.appendNodeStatus(runId, "n3", { status: "running" })
    runs.appendNodeStatus(runId, "n1", { status: "passed", statusCode: 200 })

    const snapshot = runs.getRunSnapshot(runId, workspaceId)!
    expect(Object.keys(snapshot.nodeStatuses)).toEqual(["n1", "n2", "n3"])
    expect(snapshot.nodeStatuses["n1"]).toEqual({ status: "passed", statusCode: 200 })
  })

  it("keeps bare strings, trims object entries to status/statusCode, and omits other entry kinds", () => {
    const { workspaceId, runId } = seedRun()
    const secret = "snapshot-secret-variable"
    runs.appendNodeStatus(runId, "bare", "passed")
    runs.appendNodeStatus(runId, "obj", {
      statusCode: 201,
      status: "passed",
      variables: { token: secret },
      extra: "dropped",
    })
    runs.appendNodeStatus(runId, "onlyExtra", { variables: { token: secret } })
    runs.appendNodeStatus(runId, "nullEntry", null)
    runs.appendNodeStatus(runId, "numberEntry", 7)
    runs.appendNodeStatus(runId, "arrayEntry", ["x"])
    runs.appendNodeStatus(runId, "boolEntry", true)
    runs.appendNodeStatus(runId, "__proto__", "passed")

    const snapshot = runs.getRunSnapshot(runId, workspaceId)!
    expect(snapshot.nodeStatuses["bare"]).toBe("passed")
    expect(snapshot.nodeStatuses["obj"]).toEqual({ status: "passed", statusCode: 201 })
    expect(Object.keys(snapshot.nodeStatuses["obj"] as object)).toEqual(["status", "statusCode"])
    expect(snapshot.nodeStatuses["onlyExtra"]).toEqual({})
    for (const omitted of ["nullEntry", "numberEntry", "arrayEntry", "boolEntry"]) {
      expect(Object.hasOwn(snapshot.nodeStatuses, omitted), omitted).toBe(false)
    }
    expect(Object.keys(snapshot.nodeStatuses)).toContain("__proto__")
    expect(snapshot.nodeStatuses["__proto__"]).toBe("passed")
    expect(JSON.stringify(snapshot)).not.toContain(secret)
  })

  it("drops result rows with invalid selected leaves whole, matching getById for the same rows", () => {
    const { workspaceId, runId } = seedRun()
    insertResultRow(runId, "row-nonstring", { nodeId: 7, status: "passed", duration: 1 })
    insertResultRow(runId, "row-empty", { nodeId: "", status: "passed", duration: 1 })
    insertResultRow(runId, "row-bad-status", { nodeId: "badStatus", status: "done", duration: 1 })
    insertResultRow(runId, "row-negative", { nodeId: "negative", status: "passed", duration: -1 })
    insertResultRow(runId, "row-non-int", { nodeId: "nonInt", status: "passed", duration: 1.5 })
    insertResultRow(runId, "row-boolean-duration", { nodeId: "boolDuration", status: "passed", duration: true })
    insertResultRow(runId, "row-invalid-expected", {
      nodeId: "badExpected",
      status: "passed",
      duration: 1,
      expectedStatus: "200",
    })
    insertResultRow(runId, "row-null-expected", {
      nodeId: "nullExpected",
      status: "passed",
      duration: 1,
      expectedStatus: null,
    })
    insertResultRow(runId, "row-valid", {
      nodeId: "ok",
      status: "passed",
      duration: 10,
      expectedStatus: 200,
      response: { statusCode: 200 },
    })

    const snapshot = runs.getRunSnapshot(runId, workspaceId)!
    const full = runs.getById(runId)!
    expect(snapshot.results).toEqual([
      { nodeId: "ok", status: "passed", duration: 10, statusCode: 200, expectedStatus: 200 },
    ])
    expect(full.results.map((result) => result.nodeId)).toEqual(["ok"])
  })

  it("does not treat a boolean statusCode or a boolean metadata duration as numbers", () => {
    const { workspaceId, runId } = seedRun()
    db.kvStore.set("UPDATE runs SET response_metadata_json = json_set(response_metadata_json, '$.duration', json('true')) WHERE id = ?", [
      runId,
    ])
    insertResultRow(runId, "row-bool-status", {
      nodeId: "boolStatus",
      status: "passed",
      duration: 5,
      response: { statusCode: true },
    })

    const snapshot = runs.getRunSnapshot(runId, workspaceId)!
    expect(snapshot.duration).toBeNull()
    expect(snapshot.results).toEqual([{ nodeId: "boolStatus", status: "passed", duration: 5 }])
    expect(Object.hasOwn(snapshot.results[0]!, "statusCode")).toBe(false)
    expect(runs.getById(runId)!.duration).toBeNull()
  })
})
