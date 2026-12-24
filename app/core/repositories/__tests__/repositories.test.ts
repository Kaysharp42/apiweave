import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { BLOB_THRESHOLD_BYTES, initDatabase } from "../../db"
import { decompressText } from "../../db/blobs"
import { RunResultSchema } from "@shared/zod-schemas/RunResultSchema"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import type { InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RunRepository,
  SecretRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../index"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository
let collections: CollectionRepository
let presets: NodePresetRepository
let secrets: SecretRepository

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  presets = new NodePresetRepository(db.kvStore)
  secrets = new SecretRepository(db.kvStore)
})

afterEach(() => {
  db.close()
})

function seedWorkspace(): string {
  return workspaces.create({ name: "Local", slug: `local-${Math.floor(Math.random() * 1e9)}` }).workspaceId
}

describe("WorkspaceRepository", () => {
  it("applies defaults on create", () => {
    const workspace = workspaces.create({ name: "Personal", slug: "personal" })
    expect(workspace).toMatchObject({ isPersonal: false, rev: 1 })
    expect(workspace.workspaceId).toHaveLength(26)
    expect(workspace.createdAt).toEqual(expect.any(String))
  })

  it("round-trips by id and slug, and updates description", () => {
    const created = workspaces.create({ name: "Team", slug: "team", description: "hi" })
    expect(workspaces.getById(created.workspaceId)?.description).toBe("hi")
    expect(workspaces.getBySlug("team")?.workspaceId).toBe(created.workspaceId)

    const updated = workspaces.update(created.workspaceId, { description: "bye" })
    expect(updated?.description).toBe("bye")
    expect(updated?.rev).toBe(2)
  })

  it("returns undefined/false for unknown ids", () => {
    expect(workspaces.getById("nope")).toBeUndefined()
    expect(workspaces.update("nope", { name: "x" })).toBeUndefined()
    expect(workspaces.delete("nope")).toBe(false)
  })

  it("rolls back a repo write when its transaction throws", () => {
    expect(() =>
      db.kvStore.transaction(() => {
        workspaces.create({ name: "Doomed", slug: "doomed" })
        throw new Error("boom")
      }),
    ).toThrow("boom")
    expect(workspaces.getBySlug("doomed")).toBeUndefined()
  })
})

describe("SecretRepository", () => {
  // Regression: env-scoped secrets must bind workspace_id to the owning workspace,
  // not to scopeId (an environmentId), or the FK to workspaces() insert-fails.
  it("persists and deletes an environment-scoped secret against SQLite", () => {
    const workspaceId = seedWorkspace()
    const env = environments.create({ workspaceId, name: "Prod" })

    const meta = secrets.put({
      name: "TOKEN",
      scopeType: "environment",
      scopeId: env.environmentId,
      workspaceId,
      keyId: "k1",
      sealed: new TextEncoder().encode("sealed-bytes"),
    })
    expect(meta).toMatchObject({ name: "TOKEN", scopeType: "environment", scopeId: env.environmentId })

    expect(secrets.getByScopeAndName("environment", env.environmentId, "TOKEN")?.keyId).toBe("k1")
    expect(secrets.remove("environment", env.environmentId, "TOKEN")).toBe(true)
    expect(secrets.getByScopeAndName("environment", env.environmentId, "TOKEN")).toBeNull()
  })

  it("deletes an environment's secrets with the environment, and only those", () => {
    const workspaceId = seedWorkspace()
    const doomed = environments.create({ workspaceId, name: "Doomed" })
    const kept = environments.create({ workspaceId, name: "Kept" })
    const sealed = new TextEncoder().encode("sealed-bytes")
    for (const scopeId of [doomed.environmentId, kept.environmentId]) {
      secrets.put({ name: "TOKEN", scopeType: "environment", scopeId, workspaceId, keyId: "k1", sealed })
    }
    secrets.put({ name: "TOKEN", scopeType: "workspace", scopeId: workspaceId, workspaceId, keyId: "k1", sealed })

    environments.delete(doomed.environmentId)

    expect(secrets.listByScope("environment", doomed.environmentId)).toEqual([])
    expect(secrets.listByScope("environment", kept.environmentId)).toHaveLength(1)
    expect(secrets.listByScope("workspace", workspaceId)).toHaveLength(1)
  })

  it("counts sealed secrets across scopes, and deleteAll removes every one", () => {
    const workspaceId = seedWorkspace()
    expect(secrets.countSealed()).toBe(0)
    const sealed = new TextEncoder().encode("sealed-bytes")
    secrets.put({ name: "A", scopeType: "workspace", scopeId: workspaceId, workspaceId, keyId: "k1", sealed })
    secrets.put({ name: "B", scopeType: "workspace", scopeId: workspaceId, workspaceId, keyId: "k1", sealed })
    expect(secrets.countSealed()).toBe(2)

    expect(secrets.deleteAll()).toBe(2)
    expect(secrets.countSealed()).toBe(0)
    expect(secrets.listByScope("workspace", workspaceId)).toEqual([])
  })
})

describe("WorkflowRepository", () => {
  it("publishes the authoritative snapshot after a write", () => {
    const workspaceId = seedWorkspace()
    const changes: string[] = []
    const observed = new WorkflowRepository(db.kvStore, (event) => {
      if (event.kind !== "upsert") return
      changes.push(`${event.workflow.workflowId}:${event.workflow.rev}:${event.workflow.name}`)
    })

    const created = observed.create({ workspaceId, name: "before" })
    observed.update(created.workflowId, { name: "after" })

    expect(changes).toEqual([
      `${created.workflowId}:1:before`,
      `${created.workflowId}:2:after`,
    ])
  })

  it("round-trips a workflow and bumps rev on each update (QA: rev-bump)", () => {
    const workspaceId = seedWorkspace()
    const created = workflows.create({
      workspaceId,
      name: "demo",
      nodes: [{ nodeId: "n1", type: "start", position: { x: 0, y: 0 } }],
      variables: { base: "https://api.test" },
      tags: ["smoke"],
    })
    expect(created.rev).toBe(1)
    expect(created.nodes).toHaveLength(1)
    expect(created.variables).toEqual({ base: "https://api.test" })
    expect(created.tags).toEqual(["smoke"])

    const byId = workflows.getById(created.workflowId)
    expect(byId?.rev).toBe(1)

    const renamed = workflows.update(created.workflowId, { name: "demo2" })
    expect(renamed?.name).toBe("demo2")
    expect(renamed?.rev).toBe(2)
    expect(renamed?.updatedAt).not.toBe(created.updatedAt)

    const described = workflows.update(created.workflowId, { description: "new" })
    expect(described?.rev).toBe(3)
    expect(described?.description).toBe("new")
  })

  it("drops Start and End from node templates on create and on update", () => {
    const workspaceId = seedWorkspace()
    const start = { nodeId: "t-start", type: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }
    const request = {
      nodeId: "t-list",
      type: "http-request",
      label: "List users",
      position: { x: 0, y: 0 },
      config: { method: "GET", url: "https://api.test/users", headers: [], queryParams: [], cookies: [], timeout: 30, followRedirects: true, extractors: {} },
    }
    const end = { nodeId: "t-end", type: "end", label: "End", position: { x: 0, y: 0 }, config: {} }

    const created = workflows.create({
      workspaceId,
      name: "templates",
      nodeTemplates: [start, request, end],
    })
    expect(created.nodeTemplates).toEqual([request])

    const updated = workflows.update(created.workflowId, {
      nodeTemplates: [start, request, end],
    })
    expect(updated?.nodeTemplates).toEqual([request])
  })

  it("keeps a template with no type through create and update", () => {
    const workspaceId = seedWorkspace()
    const bare = { name: "Login request", config: { method: "GET", url: "https://api.test/login" } }

    const created = workflows.create({
      workspaceId,
      name: "templates",
      nodeTemplates: [bare],
    })
    expect(created.nodeTemplates).toEqual([bare])

    const updated = workflows.update(created.workflowId, { name: "renamed" })
    expect(updated?.nodeTemplates).toEqual([bare])
  })

  it("treats an update whose content is already stored as a no-op: same rev, no revision kept, no notification", () => {
    const workspaceId = seedWorkspace()
    const changes: string[] = []
    const observed = new WorkflowRepository(db.kvStore, (event) => {
      if (event.kind !== "upsert") return
      changes.push(`${event.workflow.workflowId}:${event.workflow.rev}`)
    })
    const created = observed.create({
      workspaceId,
      name: "demo",
      nodes: [{ nodeId: "n1", type: "start", position: { x: 0, y: 0 } }],
      variables: { base: "https://api.test" },
      tags: ["smoke"],
    })
    expect(changes).toEqual([`${created.workflowId}:1`])

    // The canvas auto-save shape: the whole stored graph re-sent unchanged.
    const resent = observed.update(created.workflowId, {
      name: created.name,
      nodes: created.nodes,
      edges: created.edges,
      variables: created.variables,
      tags: created.tags,
    })
    const empty = observed.update(created.workflowId, {})
    for (const result of [resent, empty]) {
      expect(result).toMatchObject({ rev: created.rev, updatedAt: created.updatedAt })
    }
    expect(observed.getById(created.workflowId)).toMatchObject({ rev: created.rev, updatedAt: created.updatedAt })
    expect(observed.revisions.list(created.workflowId)).toEqual([])
    expect(changes).toEqual([`${created.workflowId}:1`])
  })

  it("still bumps rev by exactly one and keeps one revision when content really changes", () => {
    const workspaceId = seedWorkspace()
    const created = workflows.create({ workspaceId, name: "demo" })

    const renamed = workflows.update(created.workflowId, { name: "demo2" })
    expect(renamed?.rev).toBe(created.rev + 1)
    expect(renamed?.updatedAt).not.toBe(created.updatedAt)

    const revisions = workflows.revisions.list(created.workflowId)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({ workflowRev: created.rev, source: "canvas" })
  })

  it("refuses a stale expectedRevision even when the content already matches the stored row", () => {
    const workspaceId = seedWorkspace()
    const created = workflows.create({ workspaceId, name: "demo" })
    const renamed = workflows.update(created.workflowId, { name: "renamed" })
    expect(renamed?.rev).toBe(created.rev + 1)

    // The compare-and-swap check runs before the no-op short-circuit: a caller
    // whose revision lost the race is told so, whatever its write would do.
    expect(workflows.updateAtRevision(created.workflowId, created.rev, { name: "renamed" })).toBeUndefined()
    expect(workflows.getById(created.workflowId)?.rev).toBe(created.rev + 1)

    // At the current revision the same content is a clean no-op that returns the row.
    const noop = workflows.updateAtRevision(created.workflowId, renamed!.rev, { name: "renamed" })
    expect(noop).toMatchObject({ rev: renamed!.rev })
    expect(workflows.getById(created.workflowId)?.rev).toBe(renamed!.rev)
    expect(workflows.revisions.list(created.workflowId)).toHaveLength(1)
  })

  it("filters collection-attached workflows from the default workspace listing", () => {
    const workspaceId = seedWorkspace()
    workflows.create({ workspaceId, name: "loose" })
    workflows.create({ workspaceId, name: "grouped", collectionId: "col-1" })

    const loose = workflows.listByWorkspace(workspaceId)
    expect(loose.total).toBe(1)
    expect(loose.items[0]?.name).toBe("loose")

    const everything = workflows.listByWorkspace(workspaceId, true)
    expect(everything.total).toBe(2)

    expect(workflows.listByCollection(workspaceId, "col-1").total).toBe(1)
    expect(workflows.countByCollection(workspaceId, "col-1")).toBe(1)

    // Another workspace's row under the same collectionId must not leak in.
    const otherWorkspace = seedWorkspace()
    workflows.create({ workspaceId: otherWorkspace, name: "foreign", collectionId: "col-1" })
    expect(workflows.listByCollection(workspaceId, "col-1").total).toBe(1)
    expect(workflows.countByCollection(workspaceId, "col-1")).toBe(1)
    expect(workflows.listByCollection(otherWorkspace, "col-1").total).toBe(1)
  })

  it("listItems projects: same ids, order and attachment filter as listByWorkspace", () => {
    const workspaceId = seedWorkspace()
    const loose = workflows.create({ workspaceId, name: "loose" })
    const grouped = workflows.create({ workspaceId, name: "grouped", collectionId: "col-1" })

    for (const includeAttached of [false, true]) {
      const list = workflows.listByWorkspace(workspaceId, includeAttached)
      const items = workflows.listItems(workspaceId, includeAttached)
      expect(items.items.map((item) => item.workflowId)).toEqual(list.items.map((row) => row.workflowId))
      expect(items.total).toBe(list.total)
    }
    expect(workflows.listItems(workspaceId).items.map((item) => item.workflowId)).toEqual([loose.workflowId])
    expect(workflows.listItems(workspaceId, true).items.map((item) => item.workflowId).sort()).toEqual(
      [loose.workflowId, grouped.workflowId].sort(),
    )
  })

  it("listItems projects every sidebar field without the graph", () => {
    const workspaceId = seedWorkspace()
    const full = workflows.create({
      workspaceId,
      name: "calls",
      description: "Calls two workflows",
      collectionId: "col-1",
      selectedEnvironmentId: "env-1",
      nodes: [
        { nodeId: "c1", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: "wf-2" } },
        { nodeId: "c2", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: "wf-3" } },
        { nodeId: "c3", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: "wf-2" } },
        { nodeId: "c4", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: null } },
        { nodeId: "s1", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "g1", type: "group", position: { x: 0, y: 0 } },
        { nodeId: "t1", type: "note", position: { x: 0, y: 0 } },
      ],
    })
    const plain = workflows.create({ workspaceId, name: "plain" })

    const items = workflows.listItems(workspaceId, true).items
    expect(items.find((item) => item.workflowId === full.workflowId)).toEqual({
      workflowId: full.workflowId,
      workspaceId,
      name: "calls",
      description: "Calls two workflows",
      collectionId: "col-1",
      selectedEnvironmentId: "env-1",
      rev: full.rev,
      nodeCount: 5,
      callTargetIds: ["wf-2", "wf-3", "wf-2"],
    })
    expect(items.find((item) => item.workflowId === plain.workflowId)).toEqual({
      workflowId: plain.workflowId,
      workspaceId,
      name: "plain",
      description: null,
      collectionId: null,
      selectedEnvironmentId: null,
      rev: plain.rev,
      nodeCount: 0,
      callTargetIds: [],
    })
  })

  it("listItems orders newest first with the id tie-break", () => {
    const workspaceId = seedWorkspace()
    const a = workflows.create({ workspaceId, name: "A" })
    const b = workflows.create({ workspaceId, name: "B" })
    const c = workflows.create({ workspaceId, name: "C" })
    db.kvStore.set("UPDATE workflows SET createdAt = '2026-01-01T00:00:00.000Z' WHERE id IN (?, ?, ?)", [
      a.workflowId,
      b.workflowId,
      c.workflowId,
    ])
    expect(workflows.listItems(workspaceId).items.map((item) => item.name)).toEqual(
      workflows.listByWorkspace(workspaceId).items.map((row) => row.name),
    )
    db.kvStore.set("UPDATE workflows SET createdAt = CASE id WHEN ? THEN '2026-01-01T00:00:01.000Z' WHEN ? THEN '2026-01-01T00:00:02.000Z' ELSE '2026-01-01T00:00:03.000Z' END", [
      a.workflowId,
      b.workflowId,
    ])
    expect(workflows.listItems(workspaceId).items.map((item) => item.name)).toEqual(["C", "B", "A"])
  })

  it("scopes getByIdInWorkspace and cascades when its workspace is deleted", () => {
    const workspaceId = seedWorkspace()
    const other = seedWorkspace()
    const workflow = workflows.create({ workspaceId, name: "scoped" })
    expect(workflows.getByIdInWorkspace(workflow.workflowId, workspaceId)).toBeDefined()
    expect(workflows.getByIdInWorkspace(workflow.workflowId, other)).toBeUndefined()

    workspaces.delete(workspaceId)
    expect(workflows.getById(workflow.workflowId)).toBeUndefined()
  })
})

describe("RunRepository", () => {
  function seedRun(): { workspaceId: string; workflowId: string; runId: string } {
    const workspaceId = seedWorkspace()
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const runId = runs.create({ workspaceId, workflowId }).runId
    return { workspaceId, workflowId, runId }
  }

  it("reads each workflow's newest run in one query, agreeing with getLatestRun and scoped by workspace", () => {
    const workspaceId = seedWorkspace()
    const a = workflows.create({ workspaceId, name: "a" }).workflowId
    const b = workflows.create({ workspaceId, name: "b" }).workflowId
    const never = workflows.create({ workspaceId, name: "never" }).workflowId
    for (let index = 0; index < 3; index += 1) runs.create({ workspaceId, workflowId: a })
    const onlyB = runs.create({ workspaceId, workflowId: b, status: "failed" })
    // A foreign workspace's run for the same workflow id is never returned.
    runs.create({ workspaceId: seedWorkspace(), workflowId: b })

    const latest = runs.latestRunsByWorkflow(workspaceId, [a, b, never])
    expect(latest.get(a)).toEqual({ runId: runs.getLatestRun(a, workspaceId)?.runId, status: "pending" })
    expect(latest.get(b)).toEqual({ runId: onlyB.runId, status: "failed" })
    expect(latest.has(never)).toBe(false)
    expect(runs.latestRunsByWorkflow(workspaceId, []).size).toBe(0)
  })

  it("stamps startedAt/completedAt/duration across a status lifecycle", () => {
    const { runId } = seedRun()
    expect(runs.getById(runId)?.status).toBe("pending")

    expect(runs.updateStatus(runId, "running")).toBe(true)
    const running = runs.getById(runId)
    expect(running?.status).toBe("running")
    expect(running?.startedAt).toEqual(expect.any(String))
    expect(running?.completedAt).toBeNull()
    const startedAt = running?.startedAt

    expect(runs.updateStatus(runId, "running")).toBe(true)
    expect(runs.getById(runId)?.startedAt).toBe(startedAt)

    expect(runs.updateStatus(runId, "completed")).toBe(true)
    const done = runs.getById(runId)
    expect(done?.completedAt).toEqual(expect.any(String))
    expect(done?.duration).toBeGreaterThanOrEqual(0)
  })

  it("keeps an earlier error when a later status write passes none", () => {
    const { runId } = seedRun()
    expect(runs.updateStatus(runId, "failed", "kaboom")).toBe(true)
    expect(runs.updateStatus(runId, "cancelled")).toBe(true)
    expect(runs.getById(runId)?.error).toBe("kaboom")
  })

  it("returns false and writes nothing for a missing run id", () => {
    expect(runs.updateStatus("nope", "completed")).toBe(false)
  })

  it("leaves per-node results and node statuses untouched on a status write", () => {
    const { runId } = seedRun()
    runs.upsertNodeResult(runId, { nodeId: "a", status: "passed", duration: 1 })
    runs.appendNodeStatus(runId, "a", { status: "passed" })
    const before = runs.getById(runId)

    expect(runs.updateStatus(runId, "completed")).toBe(true)

    const after = runs.getById(runId)
    expect(after?.results).toEqual(before?.results)
    expect(after?.nodeStatuses).toEqual(before?.nodeStatuses)
  })

  it("reads a run's status alone, or undefined for a missing id", () => {
    const { runId } = seedRun()
    expect(runs.getStatus(runId)).toBe("pending")
    expect(runs.updateStatus(runId, "running")).toBe(true)
    expect(runs.getStatus(runId)).toBe("running")
    expect(runs.getStatus("nope")).toBeUndefined()
  })

  it("records the workflow revision a run executes after it was created", () => {
    const { workflowId, runId } = seedRun()
    const rev = workflows.getById(workflowId)!.rev
    expect(runs.getById(runId)?.workflowRev).toBeNull()

    runs.setWorkflowRev(runId, rev + 1)

    expect(runs.getById(runId)?.workflowRev).toBe(rev + 1)
    expect(runs.listByWorkflow(workflowId, workflows.getById(workflowId)!.workspaceId).items[0]?.workflowRev).toBe(rev + 1)
  })

  it("lists by workflow and finds the latest failed run", () => {
    const { workflowId } = seedRun()
    const workspaceId = workflows.getById(workflowId)!.workspaceId
    const failed = runs.create({ workspaceId, workflowId })
    runs.updateStatus(failed.runId, "failed", "kaboom")

    expect(runs.listByWorkflow(workflowId, workspaceId).total).toBe(2)
    const latestFailed = runs.getLatestFailedRun(workflowId, workspaceId)
    expect(latestFailed?.runId).toBe(failed.runId)
    expect(latestFailed?.error).toBe("kaboom")
  })

  it("scopes run reads to the workspace, hiding another workspace's runs", () => {
    const { workflowId, workspaceId } = seedRun()
    const failed = runs.create({ workspaceId, workflowId })
    runs.updateStatus(failed.runId, "failed", "kaboom")
    const otherWorkspaceId = seedWorkspace()

    // Same workflowId, wrong workspace: a foreign caller sees nothing.
    expect(runs.listByWorkflow(workflowId, otherWorkspaceId).total).toBe(0)
    expect(runs.getLatestRun(workflowId, otherWorkspaceId)).toBeUndefined()
    expect(runs.getLatestFailedRun(workflowId, otherWorkspaceId)).toBeUndefined()
  })

  it("adapts old run metadata defaults and aggregate assertion results on read", () => {
    const { runId } = seedRun()
    db.kvStore.set("UPDATE runs SET response_metadata_json = '{}' WHERE id = ?", [runId])
    db.kvStore.set("INSERT INTO run_node_results (run_id, node_id, result_json) VALUES (?, ?, ?)", [
      runId,
      "assert_1",
      JSON.stringify({
        nodeId: "assert_1",
        status: "failed",
        duration: 4,
        assertions: [{ outcome: "fail", message: "actual: sensitive-value" }],
      }),
    ])

    const run = runs.getById(runId)
    expect(run?.trigger).toBe("manual")
    expect(run?.resolvedSecrets).toEqual([])
    expect(run?.results[0]?.assertions).toEqual([expect.objectContaining({
      ruleIndex: 0,
      outcome: "fail",
      reasonCode: "legacy-result",
      actualState: "not-evaluated",
    })])
    expect(JSON.stringify(run?.results[0]?.assertions)).not.toContain("sensitive-value")
  })

  it("getNodeResults returns undefined for unknown runs and foreign workspaces", () => {
    const { runId } = seedRun()
    const otherWorkspaceId = seedWorkspace()
    expect(runs.getNodeResults("unknown-run", otherWorkspaceId, ["n"])).toBeUndefined()
    expect(runs.getNodeResults(runId, otherWorkspaceId, ["n"])).toBeUndefined()
  })

  it("getNodeResults returns the header and no results for an empty node id list", () => {
    const { workspaceId, workflowId, runId } = seedRun()
    expect(runs.getNodeResults(runId, workspaceId, [])).toEqual({
      runId,
      workflowId,
      status: "pending",
      results: [],
    })
  })

  it("getNodeResults binds requested ids safely, keeps rowid order, ignores unknown ids and dedups", () => {
    const { workspaceId, runId } = seedRun()
    const ids = ["a'b", "100%", "x'; DROP TABLE runs; --", "other"]
    for (const nodeId of ids) runs.upsertNodeResult(runId, { nodeId, status: "passed", duration: 1 })
    const selected = runs.getNodeResults(runId, workspaceId, [
      "x'; DROP TABLE runs; --",
      "missing",
      "a'b",
      "x'; DROP TABLE runs; --",
      "100%",
    ])
    expect(selected?.results.map((result) => result.nodeId)).toEqual([
      "a'b",
      "100%",
      "x'; DROP TABLE runs; --",
    ])
    expect(selected?.results.map((result) => result.nodeId)).not.toContain("other")
    expect(runs.getById(runId)).toBeDefined()
  })

  it("getNodeResults normalizes legacy aggregate assertions like the full read", () => {
    const { workspaceId, runId } = seedRun()
    db.kvStore.set("INSERT INTO run_node_results (run_id, node_id, result_json) VALUES (?, ?, ?)", [
      runId,
      "assert_1",
      JSON.stringify({
        nodeId: "assert_1",
        status: "failed",
        duration: 4,
        assertions: [{ outcome: "fail", message: "actual: sensitive-value" }],
      }),
    ])
    const selected = runs.getNodeResults(runId, workspaceId, ["assert_1"])
    expect(selected?.results[0]).toEqual(runs.getById(runId)?.results[0])
    expect(JSON.stringify(selected?.results[0]?.assertions)).not.toContain("sensitive-value")
  })

  it("reads an old run row whose metadata blob is empty", () => {
    const { runId } = seedRun()
    db.kvStore.set("UPDATE runs SET response_metadata_json = '{}' WHERE id = ?", [runId])

    expect(runs.getById(runId)).toMatchObject({
      trigger: "manual",
      results: [],
      failedNodes: null,
      resolvedSecrets: [],
    })
  })

  // listRunSummaries lifts trigger/duration/failedNodes/results-length out of
  // the metadata blob in SQL instead of parsing it. This pins those four to the
  // full-row path across pages, for runs with and without failures/results and
  // for an old-build row whose metadata keys are absent entirely.
  it("summarizes run history identically to the full-row read, including old rows", () => {
    const { workspaceId, workflowId, runId: withResults } = seedRun()
    runs.update(withResults, {
      status: "failed",
      trigger: "schedule",
      duration: 12,
      results: [
        { nodeId: "n0", status: "failed", duration: 3 },
        { nodeId: "n1", status: "passed", duration: 4 },
      ],
      failedNodes: ["n0"],
    })
    const clean = runs.create({ workspaceId, workflowId }).runId
    runs.update(clean, { status: "completed", results: [{ nodeId: "n0", status: "passed", duration: 1 }] })
    const empty = runs.create({ workspaceId, workflowId }).runId
    const legacy = runs.create({ workspaceId, workflowId }).runId
    db.kvStore.set("UPDATE runs SET response_metadata_json = '{}' WHERE id = ?", [legacy])

    const seen: string[] = []
    let cursor: { createdAt: string; runId: string } | undefined
    for (;;) {
      const page = runs.listRunSummaries(workspaceId, { workflowId }, cursor, 2)
      for (const item of page.items) {
        const full = runs.getById(item.runId)!
        expect(item.trigger).toBe(full.trigger)
        expect(item.duration).toBe(full.duration)
        expect(item.failedNodes).toEqual(full.failedNodes ?? [])
        expect(item.failedNodeCount).toBe((full.failedNodes ?? []).length)
        expect(item.nodeCount).toBe(full.results.length)
        seen.push(item.runId)
      }
      if (!page.hasMore) break
      const last = page.items[page.items.length - 1]!
      cursor = { createdAt: last.createdAt, runId: last.runId }
    }
    expect(seen).toHaveLength(4)
    expect(new Set(seen).size).toBe(4)

    // Spot-check the two extremes the SQL lift has to get right on its own:
    // a schedule-triggered failure with results, and a keyless legacy row.
    const rows = new Map(runs.listRunSummaries(workspaceId, { workflowId }, undefined, 10).items.map((r) => [r.runId, r]))
    expect(rows.get(withResults)).toMatchObject({ trigger: "schedule", duration: 12, nodeCount: 2, failedNodeCount: 1 })
    expect(rows.get(empty)).toMatchObject({ trigger: "manual", duration: null, nodeCount: 0, failedNodes: [] })
    expect(rows.get(legacy)).toMatchObject({ trigger: "manual", duration: null, nodeCount: 0, failedNodes: [] })
  })
})

describe("RunRepository storage and retention", () => {
  function seedWorkflow(): { workspaceId: string; workflowId: string } {
    const workspaceId = seedWorkspace()
    return { workspaceId, workflowId: workflows.create({ workspaceId, name: "wf" }).workflowId }
  }

  function count(sql: string, params: readonly string[]): number {
    return db.kvStore.get<{ n: number }>(sql, [...params])!.n
  }

  it("stores each node result as its own row: upserts replace in place and keep completion order", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const { runId } = runs.create({ workspaceId, workflowId })
    runs.upsertNodeResult(runId, { nodeId: "a", status: "running", duration: 1 })
    runs.upsertNodeResult(runId, { nodeId: "b", status: "passed", duration: 2 })
    runs.upsertNodeResult(runId, { nodeId: "a", status: "failed", duration: 3 })

    expect(runs.getById(runId)!.results.map((r) => [r.nodeId, r.status])).toEqual([["a", "failed"], ["b", "passed"]])
    expect(count("SELECT count(*) AS n FROM run_node_results WHERE run_id = ?", [runId])).toBe(2)
    // The metadata blob no longer carries results at all.
    expect(db.kvStore.get<{ r: string | null }>("SELECT response_metadata_json -> '$.results' AS r FROM runs WHERE id = ?", [runId])!.r)
      .toBeNull()

    // Final evidence replaces the per-node rows with the executor's own list.
    runs.updateExecutionEvidence(runId, {
      results: [{ nodeId: "b", status: "passed", duration: 2 }],
      extractedVariables: {},
      failedNodes: [],
      failureMessage: null,
    })
    expect(runs.getById(runId)!.results.map((r) => r.nodeId)).toEqual(["b"])
  })

  it("writes only the results that differ when a run finishes, keeping the final order", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const { runId } = runs.create({ workspaceId, workflowId })
    const result = (nodeId: string, duration = 1) => ({ nodeId, status: "passed" as const, duration })
    const finish = (results: ReturnType<typeof result>[]): number => {
      const changes = () => db.kvStore.get<{ n: number }>("SELECT total_changes() AS n")!.n
      const before = changes()
      runs.updateExecutionEvidence(runId, { results, extractedVariables: {}, failedNodes: [], failureMessage: null })
      return changes() - before
    }
    const stored = () => runs.getById(runId)!.results.map((r) => [r.nodeId, r.duration])
    for (const nodeId of ["a", "b", "c"]) runs.upsertNodeResult(runId, result(nodeId))

    // Only the run row, counted twice with its touch trigger.
    expect(finish([result("a"), result("b"), result("c")])).toBe(2)

    // "a" changed, "b" removed, "d" missing.
    expect(finish([result("a", 2), result("c"), result("d")])).toBe(5)
    expect(stored()).toEqual([["a", 2], ["c", 1], ["d", 1]])

    // Completion order differs from the final order.
    finish([result("c"), result("a", 2), result("d")])
    expect(stored()).toEqual([["c", 1], ["a", 2], ["d", 1]])
  })

  const withBody = (nodeId: string, body: JsonValue) => ({
    nodeId,
    status: "passed" as const,
    duration: 1,
    response: { statusCode: 200, body, headers: {} },
  })
  const blobs = (): number => count("SELECT count(*) AS n FROM run_blobs", [])
  const finishWith = (runId: string, results: readonly RunResult[]): void =>
    runs.updateExecutionEvidence(runId, { results, extractedVariables: {}, failedNodes: [], failureMessage: null })

  it("stores large bodies apart and puts them back on every read, in the same key order", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const { runId } = runs.create({ workspaceId, workflowId })
    const text = "délai 東京 😀 \u0000 \"quoted\"\n".repeat(1000)
    const results: RunResult[] = [
      withBody("text", text),
      withBody("object", { zeta: text, alpha: [1, 2.5, null, true] }),
      withBody("small", { ok: true }),
      withBody("nothing", null),
      { nodeId: "browser", status: "failed", duration: 2, browser: { action: "click", ariaSnapshot: text, url: "http://app.test" } },
    ]
    for (const result of results) runs.upsertNodeResult(runId, result)

    expect(blobs()).toBe(2) // "text" and the snapshot are one text
    expect(count("SELECT count(*) AS n FROM run_node_blobs", [])).toBe(3)
    expect(count("SELECT max(length(result_json)) AS n FROM run_node_results", [])).toBeLessThan(500)

    const reads = (): unknown[] => [
      runs.getById(runId)!.results,
      runs.listByWorkflow(workflowId, workspaceId).items[0]!.results,
      runs.listByWorkspace(workspaceId).items[0]!.results,
      runs.getLatestRun(workflowId, workspaceId)!.results,
      runs.getNodeResults(runId, workspaceId, results.map((r) => r.nodeId))!.results,
    ]
    const expectStored = (expected: readonly RunResult[], read: unknown[]): void => {
      const json = JSON.stringify(expected.map((result) => RunResultSchema.parse(result)))
      for (const got of read) expect(JSON.stringify(got)).toBe(json)
    }
    expectStored(results, [...reads(), runs.listNonTerminal()[0]!.results])
    expect(runs.getNodeResults(runId, workspaceId, ["small", "object"])!.results.map((r) => r.nodeId)).toEqual(["object", "small"])

    // A final order unlike the completion order moves the rows, bodies and all.
    const reordered = [...results].reverse()
    finishWith(runId, reordered)
    runs.updateStatus(runId, "failed", "boom")
    expectStored(reordered, [...reads(), runs.getLatestFailedRun(workflowId, workspaceId)!.results])
    expect(blobs()).toBe(2)
  })

  it("keeps a body two runs share once, until the last of them goes", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const body = "x".repeat(BLOB_THRESHOLD_BYTES)
    const ids = [1, 2].map(() => {
      const { runId } = runs.create({ workspaceId, workflowId })
      runs.upsertNodeResult(runId, withBody("n", body))
      runs.updateStatus(runId, "completed")
      return runId
    })
    expect(blobs()).toBe(1)

    runs.delete(ids[0]!, workspaceId)
    expect(blobs()).toBe(1)
    expect(runs.getById(ids[1]!)!.results[0]!.response).toMatchObject({ body })

    runs.delete(ids[1]!, workspaceId)
    expect(blobs()).toBe(0)
    expect(count("SELECT count(*) AS n FROM run_node_blobs", [])).toBe(0)
  })

  it("drops the earlier, less masked copy of a body when the final evidence replaces it", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const { runId } = runs.create({ workspaceId, workflowId })
    const filler = "x".repeat(BLOB_THRESHOLD_BYTES)
    // Stored as the node completed, before the secret was known.
    runs.upsertNodeResult(runId, withBody("n", `${filler} token=hunter2`))

    finishWith(runId, [withBody("n", `${filler} token=<SECRET>`)])

    const stored = db.kvStore.query<{ body: Buffer }>("SELECT body FROM run_blobs")
    expect(stored.map((row) => decompressText(row.body))).toEqual([JSON.stringify(`${filler} token=<SECRET>`)])

    // Masked to below the threshold, it goes back inline and no blob stays.
    finishWith(runId, [withBody("n", "<SECRET>")])
    expect(blobs()).toBe(0)
    expect(runs.getById(runId)!.results[0]!.response).toMatchObject({ body: "<SECRET>" })

    finishWith(runId, [withBody("n", filler)])
    runs.clearNodeResults(runId)
    expect(blobs()).toBe(0)
  })

  it("ignores a node result for a run that no longer exists", () => {
    runs.upsertNodeResult("missing", { nodeId: "a", status: "passed", duration: 1 })
    expect(count("SELECT count(*) AS n FROM run_node_results", [])).toBe(0)
  })

  it("keeps the newest runs per workflow when a run finishes, deleting older ones with their rows", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const other = workflows.create({ workspaceId, name: "other" }).workflowId
    const otherRun = runs.create({ workspaceId, workflowId: other }).runId
    runs.updateStatus(otherRun, "completed")

    // A run still in progress is never pruned, but counts toward the newest N.
    const live = runs.create({ workspaceId, workflowId }).runId
    db.kvStore.set("UPDATE runs SET createdAt = '2031-01-01T00:00:00.000Z' WHERE id = ?", [live])
    runs.updateStatus(live, "running")
    const ids: string[] = []
    for (let i = 0; i < DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 2; i += 1) {
      const runId = runs.create({ workspaceId, workflowId }).runId
      // Distinct creation times: runs created within one millisecond tie.
      db.kvStore.set("UPDATE runs SET createdAt = ? WHERE id = ?", [new Date(Date.UTC(2030, 0, 1, 0, 0, i)).toISOString(), runId])
      runs.upsertNodeResult(runId, withBody("n", "x".repeat(BLOB_THRESHOLD_BYTES)))
      runs.updateStatus(runId, "completed")
      ids.push(runId)
    }

    const kept = runs.listByWorkflow(workflowId, workspaceId).items.map((r) => r.runId)
    // The live run is the newest, so one fewer finished run is kept.
    expect(kept).toHaveLength(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    expect(kept).toContain(live)
    expect(kept).toEqual(expect.arrayContaining(ids.slice(-(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow - 1))))
    const pruned = ids.slice(0, ids.length - (DEFAULT_STORAGE_SETTINGS.runsPerWorkflow - 1))
    expect(pruned).toHaveLength(3)
    for (const runId of pruned) {
      expect(runs.getById(runId)).toBeUndefined()
      expect(count("SELECT count(*) AS n FROM run_node_results WHERE run_id = ?", [runId])).toBe(0)
      expect(count("SELECT count(*) AS n FROM run_node_blobs WHERE run_id = ?", [runId])).toBe(0)
    }
    // Another workflow's history is untouched.
    expect(runs.getById(otherRun)).toBeDefined()
  })

  it("counts a data-driven run's iterations as one run when pruning history", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const at = (runId: string, second: number): void =>
      db.kvStore.set("UPDATE runs SET createdAt = ? WHERE id = ?", [new Date(Date.UTC(2030, 0, 1, 0, 0, second)).toISOString(), runId])
    const singles: string[] = []
    for (let i = 0; i < DEFAULT_STORAGE_SETTINGS.runsPerWorkflow; i += 1) {
      const runId = runs.create({ workspaceId, workflowId }).runId
      at(runId, i)
      runs.updateStatus(runId, "completed")
      singles.push(runId)
    }
    const rows = DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 50
    const iterations: string[] = []
    for (let index = 1; index <= rows; index += 1) {
      const runId = runs.create({ workspaceId, workflowId, iteration: { groupId: "grp", index, count: rows } }).runId
      at(runId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + index)
      runs.updateStatus(runId, "completed")
      iterations.push(runId)
    }

    // Every iteration survives, and the group evicts only the oldest single run.
    for (const runId of iterations) expect(runs.getById(runId)).toBeDefined()
    expect(runs.getById(singles[0]!)).toBeUndefined()
    for (const runId of singles.slice(1)) expect(runs.getById(runId)).toBeDefined()
  })

  const at = (runId: string, second: number): void =>
    db.kvStore.set("UPDATE runs SET createdAt = ? WHERE id = ?", [new Date(Date.UTC(2030, 0, 1, 0, 0, second)).toISOString(), runId])
  const groupCount = (workflowId: string): number =>
    count("SELECT count(DISTINCT coalesce(response_metadata_json ->> '$.iteration.groupId', id)) AS n FROM runs WHERE workflow_id = ?", [workflowId])
  function seedSingles(workspaceId: string, workflowId: string, n: number): string[] {
    const singles: string[] = []
    for (let i = 0; i < n; i += 1) {
      const runId = runs.create({ workspaceId, workflowId }).runId
      at(runId, i)
      runs.updateStatus(runId, "completed")
      singles.push(runId)
    }
    return singles
  }

  it("skips history pruning when a load run iteration finishes", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const singles = seedSingles(workspaceId, workflowId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    const { runId } = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 1, count: 1, load: true } })
    at(runId, 1000)
    runs.updateStatus(runId, "running")
    runs.updateStatus(runId, "completed")
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 1)
    expect(runs.getById(singles[0]!)).toBeDefined()
  })

  it("prunes history when a data-driven iteration finishes", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const singles = seedSingles(workspaceId, workflowId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    const { runId } = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 1, count: 1 } })
    at(runId, 1000)
    runs.updateStatus(runId, "completed")
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    expect(runs.getById(singles[0]!)).toBeUndefined()
  })

  it("prunes on demand, keeping the newest groups, live rows and other workflows", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const other = workflows.create({ workspaceId, name: "other" }).workflowId
    const otherRun = runs.create({ workspaceId, workflowId: other }).runId
    runs.updateStatus(otherRun, "completed")
    const singles = seedSingles(workspaceId, workflowId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    for (const runId of singles.slice(0, 2)) {
      runs.upsertNodeResult(runId, withBody("n", "x".repeat(BLOB_THRESHOLD_BYTES)))
    }
    const live = runs.create({ workspaceId, workflowId, status: "running" }).runId
    at(live, 500)
    const liveLoad = runs.create({ workspaceId, workflowId, status: "running", iteration: { groupId: "g", index: 1, count: 1, load: true } }).runId
    at(liveLoad, 501)
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 2)

    runs.pruneHistory(workflowId)
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    expect(runs.getById(live)).toBeDefined()
    expect(runs.getById(liveLoad)).toBeDefined()
    for (const runId of singles.slice(0, 2)) {
      expect(runs.getById(runId)).toBeUndefined()
      expect(count("SELECT count(*) AS n FROM run_node_results WHERE run_id = ?", [runId])).toBe(0)
      expect(count("SELECT count(*) AS n FROM run_node_blobs WHERE run_id = ?", [runId])).toBe(0)
    }
    expect(runs.getById(otherRun)).toBeDefined()
  })

  it("lets a load group finish without pruning, then prunes once on demand", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const singles = seedSingles(workspaceId, workflowId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    const loadIds: string[] = []
    for (let i = 0; i < 150; i += 1) {
      const runId = runs.create({ workspaceId, workflowId, iteration: { groupId: "load", index: i + 1, count: 150, load: true } }).runId
      at(runId, 1000 + i)
      runs.updateStatus(runId, "completed")
      loadIds.push(runId)
    }
    for (const runId of loadIds) expect(runs.getById(runId)).toBeDefined()
    for (const runId of singles) expect(runs.getById(runId)).toBeDefined()

    runs.pruneHistory(workflowId)
    for (const runId of loadIds) expect(runs.getById(runId)).toBeDefined()
    expect(runs.getById(singles[0]!)).toBeUndefined()
    for (const runId of singles.slice(1)) expect(runs.getById(runId)).toBeDefined()
  })

  it("does not prune when a load iteration is interrupted or cancelled", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    seedSingles(workspaceId, workflowId, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
    const interrupted = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 1, count: 1, load: true } }).runId
    at(interrupted, 1000)
    runs.updateStatus(interrupted, "interrupted")
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 1)
    const cancelled = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 1, count: 1, load: true } }).runId
    at(cancelled, 1001)
    runs.updateStatus(cancelled, "cancelled")
    expect(groupCount(workflowId)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow + 1)
  })

  it("round-trips the load marker on iterations", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const loadRun = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 1, count: 2, load: true } }).runId
    expect(runs.getById(loadRun)?.iteration?.load).toBe(true)
    expect(runs.getEventIdentity(loadRun)?.iteration?.load).toBe(true)
    const summary = runs.listRunSummaries(workspaceId, { workflowId }, undefined, 10).items.find((row) => row.runId === loadRun)
    expect(summary?.iteration?.load).toBe(true)

    const dataRun = runs.create({ workspaceId, workflowId, iteration: { groupId: "g", index: 2, count: 2 } }).runId
    expect(runs.getById(dataRun)?.iteration).toEqual({ groupId: "g", index: 2, count: 2 })
  })

  it("pruneHistory deletes nothing when there is little or no history", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    expect(runs.pruneHistory(workflowId)).toBeUndefined()
    const ids = Array.from({ length: 5 }, (_, i) => {
      const runId = runs.create({ workspaceId, workflowId }).runId
      at(runId, i)
      runs.updateStatus(runId, "completed")
      return runId
    })
    runs.pruneHistory(workflowId)
    for (const runId of ids) expect(runs.getById(runId)).toBeDefined()
  })

  it("deletes one finished run or clears a workflow's finished runs, scoped to the workspace, sparing live runs", () => {
    const { workspaceId, workflowId } = seedWorkflow()
    const done = runs.create({ workspaceId, workflowId }).runId
    runs.updateStatus(done, "failed")
    const live = runs.create({ workspaceId, workflowId }).runId
    runs.updateStatus(live, "running")
    const foreign = seedWorkspace()

    expect(runs.delete(done, foreign)).toBe(false)
    expect(runs.delete(live, workspaceId)).toBe(false)
    expect(runs.delete(done, workspaceId)).toBe(true)
    expect(runs.getById(done)).toBeUndefined()

    const another = runs.create({ workspaceId, workflowId }).runId
    runs.updateStatus(another, "completed")
    expect(runs.deleteByWorkflow(workflowId, foreign)).toBe(0)
    expect(runs.deleteByWorkflow(workflowId, workspaceId)).toBe(1)
    expect(runs.listByWorkflow(workflowId, workspaceId).items.map((r) => r.runId)).toEqual([live])
  })
})

describe("EnvironmentRepository", () => {
  it("normalizes swaggerDocUrl and manages variables", () => {
    const workspaceId = seedWorkspace()
    const env = environments.create({ workspaceId, name: "dev", swaggerDocUrl: "   " })
    expect(env.swaggerDocUrl).toBeNull()

    const withVar = environments.setVariable(env.environmentId, "host", "api.dev")
    expect(withVar?.variables).toEqual({ host: "api.dev" })
    expect(withVar?.rev).toBeGreaterThan(env.rev)

    const cleared = environments.deleteVariable(env.environmentId, "host")
    expect(cleared?.variables).toEqual({})
  })

  it("resolves inherited variables base-first, override-last, across a multi-level chain", () => {
    const workspaceId = seedWorkspace()
    const base = environments.create({ workspaceId, name: "base", variables: { host: "api.base", region: "eu" } })
    const mid = environments.create({
      workspaceId,
      name: "mid",
      baseEnvironmentId: base.environmentId,
      variables: { host: "api.mid" },
    })
    const leaf = environments.create({
      workspaceId,
      name: "leaf",
      baseEnvironmentId: mid.environmentId,
      variables: { token: "leaf-token" },
    })

    expect(environments.resolveEffectiveVariables(leaf.environmentId)).toEqual({
      host: "api.mid",
      region: "eu",
      token: "leaf-token",
    })
    expect(environments.resolveEffectiveVariables(base.environmentId)).toEqual(base.variables)
  })

  it("stops walking the base chain instead of looping when a cycle is present on disk", () => {
    const workspaceId = seedWorkspace()
    const a = environments.create({ workspaceId, name: "a", variables: { k: "a" } })
    const b = environments.create({ workspaceId, name: "b", baseEnvironmentId: a.environmentId, variables: { k: "b" } })
    // Force a cycle directly through the repository, bypassing service-level validation,
    // to prove the depth-bounded walk in resolveEffectiveVariables can't hang or overflow.
    environments.update(a.environmentId, { baseEnvironmentId: b.environmentId })

    expect(() => environments.resolveEffectiveVariables(a.environmentId)).not.toThrow()
  })
})

describe("NodePresetRepository", () => {
  it("tells its observer the workspace of every create, update and delete", () => {
    const heard: string[] = []
    const observed = new NodePresetRepository(db.kvStore, (workspaceId) => heard.push(workspaceId))
    const { workspaceId } = workspaces.create({ name: "Observed", slug: "observed" })

    const { presetId } = observed.create({ workspaceId, name: "Login", nodeType: "http-request" })
    observed.update(presetId, { name: "Sign in" })
    observed.delete(presetId)

    expect(heard).toEqual([workspaceId, workspaceId, workspaceId])
  })
  it("round-trips a preset by id and lists a workspace's presets by name", () => {
    const workspaceId = seedWorkspace()
    const auth = presets.create({
      workspaceId,
      name: "Standard auth headers",
      nodeType: "http-request",
      config: { headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }] },
    })
    expect(auth).toMatchObject({ workspaceId, name: "Standard auth headers", nodeType: "http-request", rev: 1 })
    expect(presets.getById(auth.presetId)?.config).toEqual({
      headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }],
    })

    presets.create({ workspaceId, name: "Always wait", nodeType: "delay", config: { duration: 500 } })
    expect(presets.listByWorkspace(workspaceId).items.map((p) => p.name)).toEqual([
      "Always wait",
      "Standard auth headers",
    ])
  })

  it("scopes listByWorkspace to one workspace", () => {
    const wsA = seedWorkspace()
    const wsB = seedWorkspace()
    presets.create({ workspaceId: wsA, name: "A", nodeType: "delay" })
    presets.create({ workspaceId: wsB, name: "B", nodeType: "delay" })

    expect(presets.listByWorkspace(wsA).items.map((p) => p.name)).toEqual(["A"])
    expect(presets.listByWorkspace(wsB).total).toBe(1)
  })

  it("canonicalises a legacy string headers config on write, like the workflow graph does", () => {
    const workspaceId = seedWorkspace()
    const created = presets.create({
      workspaceId,
      name: "Legacy",
      nodeType: "http-request",
      // The pre-canonical shape the importers and older canvas paths produced.
      config: { headers: "Accept: application/json\nX-Trace: 1" } as never,
    })

    expect(created.config).toEqual({
      headers: [
        { key: "Accept", value: "application/json" },
        { key: "X-Trace", value: "1" },
      ],
    })
  })

  it("updates name/config and bumps rev; returns undefined for unknown ids", () => {
    const workspaceId = seedWorkspace()
    const created = presets.create({ workspaceId, name: "Wait", nodeType: "delay", config: { duration: 100 } })

    const updated = presets.update(created.presetId, { name: "Wait longer", config: { duration: 2000 } })
    expect(updated).toMatchObject({ name: "Wait longer", config: { duration: 2000 } })
    expect(updated?.rev).toBeGreaterThan(created.rev)

    expect(presets.update("nope", { name: "x" })).toBeUndefined()
    expect(presets.delete("nope")).toBe(false)
    expect(presets.delete(created.presetId)).toBe(true)
    expect(presets.getById(created.presetId)).toBeUndefined()
  })

  it("is deleted with its workspace (FK cascade)", () => {
    const workspaceId = seedWorkspace()
    const created = presets.create({ workspaceId, name: "Doomed", nodeType: "delay" })
    workspaces.delete(workspaceId)
    expect(presets.getById(created.presetId)).toBeUndefined()
  })
})

describe("CollectionRepository", () => {
  it("tracks workflow counts and never goes negative", () => {
    const workspaceId = seedWorkspace()
    const collection = collections.create({ workspaceId, name: "suite" })
    expect(collection.workflowCount).toBe(0)

    expect(collections.incrementWorkflowCount(collection.collectionId)?.workflowCount).toBe(1)
    expect(collections.decrementWorkflowCount(collection.collectionId)?.workflowCount).toBe(0)
    expect(collections.decrementWorkflowCount(collection.collectionId)?.workflowCount).toBe(0)
    expect(collections.setWorkflowCount(collection.collectionId, 5)?.workflowCount).toBe(5)
  })
})
