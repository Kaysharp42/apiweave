import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { AssertionAuthoringService } from "../assertion_authoring_service"
import { RunService } from "../run_service"
import { ScopeResolver } from "../scope_resolver"
import { WorkflowService } from "../workflow_service"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflowRepository: WorkflowRepository
let runRepository: RunRepository
let workflowService: WorkflowService
let authoring: AssertionAuthoringService

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflowRepository = new WorkflowRepository(db.kvStore)
  runRepository = new RunRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: () => false,
  })
  workflowService = new WorkflowService(workflowRepository, scopeResolver)
  const runService = new RunService(runRepository, scopeResolver)
  authoring = new AssertionAuthoringService(workflowService, runService)
})

afterEach(() => db.close())

async function seedWorkflow() {
  const workspaceId = workspaces.create({ name: "Local", slug: "local" }).workspaceId
  const workflow = await workflowService.create(workspaceId, {
    name: "Assertions",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
      { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: { method: "GET", url: "https://example.test" } },
      {
        nodeId: "assert-a",
        type: "assertion",
        position: { x: 200, y: 0 },
        config: { assertions: [{ source: "status", path: "", operator: "notEquals", expectedValue: 500 }] },
      },
      {
        nodeId: "assert-b",
        type: "assertion",
        position: { x: 200, y: 100 },
        config: { assertions: [{ source: "prev", path: "response.body.ready", operator: "exists" }] },
      },
      { nodeId: "end", type: "end", position: { x: 300, y: 0 }, config: {} },
    ],
    edges: [
      { edgeId: "e1", source: "start", target: "request" },
      { edgeId: "e2", source: "request", target: "assert-a" },
      { edgeId: "e3", source: "request", target: "assert-b" },
      { edgeId: "e4", source: "assert-a", target: "end" },
    ],
  })
  return { workspaceId, workflow }
}

describe("AssertionAuthoringService", () => {
  it("derives deterministic candidates without copying observed body values", async () => {
    const secret = "observed-body-value-must-not-be-copied"
    const { workspaceId, workflow } = await seedWorkflow()
    const run = runRepository.create({ workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      results: [{
        nodeId: "request",
        status: "passed",
        duration: 143,
        response: {
          statusCode: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
          body: { ready: true, token: secret },
        },
      }],
    })

    const result = await authoring.suggest(workspaceId, workflow.workflowId, run.runId, "request")
    const serialized = JSON.stringify(result)
    expect(result.suggestions.map((suggestion) => suggestion.id)).toEqual([
      "status-observed",
      "status-success-range",
      "content-type-family",
      "body-ready-exists",
      "body-token-exists",
      "body-count",
      "response-time-budget",
    ])
    expect(serialized).not.toContain(secret)
    expect(result.suggestions.find((suggestion) => suggestion.id === "response-time-budget")?.rules).toEqual([
      { source: "prev", path: "response.duration", operator: "lte", expectedValue: 200 },
    ])
    expect(result.suggestions.find((suggestion) => suggestion.id === "body-count")).toMatchObject({
      overfitRisk: "high",
      confidence: "low",
    })
  })

  it("returns a safe preview and rejects secret-looking literals or missing evidence paths", async () => {
    const secret = "Bearer value-that-must-not-cross"
    const { workspaceId, workflow } = await seedWorkflow()
    const run = runRepository.create({ workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      results: [{
        nodeId: "request",
        status: "passed",
        duration: 20,
        response: { statusCode: 204, headers: {}, body: { ready: true } },
      }],
    })

    const result = await authoring.validate(workspaceId, workflow.workflowId, "request", [
      { source: "status", path: "ignored", operator: "equals", expectedValue: 204 },
      { source: "prev", path: "body.token", operator: "equals", expectedValue: secret },
      { source: "prev", path: "response.body.missing", operator: "exists" },
    ], run.runId)

    expect(result.valid).toBe(false)
    expect(result.compatible).toBe(false)
    expect(result.rules).toEqual([{ source: "status", path: "", operator: "equals", expectedValue: 204 }, {
      source: "prev",
      path: "response.body.missing",
      operator: "exists",
    }])
    expect(result.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["unsafe_literal", "path_missing"]))
    expect(result.preview).toEqual([])
    expect(JSON.stringify(result)).not.toContain(secret)

    const safe = await authoring.validate(workspaceId, workflow.workflowId, "request", [
      { source: "prev", path: "body.ready", operator: "exists" },
    ], run.runId)

    // The runner trims placeholders, so a spaced reference is a reference, not a literal.
    const spacedRef = await authoring.validate(workspaceId, workflow.workflowId, "request", [
      { source: "prev", path: "body.token", operator: "equals", expectedValue: "{{ secrets.TOKEN }}" },
    ])
    expect(spacedRef.issues.map((issue) => issue.code)).not.toContain("unsafe_literal")
    expect(safe).toMatchObject({
      valid: true,
      compatible: true,
      rules: [{ source: "prev", path: "response.body.ready", operator: "exists" }],
      preview: ["prev response.body.ready exists"],
    })
  })

  it("applies only the target node and rejects stale revisions without losing concurrent edits", async () => {
    const { workspaceId, workflow } = await seedWorkflow()
    const applied = await authoring.apply(
      workspaceId,
      workflow.workflowId,
      workflow.rev,
      "assert-a",
      "append",
      [{ source: "status", path: "", operator: "equals", expectedValue: 200 }],
    )

    expect(applied.revision).toBe(workflow.rev + 1)
    const target = applied.workflow.nodes.find((node) => node.nodeId === "assert-a")
    const untouched = applied.workflow.nodes.find((node) => node.nodeId === "assert-b")
    expect(target?.config?.assertions).toEqual([
      { source: "status", path: "", operator: "notEquals", expectedValue: 500 },
      { source: "status", path: "", operator: "equals", expectedValue: 200 },
    ])
    expect(untouched?.config?.assertions).toEqual([
      { source: "prev", path: "response.body.ready", operator: "exists" },
    ])

    const concurrent = workflowRepository.update(workflow.workflowId, { name: "Renderer edit" })!
    await expect(authoring.apply(
      workspaceId,
      workflow.workflowId,
      applied.revision,
      "assert-a",
      "replace",
      [{ source: "status", path: "", operator: "equals", expectedValue: 201 }],
    )).rejects.toMatchObject({ code: "conflict" })

    const persisted = workflowRepository.getById(workflow.workflowId)!
    expect(persisted.name).toBe("Renderer edit")
    expect(persisted.rev).toBe(concurrent.rev)
    expect(persisted.nodes.find((node) => node.nodeId === "assert-a")?.config?.assertions).toEqual(
      target?.config?.assertions,
    )
  })

  // Regression: `expectedValue: false` (and `0`, `""`) was accepted here but
  // blocked at the canvas run gate via a truthiness check. The authoring
  // service always used a *presence* check (`=== undefined`); lock that in so
  // falsy-but-present `expectedValue` survives validate without an
  // `expected_required` issue.
  it.each([
    ["boolean false", { source: "prev", path: "body.flag", operator: "equals", expectedValue: false }],
    ["number zero", { source: "prev", path: "body.count", operator: "equals", expectedValue: 0 }],
    ["empty string", { source: "prev", path: "body.error", operator: "equals", expectedValue: "" }],
    ["notEquals true", { source: "prev", path: "body.flag", operator: "notEquals", expectedValue: true }],
  ] as const)("validates a falsy-but-present expectedValue (%s) as valid", async (_label, rule) => {
    const { workspaceId, workflow } = await seedWorkflow()
    const validated = await authoring.validate(
      workspaceId,
      workflow.workflowId,
      "request",
      [rule],
    )
    expect(validated.valid).toBe(true)
    expect(validated.issues.map((issue) => issue.code)).not.toContain("expected_required")
  })

  // `matchesSnapshot` compares against the baseline its first run records, so
  // it is the third value-less operator: requiring expectedValue blocked it.
  it("validates matchesSnapshot without an expectedValue", async () => {
    const { workspaceId, workflow } = await seedWorkflow()
    const validated = await authoring.validate(
      workspaceId,
      workflow.workflowId,
      "request",
      [{ source: "prev", path: "response.body", operator: "matchesSnapshot" }],
    )
    expect(validated.valid).toBe(true)
    expect(validated.issues.map((issue) => issue.code)).not.toContain("expected_required")
    expect(validated.preview).toEqual(["prev response.body matchesSnapshot"])
  })

  // The rule rebuild in `canonicalDraft` listed only source/path/operator/
  // expectedValue, so a snapshot rule's ignore list was dropped on the way to
  // both the validate echo and the stored rule — it compared more than asked.
  it("keeps a matchesSnapshot rule's ignorePaths through validate and apply", async () => {
    const { workspaceId, workflow } = await seedWorkflow()
    const rule = {
      source: "prev",
      path: "response.body",
      operator: "matchesSnapshot",
      ignorePaths: ["$..updatedAt"],
    } as const

    const validated = await authoring.validate(workspaceId, workflow.workflowId, "request", [rule])
    expect(validated.valid).toBe(true)
    expect(validated.rules).toEqual([rule])
    expect(validated.preview).toEqual(["prev response.body matchesSnapshot (ignoring $..updatedAt)"])

    const applied = await authoring.apply(workspaceId, workflow.workflowId, workflow.rev, "assert-b", "replace", [rule])
    const stored = applied.workflow.nodes.find((node) => node.nodeId === "assert-b")?.config?.assertions
    expect(stored).toEqual([rule])
  })

  // A browser step has a result of its own but no HTTP response, so it can
  // neither be an assertion's evidence source nor stand upstream of one.
  it("does not treat a browser step as a response source", async () => {
    const workspaceId = workspaces.create({ name: "Browser", slug: "browser" }).workspaceId
    const workflow = await workflowService.create(workspaceId, {
      name: "Page check",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "open", type: "browser", position: { x: 100, y: 0 }, config: { action: "navigate", url: "https://example.test" } },
        { nodeId: "assert", type: "assertion", position: { x: 200, y: 0 }, config: { assertions: [] } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "open" },
        { edgeId: "e2", source: "open", target: "assert" },
      ],
    })

    await expect(authoring.validate(workspaceId, workflow.workflowId, "open", [])).rejects.toMatchObject({ code: "not_found" })
    await expect(authoring.apply(workspaceId, workflow.workflowId, workflow.rev, "assert", "append", []))
      .rejects.toMatchObject({ code: "validation", message: "assertion node has no upstream response source" })
  })

  it("adds a response-time check to both requests of a call in one write, with a home revision", async () => {
    const workspaceId = workspaces.create({ name: "Response time", slug: "response-time" }).workspaceId
    const workflow = await workflowService.create(workspaceId, {
      name: "Orders",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "first", type: "http-request", position: { x: 100, y: 0 }, config: { method: "POST", url: "https://api.example.test/orders" } },
        { nodeId: "second", type: "http-request", position: { x: 100, y: 200 }, config: { method: "POST", url: "https://api.example.test/orders" } },
        { nodeId: "end", type: "end", position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "first" },
        { edgeId: "e2", source: "first", target: "end" },
        { edgeId: "e3", source: "start", target: "second" },
        { edgeId: "e4", source: "second", target: "end" },
      ],
    })

    const result = await authoring.addResponseTimeCheck(
      workspaceId,
      workflow.workflowId,
      { method: "POST", path: "/orders" },
      550,
      "home",
    )

    expect(result).toEqual({ workflowId: workflow.workflowId, added: 2, already: 0, blocked: [] })
    const updated = await workflowService.get(workspaceId, workflow.workflowId)
    expect(updated.rev).toBe(workflow.rev + 1)
    for (const requestId of ["first", "second"]) {
      const nextId = updated.edges.find((edge) => edge.source === requestId)?.target
      expect(updated.nodes.find((node) => node.nodeId === nextId)).toMatchObject({
        type: "assertion",
        label: "Responds within 550 ms",
        config: { assertions: [{ source: "prev", path: "response.duration", operator: "lte", expectedValue: 550 }] },
      })
    }
    expect(workflowRepository.revisions.list(workflow.workflowId)).toEqual([
      expect.objectContaining({ source: "home", workflowRev: workflow.rev }),
    ])
  })

  it("does not write when a response-time check was already there or cannot be added", async () => {
    const workspaceId = workspaces.create({ name: "Existing", slug: "existing" }).workspaceId
    const workflow = await workflowService.create(workspaceId, {
      name: "Orders",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "request-merge", type: "http-request", label: "Create order", position: { x: 100, y: 0 }, config: { method: "POST", url: "https://api.example.test/orders" } },
        { nodeId: "merge", type: "merge", position: { x: 300, y: 0 }, config: { strategy: "all" } },
        { nodeId: "request-already", type: "http-request", position: { x: 100, y: 200 }, config: { method: "POST", url: "https://api.example.test/orders" } },
        { nodeId: "check", type: "assertion", position: { x: 300, y: 200 }, config: { assertions: [{ source: "prev", path: "response.duration", operator: "lte", expectedValue: 500 }] } },
        { nodeId: "end", type: "end", position: { x: 600, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request-merge" },
        { edgeId: "e2", source: "request-merge", target: "merge" },
        { edgeId: "e3", source: "merge", target: "end" },
        { edgeId: "e4", source: "start", target: "request-already" },
        { edgeId: "e5", source: "request-already", target: "check" },
        { edgeId: "e6", source: "check", target: "end", sourceHandle: "pass" },
      ],
    })

    const result = await authoring.addResponseTimeCheck(
      workspaceId,
      workflow.workflowId,
      { method: "POST", path: "/orders" },
      550,
      "home",
    )

    expect(result).toEqual({
      workflowId: workflow.workflowId,
      added: 0,
      already: 1,
      blocked: [{ nodeId: "request-merge", label: "Create order", reason: "merge" }],
    })
    expect((await workflowService.get(workspaceId, workflow.workflowId)).rev).toBe(workflow.rev)
    expect(workflowRepository.revisions.list(workflow.workflowId)).toEqual([])
  })

  it("refuses a workflow in another workspace and a call it no longer makes", async () => {
    const workspaceId = workspaces.create({ name: "Here", slug: "here" }).workspaceId
    const otherId = workspaces.create({ name: "Other", slug: "other" }).workspaceId
    const workflow = await workflowService.create(workspaceId, {
      name: "Orders",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: { method: "GET", url: "https://api.example.test/orders" } },
        { nodeId: "end", type: "end", position: { x: 300, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "end" },
      ],
    })

    await expect(
      authoring.addResponseTimeCheck(otherId, workflow.workflowId, { method: "GET", path: "/orders" }, 550, "home"),
    ).rejects.toMatchObject({ code: "not_found" })
    await expect(
      authoring.addResponseTimeCheck(workspaceId, workflow.workflowId, { method: "GET", path: "/missing" }, 550, "home"),
    ).rejects.toThrow("this workflow no longer makes the call")
  })
})
