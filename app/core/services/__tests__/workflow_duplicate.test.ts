import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  RunRepository,
  SnapshotRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ScopeResolver } from "../scope_resolver"
import { WorkflowService } from "../workflow_service"
import { NotFoundError } from "../../ipc/errors"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let environments: EnvironmentRepository
let collections: CollectionRepository
let service: WorkflowService
let workspaceId: string

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  service = new WorkflowService(workflows, scopeResolver, collections, environments)
  workspaceId = workspaces.create({ name: "Local", slug: "local" }).workspaceId
})

afterEach(() => db.close())

/**
 * A graph that exercises every reference a copy must keep intact: handle-routed
 * edges, a node inside a group frame, a Call Workflow node and a `{{login...}}`
 * template that names another node by its id.
 */
function graphCalling(targetWorkflowId: string): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  return {
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "frame", type: "group", position: { x: 50, y: 0 } },
      {
        nodeId: "login",
        type: "http-request",
        label: "Log in",
        parentId: "frame",
        position: { x: 10, y: 10 },
        config: { method: "POST", url: "{{env.BASE}}/login", headers: [{ key: "X-Key", value: "{{secrets.API_KEY}}" }] },
      },
      {
        nodeId: "profile",
        type: "http-request",
        position: { x: 300, y: 0 },
        config: { method: "GET", url: "{{env.BASE}}/me/{{login.response.body.id}}" },
      },
      { nodeId: "call", type: "workflow", position: { x: 500, y: 0 }, config: { targetWorkflowId, targetWorkflowName: "Callee" } },
      { nodeId: "end", type: "end", position: { x: 700, y: 0 } },
    ] as WorkflowNode[],
    edges: [
      { edgeId: "e1", source: "start", target: "login" },
      { edgeId: "e2", source: "login", target: "profile", sourceHandle: "ready", targetHandle: "in" },
      { edgeId: "e3", source: "profile", target: "call", label: "then" },
      { edgeId: "e4", source: "call", target: "end" },
    ],
  }
}

describe("WorkflowService.duplicate", () => {
  it("copies the graph, variables, tags, templates, description, project and environment", async () => {
    const callee = workflows.create({ workspaceId, name: "Callee" })
    const env = environments.create({ workspaceId, name: "Staging" })
    const project = collections.create({ workspaceId, name: "Checkout" })
    const source = workflows.create({
      workspaceId,
      name: "Place order",
      description: "Happy path",
      ...graphCalling(callee.workflowId),
      variables: { orderId: 7, nested: { a: [1, 2] } },
      tags: ["smoke", "orders"],
      nodeTemplates: [{ name: "Saved", type: "delay" }],
      collectionId: project.collectionId,
      selectedEnvironmentId: env.environmentId,
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    })

    const copy = await service.duplicate(workspaceId, source.workflowId)

    expect(copy.workflowId).not.toBe(source.workflowId)
    expect(copy.name).toBe("Place order (copy)")
    expect(copy.workspaceId).toBe(workspaceId)
    expect(copy.collectionId).toBe(project.collectionId)
    expect(copy.selectedEnvironmentId).toBe(env.environmentId)
    expect(copy.description).toBe("Happy path")
    expect(copy.variables).toEqual(source.variables)
    expect(copy.tags).toEqual(["smoke", "orders"])
    expect(copy.nodeTemplates).toEqual(source.nodeTemplates)
    expect(copy.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })
    expect(copy.rev).toBe(1)

    // The graph is equivalent: same ids, so every edge, handle, group parent,
    // Call Workflow target and `{{login...}}` template still names a node of the
    // copy. Ids are scoped to the workflow, which is why none is regenerated.
    expect(copy.nodes).toEqual(source.nodes)
    expect(copy.edges).toEqual(source.edges)
    const nodeIds = new Set(copy.nodes.map((node) => node.nodeId))
    for (const edge of copy.edges) {
      expect(nodeIds.has(edge.source)).toBe(true)
      expect(nodeIds.has(edge.target)).toBe(true)
    }
    const call = copy.nodes.find((node) => node.nodeId === "call")
    expect(call?.type === "workflow" ? call.config?.targetWorkflowId : undefined).toBe(callee.workflowId)

    // Stored independently: the source and the copy are two rows.
    expect(workflows.getById(source.workflowId)?.name).toBe("Place order")
    expect(workflows.listByWorkspace(workspaceId, true).total).toBe(3)
  })

  it("does not copy run history, version history, snapshot baselines or run approvals", async () => {
    const source = workflows.create({ workspaceId, name: "Orders", ...graphCalling(workflows.create({ workspaceId, name: "Callee" }).workflowId) })
    // Version history: a content write keeps the content it replaces.
    await service.update(workspaceId, source.workflowId, { description: "edited" })
    expect(workflows.revisions.list(source.workflowId).length).toBeGreaterThan(0)
    const runs = new RunRepository(db.kvStore)
    runs.create({ workspaceId, workflowId: source.workflowId })
    new SnapshotRepository(db.kvStore).write(source.workflowId, "profile", 0, { id: 1 }, "2026-10-01T09:00:00.000Z")

    const copy = await service.duplicate(workspaceId, source.workflowId)

    expect(workflows.revisions.list(copy.workflowId)).toEqual([])
    expect(runs.listByWorkflow(copy.workflowId, workspaceId).total).toBe(0)
    expect(new SnapshotRepository(db.kvStore).read(copy.workflowId, "profile", 0)).toBeUndefined()
    // The source keeps all three.
    expect(runs.listByWorkflow(source.workflowId, workspaceId).total).toBe(1)
    expect(new SnapshotRepository(db.kvStore).read(source.workflowId, "profile", 0)).toBeDefined()
    // Copying is a read of the source: it was not rewritten.
    expect(workflows.getById(source.workflowId)?.rev).toBe(source.rev + 1)
  })

  it("keeps the copy independent of the source's later edits", async () => {
    const source = workflows.create({ workspaceId, name: "Orders", variables: { a: 1 }, tags: ["x"] })
    const copy = await service.duplicate(workspaceId, source.workflowId)

    await service.update(workspaceId, source.workflowId, { variables: { a: 2 }, tags: ["y"] })

    expect(workflows.getById(copy.workflowId)).toMatchObject({ variables: { a: 1 }, tags: ["x"] })
  })

  it("keeps a workflow without a project or environment loose", async () => {
    const source = workflows.create({ workspaceId, name: "Loose" })

    const copy = await service.duplicate(workspaceId, source.workflowId)

    expect(copy.collectionId).toBeNull()
    expect(copy.selectedEnvironmentId).toBeNull()
  })

  it("numbers the copy when the name is taken, and never repeats the marker", async () => {
    const source = workflows.create({ workspaceId, name: "Login" })

    const first = await service.duplicate(workspaceId, source.workflowId)
    const second = await service.duplicate(workspaceId, source.workflowId)
    const third = await service.duplicate(workspaceId, source.workflowId)
    // Copying a copy continues the series instead of nesting "(copy) (copy)".
    const ofCopy = await service.duplicate(workspaceId, first.workflowId)

    expect([first.name, second.name, third.name, ofCopy.name]).toEqual([
      "Login (copy)",
      "Login (copy 2)",
      "Login (copy 3)",
      "Login (copy 4)",
    ])
  })

  it("only counts names from its own workspace", async () => {
    const other = workspaces.create({ name: "Other", slug: "other" }).workspaceId
    workflows.create({ workspaceId: other, name: "Login (copy)" })
    const source = workflows.create({ workspaceId, name: "Login" })

    const copy = await service.duplicate(workspaceId, source.workflowId)

    expect(copy.name).toBe("Login (copy)")
  })

  it("duplicates a graph the write path would now refuse, as it was stored", async () => {
    // A stored duplicate connection predates the edge check; the canvas still
    // opens it, so the sidebar must be able to copy it.
    const source = workflows.create({
      workspaceId,
      name: "Legacy",
      nodes: [
        { nodeId: "a", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "b", type: "end", position: { x: 1, y: 0 } },
      ] as WorkflowNode[],
      edges: [
        { edgeId: "e1", source: "a", target: "b" },
        { edgeId: "e2", source: "a", target: "b" },
      ],
    })

    const copy = await service.duplicate(workspaceId, source.workflowId)

    expect(copy.edges).toEqual(source.edges)
  })

  it("reports a workflow of another workspace as not found", async () => {
    const other = workspaces.create({ name: "Other", slug: "other" }).workspaceId
    const foreign = workflows.create({ workspaceId: other, name: "Foreign" })

    await expect(service.duplicate(workspaceId, foreign.workflowId)).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.duplicate(workspaceId, "nope")).rejects.toBeInstanceOf(NotFoundError)
    expect(workflows.listByWorkspace(other, true).total).toBe(1)
  })
})
