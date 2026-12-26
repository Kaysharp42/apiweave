import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RecordingOutboxRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ScopeResolver, type ScopeExistence } from "../scope_resolver"
import { CollectionService } from "../collection_service"
import { EnvironmentService } from "../environment_service"
import { NodePresetService } from "../node_preset_service"
import { ProjectExportService } from "../project_export_service"
import { RunService } from "../run_service"
import { WorkflowService } from "../workflow_service"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository
let collections: CollectionRepository
let presets: NodePresetRepository
let scopeResolver: ScopeResolver

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  presets = new NodePresetRepository(db.kvStore)
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  scopeResolver = new ScopeResolver(existence)
})

afterEach(() => db.close())

function seedWorkspace(slug: string): string {
  return workspaces.create({ name: slug, slug }).workspaceId
}

describe("WorkflowService — scope round-trip (QA: task-12-service-happy)", () => {
  it("creates, gets, and lists within a known workspace; hides unknown workspaces as not_found", async () => {
    const wsA = seedWorkspace("a")
    const service = new WorkflowService(workflows, scopeResolver)

    const created = await service.create(wsA, { name: "demo" })
    expect(created.name).toBe("demo")
    expect(await service.get(wsA, created.workflowId)).toMatchObject({ workflowId: created.workflowId })

    const listed = await service.list(wsA)
    expect(listed.items.map((w) => w.workflowId)).toContain(created.workflowId)

    // Existence-hiding: unknown scope is not_found, NEVER denied.
    await expect(service.create("ws-unknown", { name: "x" })).rejects.toMatchObject({ code: "not_found" })
  })

  it("hides a workflow from another workspace as not_found (no cross-scope read)", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const service = new WorkflowService(workflows, scopeResolver)
    const created = await service.create(wsA, { name: "demo" })
    await expect(service.get(wsB, created.workflowId)).rejects.toMatchObject({ code: "not_found" })
  })

  it("rejects create/update with a collectionId or environmentId from another workspace", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const foreignCollection = collections.create({ workspaceId: wsB, name: "Foreign" })
    const foreignEnv = environments.create({ workspaceId: wsB, name: "Foreign" })
    const service = new WorkflowService(workflows, scopeResolver, collections, environments)

    await expect(
      service.create(wsA, { name: "demo", collectionId: foreignCollection.collectionId }),
    ).rejects.toMatchObject({ code: "not_found" })
    await expect(
      service.create(wsA, { name: "demo", selectedEnvironmentId: foreignEnv.environmentId }),
    ).rejects.toMatchObject({ code: "not_found" })

    const created = await service.create(wsA, { name: "demo" })
    await expect(
      service.update(wsA, created.workflowId, { collectionId: foreignCollection.collectionId }),
    ).rejects.toMatchObject({ code: "not_found" })
    await expect(
      service.update(wsA, created.workflowId, { selectedEnvironmentId: foreignEnv.environmentId }),
    ).rejects.toMatchObject({ code: "not_found" })

    // Attached collection's own workflow listing/count never picks up the rejected attempts.
    expect(workflows.listByCollection(wsB, foreignCollection.collectionId).total).toBe(0)
  })
})

describe("WorkflowService — Call Workflow node target validation", () => {
  function callWorkflowNode(targetWorkflowId: string) {
    return [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "call1", type: "workflow", position: { x: 1, y: 0 }, config: { targetWorkflowId } },
    ] as const
  }

  it("rejects a target workflow from another workspace as not_found", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const foreignTarget = workflows.create({ workspaceId: wsB, name: "Foreign target" })
    const service = new WorkflowService(workflows, scopeResolver)

    await expect(
      service.create(wsA, { name: "caller", nodes: [...callWorkflowNode(foreignTarget.workflowId)] }),
    ).rejects.toMatchObject({ code: "not_found" })

    const created = await service.create(wsA, { name: "caller" })
    await expect(
      service.update(wsA, created.workflowId, { nodes: [...callWorkflowNode(foreignTarget.workflowId)] }),
    ).rejects.toMatchObject({ code: "not_found", message: "target workflow of node 'call1' not found" })

    const [start, call] = callWorkflowNode(foreignTarget.workflowId)
    const named = { ...call, label: "Sign in", config: { ...call.config, targetWorkflowName: "Log in" } }
    await expect(
      service.update(wsA, created.workflowId, { nodes: [start, named] }),
    ).rejects.toMatchObject({ code: "not_found", message: "target workflow 'Log in' of node 'Sign in' not found" })
  })

  it("rejects a direct self-call but accepts a valid same-workspace target", async () => {
    const ws = seedWorkspace("a")
    const service = new WorkflowService(workflows, scopeResolver)
    const target = await service.create(ws, { name: "target" })
    const created = await service.create(ws, { name: "caller" })

    await expect(
      service.update(ws, created.workflowId, { nodes: [...callWorkflowNode(created.workflowId)] }),
    ).rejects.toMatchObject({ code: "validation" })

    const updated = await service.update(ws, created.workflowId, {
      nodes: [...callWorkflowNode(target.workflowId)],
    })
    expect(updated.nodes.find((n) => n.nodeId === "call1")?.config).toMatchObject({
      targetWorkflowId: target.workflowId,
    })
  })

  it("does not walk the transitive call graph — an indirect cycle is accepted at write time", async () => {
    // A -> B is fine on its own. B -> A (closing the loop) is ALSO accepted at
    // write time, by design: assertCallWorkflowTargetsInWorkspace only checks
    // direct self-reference, not the full call graph (see the comment on that
    // method). The runner's depth-bounded recursion guard is what actually
    // stops this from hanging at execution time — covered in executor.test.ts.
    const ws = seedWorkspace("a")
    const service = new WorkflowService(workflows, scopeResolver)
    const a = await service.create(ws, { name: "A" })
    const b = await service.create(ws, { name: "B", nodes: [...callWorkflowNode(a.workflowId)] })

    await expect(
      service.update(ws, a.workflowId, { nodes: [...callWorkflowNode(b.workflowId)] }),
    ).resolves.toMatchObject({ workflowId: a.workflowId })
  })
})

describe("CollectionService — membership + delete conflict", () => {
  it("moves a workflow that already belongs to another project, rather than refusing", async () => {
    // The sidebar's Assign control and the projects dialog's "Add more
    // workflows" both land here: a workflow has at most one project, so
    // assigning it is a move.
    const ws = seedWorkspace("a")
    const collectionService = new CollectionService(collections, workflows, scopeResolver)
    const workflowService = new WorkflowService(workflows, scopeResolver, collections, environments)

    const first = await collectionService.create(ws, { name: "First" })
    const second = await collectionService.create(ws, { name: "Second" })
    const workflow = await workflowService.create(ws, { name: "wf", collectionId: first.collectionId })

    const assigned = await collectionService.addWorkflow(ws, second.collectionId, workflow.workflowId)

    expect(assigned.collectionId).toBe(second.collectionId)
    expect(await collectionService.listWorkflows(ws, first.collectionId)).toHaveLength(0)
    expect((await collectionService.listWorkflows(ws, second.collectionId)).map((member) => member.workflowId)).toEqual([
      workflow.workflowId,
    ])
  })

  it("refuses to delete a collection while workflows are still attached", async () => {
    const ws = seedWorkspace("a")
    const collectionService = new CollectionService(collections, workflows, scopeResolver)
    const workflowService = new WorkflowService(workflows, scopeResolver, collections, environments)

    const collection = await collectionService.create(ws, { name: "Col" })
    const workflow = await workflowService.create(ws, { name: "wf" })
    await collectionService.addWorkflow(ws, collection.collectionId, workflow.workflowId)

    expect((await collectionService.get(ws, collection.collectionId)).workflowCount).toBe(1)
    await expect(collectionService.delete(ws, collection.collectionId)).rejects.toMatchObject({ code: "conflict" })

    await workflowService.update(ws, workflow.workflowId, { collectionId: null })
    await expect(collectionService.delete(ws, collection.collectionId)).resolves.toBeUndefined()
  })
})

describe("RunService — field-level writes (decision #6b)", () => {
  it("patches node_statuses per node without clobbering siblings, then finalizes status", async () => {
    const ws = seedWorkspace("a")
    const workflow = workflows.create({ workspaceId: ws, name: "wf" })
    const runService = new RunService(runs, scopeResolver)

    const run = await runService.createRun(ws, { workflowId: workflow.workflowId })
    runService.appendNodeStatus(run.runId, "n1", { status: "passed" })
    runService.appendNodeStatus(run.runId, "n2", { status: "failed" })
    runService.setExtractedVariables(run.runId, { userId: 42 })

    const patched = runs.getById(run.runId)
    expect(patched?.nodeStatuses).toEqual({ n1: { status: "passed" }, n2: { status: "failed" } })
    expect(patched?.variables).toEqual({ userId: 42 })

    const finalized = runService.completeRun(run.runId, "completed")
    expect(finalized?.status).toBe("completed")
    // Terminal transition must NOT wipe the per-node progress.
    expect(finalized?.nodeStatuses).toEqual({ n1: { status: "passed" }, n2: { status: "failed" } })
    expect(finalized?.completedAt).toEqual(expect.any(String))

    const cancelled = await runService.cancel(ws, run.runId)
    expect(cancelled.status).toBe("cancelled")
  })

  it("upserts a node reported twice through the service, keeping its first-seen position", async () => {
    const ws = seedWorkspace("a")
    const workflow = workflows.create({ workspaceId: ws, name: "wf" })
    const runService = new RunService(runs, scopeResolver)
    const run = await runService.createRun(ws, { workflowId: workflow.workflowId })

    runService.appendNodeStatus(run.runId, "n1", { status: "running" })
    runService.appendNodeStatus(run.runId, "n2", { status: "passed" })
    runService.appendNodeStatus(run.runId, "n1", { status: "passed" })

    const stored = runs.getById(run.runId)!
    expect(stored.nodeStatuses).toEqual({ n1: { status: "passed" }, n2: { status: "passed" } })
    expect(Object.keys(stored.nodeStatuses)).toEqual(["n1", "n2"])
  })
})

describe("RunService — narrow run snapshot", () => {
  it("returns the snapshot for a visible workspace and hides a foreign or unknown run", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const workflowA = workflows.create({ workspaceId: wsA, name: "wf-a" })
    const workflowB = workflows.create({ workspaceId: wsB, name: "wf-b" })
    const service = new RunService(runs, scopeResolver)
    const runA = await service.createRun(wsA, { workflowId: workflowA.workflowId })
    const runB = await service.createRun(wsB, { workflowId: workflowB.workflowId })
    service.appendNodeStatus(runA.runId, "n1", { status: "running", variables: { token: "x" } })

    await expect(service.getSnapshot(wsA, runA.runId)).resolves.toMatchObject({
      runId: runA.runId,
      workspaceId: wsA,
      workflowId: workflowA.workflowId,
      nodeStatuses: { n1: { status: "running" } },
    })
    await expect(service.getSnapshot(wsA, runB.runId)).rejects.toMatchObject({
      code: "not_found",
      message: `run ${runB.runId} not found`,
    })
    await expect(service.getSnapshot(wsA, "missing-run")).rejects.toMatchObject({ code: "not_found" })
    await expect(service.getSnapshot("ws-unknown", runA.runId)).rejects.toMatchObject({
      code: "not_found",
      message: expect.stringContaining("workspace"),
    })
    await expect(service.get("ws-unknown", runA.runId)).rejects.toMatchObject({ code: "not_found" })
  })
})

describe("EnvironmentService — variable ops", () => {
  it("sets and deletes variables within scope", async () => {
    const ws = seedWorkspace("a")
    const service = new EnvironmentService(environments, scopeResolver)
    const env = await service.create(ws, { name: "Env" })
    const withVar = await service.setVariable(ws, env.environmentId, "base", "http://x")
    expect(withVar.variables).toEqual({ base: "http://x" })
    const cleared = await service.deleteVariable(ws, env.environmentId, "base")
    expect(cleared.variables).toEqual({})
  })
})

describe("EnvironmentService — base environment inheritance", () => {
  it("rejects a base environment from another workspace as not_found", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const foreignBase = environments.create({ workspaceId: wsB, name: "Foreign base" })
    const service = new EnvironmentService(environments, scopeResolver)

    await expect(
      service.create(wsA, { name: "Env", baseEnvironmentId: foreignBase.environmentId }),
    ).rejects.toMatchObject({ code: "validation" })

    const created = await service.create(wsA, { name: "Env" })
    await expect(
      service.update(wsA, created.environmentId, { baseEnvironmentId: foreignBase.environmentId }),
    ).rejects.toMatchObject({ code: "validation" })
  })

  it("rejects self-reference and cycles, but accepts a valid multi-level chain", async () => {
    const ws = seedWorkspace("a")
    const service = new EnvironmentService(environments, scopeResolver)

    const base = await service.create(ws, { name: "base", variables: { region: "eu" } })
    const mid = await service.create(ws, { name: "mid", baseEnvironmentId: base.environmentId, variables: { host: "mid" } })

    await expect(service.update(ws, mid.environmentId, { baseEnvironmentId: mid.environmentId })).rejects.toMatchObject({
      code: "validation",
    })
    // base -> mid would close the loop mid already opened (mid's base is base).
    await expect(service.update(ws, base.environmentId, { baseEnvironmentId: mid.environmentId })).rejects.toMatchObject({
      code: "validation",
    })

    const leaf = await service.create(ws, { name: "leaf", baseEnvironmentId: mid.environmentId, variables: { token: "t" } })
    expect(environments.resolveEffectiveVariables(leaf.environmentId)).toEqual({
      region: "eu",
      host: "mid",
      token: "t",
    })
  })

  it("caps the base chain at eight environments, the depth a run resolves", async () => {
    const ws = seedWorkspace("a")
    const service = new EnvironmentService(environments, scopeResolver)
    let base = await service.create(ws, { name: "env 1" })
    for (let depth = 2; depth <= 8; depth += 1) {
      base = await service.create(ws, { name: `env ${depth}`, baseEnvironmentId: base.environmentId })
    }

    await expect(
      service.create(ws, { name: "env 9", baseEnvironmentId: base.environmentId }),
    ).rejects.toMatchObject({ code: "validation", message: expect.stringContaining("at most 8 environments") })
  })
})

describe("NodePresetService — workspace-scoped preset library", () => {
  function service(): NodePresetService {
    return new NodePresetService(presets, scopeResolver)
  }

  it("creates, lists, updates, and deletes within one workspace", async () => {
    const ws = seedWorkspace("a")
    const svc = service()

    const created = await svc.create(ws, {
      name: "Standard auth headers",
      nodeType: "http-request",
      config: { headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }] },
    })
    expect(created).toMatchObject({ workspaceId: ws, nodeType: "http-request" })

    expect((await svc.list(ws)).items.map((p) => p.presetId)).toEqual([created.presetId])

    const renamed = await svc.update(ws, created.presetId, { name: "Auth headers" })
    expect(renamed.name).toBe("Auth headers")

    await svc.delete(ws, created.presetId)
    expect((await svc.list(ws)).total).toBe(0)
  })

  it("hides another workspace's preset as not_found on update and delete", async () => {
    const wsA = seedWorkspace("a")
    const wsB = seedWorkspace("b")
    const svc = service()
    const foreign = await svc.create(wsB, { name: "Foreign", nodeType: "delay", config: { duration: 10 } })

    expect((await svc.list(wsA)).total).toBe(0)
    await expect(svc.update(wsA, foreign.presetId, { name: "Stolen" })).rejects.toMatchObject({ code: "not_found" })
    await expect(svc.delete(wsA, foreign.presetId)).rejects.toMatchObject({ code: "not_found" })
  })

  it("rejects a config the node type would not accept", async () => {
    const ws = seedWorkspace("a")
    const svc = service()

    // `url` is an http-request field; DelayNodeDataSchema is strict.
    await expect(
      svc.create(ws, { name: "Bad", nodeType: "delay", config: { url: "https://api.test" } }),
    ).rejects.toMatchObject({ code: "validation" })

    // Same guard on update, including a nodeType-only patch that would strand
    // an http-request config on a delay preset.
    const httpPreset = await svc.create(ws, {
      name: "Fetch",
      nodeType: "http-request",
      config: { url: "https://api.test" },
    })
    await expect(svc.update(ws, httpPreset.presetId, { nodeType: "delay" })).rejects.toMatchObject({
      code: "validation",
    })
  })

  it("canonicalises a legacy string headers config instead of rejecting it", async () => {
    const ws = seedWorkspace("a")
    const created = await service().create(ws, {
      name: "Legacy",
      nodeType: "http-request",
      config: { headers: "Accept: application/json" } as never,
    })

    expect(created.config).toEqual({ headers: [{ key: "Accept", value: "application/json" }] })
  })
})

describe("ProjectExportService — v2 .aweproject round-trip (QA: task-12-aweproject-roundtrip)", () => {
  const clock = () => "2026-01-01T00:00:00.000Z"

  function exportService(): ProjectExportService {
    return new ProjectExportService(
      collections,
      workflows,
      environments,
      scopeResolver,
      undefined,
      clock,
    )
  }

  it("round-trips structure byte-equal (modulo ids) and never leaks secret plaintext", async () => {
    const wsA = seedWorkspace("a")
    const env = environments.create({
      workspaceId: wsA,
      name: "Env",
      variables: { apiKey: "sekret-value", base: "http://api" },
    })
    const collection = collections.create({
      workspaceId: wsA,
      name: "Col",
      color: "#123456",
    })
    const workflow = workflows.create({
      workspaceId: wsA,
      name: "WF",
      collectionId: collection.collectionId,
      selectedEnvironmentId: env.environmentId,
      variables: { token: "plaintext-token", url: "{{secrets.MY_KEY}}" },
      tags: ["smoke"],
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "end", type: "end", position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [{ edgeId: "start-end", source: "start", target: "end" }],
      nodeTemplates: [{ name: "Reusable request", type: "http-request" }],
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    })
    collections.update(collection.collectionId, {
      workflowOrder: [{ workflowId: workflow.workflowId, order: 0, enabled: false, continueOnFail: false }],
    })

    const bundle = await exportService().exportProject(wsA, collection.collectionId)

    // Format + sanitization invariants.
    expect(bundle.schemaVersion).toBe("2.0")
    expect(bundle.type).toBe("aweproject")
    expect(bundle.project).not.toHaveProperty("continueOnFail")
    expect(bundle.project.workflowOrder).toEqual([
      { workflowId: workflow.workflowId, order: 0, enabled: false, continueOnFail: false },
    ])
    expect(bundle.workflows[0]?.nodes).toHaveLength(2)
    expect(bundle.workflows[0]?.edges).toHaveLength(1)
    expect(bundle.workflows[0]?.nodeTemplates).toEqual([{ name: "Reusable request", type: "http-request" }])
    expect(bundle.workflows[0]?.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })
    expect(bundle.workflows[0]?.variables).toEqual({ token: "<SECRET>", url: "{{secrets.MY_KEY}}" })
    expect(bundle.environments[0]?.variables).toEqual({ apiKey: "<SECRET>", base: "http://api" })
    expect(bundle.secretReferences.map((r) => r.name).sort()).toEqual(["MY_KEY", "apiKey"])

    // Security negative: no secret plaintext anywhere in the serialized bundle.
    const serialized = JSON.stringify(bundle)
    expect(serialized).not.toContain("plaintext-token")
    expect(serialized).not.toContain("sekret-value")

    // Import into a fresh workspace, then re-export and compare the structure.
    const wsB = seedWorkspace("b")
    const importService = exportService()
    const result = await importService.importProject(wsB, bundle)
    expect(result.workflowCount).toBe(1)
    expect(result.environmentCount).toBe(1)
    expect(result.missingSecrets.slice().sort()).toEqual(["MY_KEY", "apiKey"])

    const project2 = collections.listByWorkspace(wsB).items[0]!
    const importedWorkflow = workflows.listByCollection(wsB, project2.collectionId).items[0]!
    expect(project2.workflowCount).toBe(1)
    expect(project2.workflowOrder).toEqual([
      { workflowId: importedWorkflow.workflowId, order: 0, enabled: false, continueOnFail: false },
    ])
    expect(importedWorkflow.nodes).toHaveLength(2)
    expect(importedWorkflow.edges).toHaveLength(1)
    expect(importedWorkflow.nodeTemplates).toEqual([{ name: "Reusable request", type: "http-request" }])
    expect(importedWorkflow.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })
    const bundle2 = await exportService().exportProject(wsB, project2.collectionId)

    expect(bundle2.workflows[0]?.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })
    expect(bundle2.workflows[0]?.variables).toEqual(bundle.workflows[0]?.variables)
    expect(bundle2.workflows[0]?.name).toBe(bundle.workflows[0]?.name)
    expect(bundle2.workflows[0]?.tags).toEqual(bundle.workflows[0]?.tags)
    expect(bundle2.secretReferences.map((r) => r.name).sort()).toEqual(
      bundle.secretReferences.map((r) => r.name).sort(),
    )
  })

  it("omits browser settings a workflow does not store and refuses invalid ones on import", async () => {
    const wsA = seedWorkspace("a")
    const collection = collections.create({ workspaceId: wsA, name: "Col" })
    workflows.create({ workspaceId: wsA, name: "Plain", collectionId: collection.collectionId })
    const bundle = await exportService().exportProject(wsA, collection.collectionId)
    expect(bundle.workflows[0]).not.toHaveProperty("browser")

    const invalid = {
      ...bundle,
      workflows: [{ ...bundle.workflows[0]!, browser: { locale: "fr_FR" } }],
    }
    await expect(exportService().importProject(seedWorkspace("b"), invalid as never)).rejects.toThrow(
      "Workflow at index 0 has invalid browser settings",
    )
    const dryRun = await exportService().dryRunImport(wsA, invalid as never)
    expect(dryRun.valid).toBe(false)
    expect(dryRun.errors).toContain("Workflow at index 0 has invalid browser settings")
  })

  it("preserves indirection references in node config, templates and environment variables across a project round-trip", async () => {
    const wsA = seedWorkspace("a")
    const env = environments.create({
      workspaceId: wsA,
      name: "Env",
      variables: { apiKey: "literal-secret", base: "https://api.test" },
    })
    const collection = collections.create({ workspaceId: wsA, name: "Col" })
    workflows.create({
      workspaceId: wsA,
      name: "Refs",
      collectionId: collection.collectionId,
      selectedEnvironmentId: env.environmentId,
      variables: { token: "{{secrets.password}}", password: "abc1234" },
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        {
          nodeId: "http-1",
          type: "http-request",
          position: { x: 200, y: 0 },
          config: {
            method: "GET",
            url: "https://api.test/run?token={{variables.token}}&password=abc1234",
            headers: [{ key: "Authorization", value: "Bearer {{variables.token}}" }],
            body: "{\"password\":\"abc1234\",\"user\":\"{{variables.token}}\",\"max_tokens\":50}",
            extractors: { token: "response.body.token" },
          },
        },
        { nodeId: "end", type: "end", position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [],
      nodeTemplates: [{ name: "Reusable", type: "http-request", config: { token: "{{variables.token}}" } }],
    })

    const bundle = await exportService().exportProject(wsA, collection.collectionId)
    const exported = bundle.workflows[0]!
    const http = exported.nodes.find((node) => (node as { nodeId?: string }).nodeId === "http-1") as { config: Record<string, unknown> }
    expect(http.config["url"]).toBe("https://api.test/run?token={{variables.token}}&password=%3CSECRET%3E")
    expect(http.config["headers"]).toEqual([{ key: "Authorization", value: "Bearer {{variables.token}}" }])
    expect(JSON.parse(http.config["body"] as string)).toEqual({ password: "<SECRET>", user: "{{variables.token}}", max_tokens: 50 })
    expect(http.config["extractors"]).toEqual({ token: "response.body.token" })
    expect(exported.variables).toEqual({ token: "{{secrets.password}}", password: "<SECRET>" })
    expect(exported.nodeTemplates).toEqual([{ name: "Reusable", type: "http-request", config: { token: "{{variables.token}}" } }])
    expect(bundle.environments[0]?.variables).toEqual({ apiKey: "<SECRET>", base: "https://api.test" })
    expect(JSON.stringify(bundle)).not.toContain("abc1234")
    expect(JSON.stringify(bundle)).not.toContain("literal-secret")

    const wsB = seedWorkspace("b")
    const result = await exportService().importProject(wsB, bundle)
    expect(result.workflowCount).toBe(1)
    const project2 = collections.listByWorkspace(wsB).items[0]!
    const imported = workflows.listByCollection(wsB, project2.collectionId).items[0]!
    const importedHttp = imported.nodes.find((node) => node.nodeId === "http-1")
    expect(importedHttp?.config.url).toBe("https://api.test/run?token={{variables.token}}&password=%3CSECRET%3E")
    expect(imported.variables).toEqual({ token: "{{secrets.password}}", password: "<SECRET>" })
    expect(imported.nodeTemplates).toEqual([{ name: "Reusable", type: "http-request", config: { token: "{{variables.token}}" } }])
  })

  it("can omit environments while retaining a clear unmapped reference warning on import", async () => {
    const wsA = seedWorkspace("a")
    const env = environments.create({ workspaceId: wsA, name: "Env" })
    const collection = collections.create({ workspaceId: wsA, name: "Col" })
    workflows.create({
      workspaceId: wsA,
      name: "WF",
      collectionId: collection.collectionId,
      selectedEnvironmentId: env.environmentId,
    })

    const bundle = await exportService().exportProject(wsA, collection.collectionId, false)
    expect(bundle.environments).toEqual([])

    const result = await exportService().importProject(seedWorkspace("b"), bundle)
    expect(result.environmentCount).toBe(0)
    expect(result.warnings.some((warning) => warning.includes("could not be mapped"))).toBe(true)
  })

  it("can merge imported workflows into an explicitly selected project", async () => {
    const sourceWorkspace = seedWorkspace("source")
    const sourceProject = collections.create({ workspaceId: sourceWorkspace, name: "Source" })
    workflows.create({ workspaceId: sourceWorkspace, name: "Imported", collectionId: sourceProject.collectionId })
    const bundle = await exportService().exportProject(sourceWorkspace, sourceProject.collectionId)

    const targetWorkspace = seedWorkspace("target")
    const targetProject = collections.create({ workspaceId: targetWorkspace, name: "Target" })
    const existingWorkflow = workflows.create({
      workspaceId: targetWorkspace,
      name: "Existing",
      collectionId: targetProject.collectionId,
    })
    collections.update(targetProject.collectionId, {
      workflowCount: 1,
      workflowOrder: [{
        workflowId: existingWorkflow.workflowId,
        order: 0,
        enabled: true,
        continueOnFail: true,
      }],
    })

    const result = await exportService().importProject(targetWorkspace, bundle, {
      targetProjectId: targetProject.collectionId,
    })

    expect(result.projectId).toBe(targetProject.collectionId)
    expect(result.workflowCount).toBe(1)
    const merged = collections.getById(targetProject.collectionId)!
    expect(merged.name).toBe("Target")
    expect(merged.workflowCount).toBe(2)
    expect(merged.workflowOrder).toHaveLength(2)
    expect(workflows.listByCollection(targetWorkspace, targetProject.collectionId).total).toBe(2)
  })

  it("re-points Call Workflow nodes at the imported copies, keeps local targets and clears the rest", async () => {
    const wsA = seedWorkspace("a")
    const project = collections.create({ workspaceId: wsA, name: "Calls" })
    const outside = workflows.create({ workspaceId: wsA, name: "Outside" })
    const login = workflows.create({ workspaceId: wsA, name: "Login", collectionId: project.collectionId })
    const call = (nodeId: string, targetWorkflowId: string) => ({
      nodeId,
      type: "workflow" as const,
      label: nodeId,
      position: { x: 0, y: 0 },
      config: { targetWorkflowId, targetWorkflowName: "x" },
    })
    workflows.create({
      workspaceId: wsA,
      name: "Checkout",
      collectionId: project.collectionId,
      nodes: [call("inBundle", login.workflowId), call("outside", outside.workflowId)],
    })
    const bundle = await exportService().exportProject(wsA, project.collectionId)

    const importedNodes = async (workspaceId: string) => {
      const result = await exportService().importProject(workspaceId, bundle)
      const members = workflows.listByCollection(workspaceId, result.projectId).items
      const checkout = members.find((workflow) => workflow.name === "Checkout")!
      const importedLogin = members.find((workflow) => workflow.name === "Login")!
      return { result, checkout, importedLogin, node: (id: string) => checkout.nodes.find((node) => node.nodeId === id)!.config }
    }

    // Another workspace: the bundled target follows its copy; the outside one is gone, so it is cleared with a warning.
    const elsewhere = await importedNodes(seedWorkspace("b"))
    expect(elsewhere.importedLogin.workflowId).not.toBe(login.workflowId)
    expect(elsewhere.node("inBundle")).toMatchObject({ targetWorkflowId: elsewhere.importedLogin.workflowId, targetWorkflowName: "x" })
    expect(elsewhere.node("outside")).toMatchObject({ targetWorkflowId: null, targetWorkflowName: null })
    expect(elsewhere.result.warnings).toContainEqual(expect.stringContaining("Call workflow node 'outside' in workflow 'Checkout' targeted workflow 'x', which is not in the import or this workspace; its target was cleared"))

    // The same workspace: the outside target still exists there, so it is kept.
    const sameWorkspace = await importedNodes(wsA)
    expect(sameWorkspace.node("inBundle")).toMatchObject({ targetWorkflowId: sameWorkspace.importedLogin.workflowId })
    expect(sameWorkspace.node("outside")).toMatchObject({ targetWorkflowId: outside.workflowId })
    expect(sameWorkspace.result.warnings).toEqual([])
  })

  it("imports a bundle that still carries the retired project-level continueOnFail", async () => {
    const wsA = seedWorkspace("a")
    const project = collections.create({ workspaceId: wsA, name: "Old" })
    workflows.create({ workspaceId: wsA, name: "WF", collectionId: project.collectionId })
    const bundle = await exportService().exportProject(wsA, project.collectionId)
    const older = { ...bundle, project: { ...bundle.project, continueOnFail: false } }

    expect((await exportService().dryRunImport(seedWorkspace("b"), older)).valid).toBe(true)
    const result = await exportService().importProject(seedWorkspace("c"), older)
    expect(collections.getById(result.projectId)).not.toHaveProperty("continueOnFail")
  })

  it("dry-run flags a bad node and warns on schema drift", async () => {
    const ws = seedWorkspace("a")
    const bundle = {
      schemaVersion: "1.5",
      type: "aweproject" as const,
      project: { projectId: "p", name: "P", description: "", color: "#000000" },
      workflows: [{ workflowId: "w", name: "W", description: "", nodes: [{}], edges: [], variables: {}, tags: [], selectedEnvironmentId: null }],
      environments: [],
      secretReferences: [],
      metadata: { exportedAt: "", schemaVersion: "1.5", workflowCount: 1, environmentCount: 0, secretReferenceCount: 0 },
    }
    const result = await new ProjectExportService(
      collections,
      workflows,
      environments,
      scopeResolver,
    ).dryRunImport(ws, bundle)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("nodeId"))).toBe(true)
    expect(result.warnings.some((w) => w.includes("schema version"))).toBe(true)
  })

  it("imports a project bundle all or nothing", async () => {
    const wsA = seedWorkspace("a")
    const env = environments.create({ workspaceId: wsA, name: "Env" })
    const collection = collections.create({ workspaceId: wsA, name: "Col" })
    for (const name of ["one", "two"]) {
      workflows.create({ workspaceId: wsA, name, collectionId: collection.collectionId, selectedEnvironmentId: env.environmentId })
    }
    const service = new ProjectExportService(collections, workflows, environments, scopeResolver)
    const bundle = await service.exportProject(wsA, collection.collectionId)
    const create = workflows.create.bind(workflows)
    let workflowWrites = 0
    vi.spyOn(workflows, "create").mockImplementation((input) => {
      if (++workflowWrites === 2) throw new Error("workflow write failed")
      return create(input)
    })
    const wsB = seedWorkspace("b")

    await expect(service.importProject(wsB, bundle)).rejects.toThrow("workflow write failed")

    expect(collections.listByWorkspace(wsB).items).toEqual([])
    expect(environments.listByWorkspace(wsB).items).toEqual([])
    expect(workflows.listByWorkspace(wsB, true).items).toEqual([])
  })

  it("leaves the recording outbox kv row out of a project export", async () => {
    const ws = seedWorkspace("outbox-export")
    const collection = collections.create({ workspaceId: ws, name: "Col" })
    workflows.create({ workspaceId: ws, name: "WF", collectionId: collection.collectionId })
    const outbox = new RecordingOutboxRepository(db.kvStore)
    outbox.save({
      status: { recordingId: "recording-outbox-export", workspaceId: ws, workflowId: "wf-outbox-export", operation: "record", anchorId: "start" },
      steps: [{
        seq: 1,
        step: {
          stepId: "browser-outbox-export",
          config: { action: "fill", locator: { kind: "css", value: "#outbox" }, value: "OUTBOX-EXPORT-MARKER" },
        },
      }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
    expect(db.kvStore.get("SELECT value FROM app_settings WHERE key = ?", ["browser.recording.outbox"])).toBeDefined()

    const bundle = await exportService().exportProject(ws, collection.collectionId)
    const serialized = JSON.stringify(bundle)
    expect(serialized).not.toContain("browser.recording.outbox")
    expect(serialized).not.toContain("recording-outbox-export")
    expect(serialized).not.toContain("OUTBOX-EXPORT-MARKER")
  })
})
