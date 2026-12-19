import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase } from "../../../db"
import type { InitializedDatabase } from "../../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../../repositories"
import { ScopeResolver, type ScopeExistence } from "../../../services/scope_resolver"
import { WorkspaceService } from "../../../services/workspace_service"
import { CollectionService } from "../../../services/collection_service"
import { WorkflowService } from "../../../services/workflow_service"
import { WorkflowAnalysisService } from "../../../services/workflow_analysis_service"
import { AssertionAuthoringService } from "../../../services/assertion_authoring_service"
import { EnvironmentService } from "../../../services/environment_service"
import { NodePresetService } from "../../../services/node_preset_service"
import { RunService } from "../../../services/run_service"
import { SecretService, type SecretWriteStore, type SecretUpsert } from "../../../services/secret_service"
import { ProjectExportService } from "../../../services/project_export_service"
import { ImportService } from "../../../services/import_service"
import type { SecretMetadata, SecretScopeType } from "../../../secrets/scoped_secret_resolver"
import { IpcRouter } from "../../router"
import { registerAllHandlers, type HandlerDeps } from ".."

/** In-memory write-only secret store: keeps sealed bytes private, returns metadata only. */
class FakeSecretStore implements SecretWriteStore {
  private readonly rows = new Map<string, { meta: SecretMetadata; sealed: Uint8Array }>()
  private key(t: string, s: string, n: string): string {
    return `${t}/${s}/${n}`
  }
  put(input: SecretUpsert): SecretMetadata {
    const meta: SecretMetadata = {
      secretId: this.key(input.scopeType, input.scopeId, input.name),
      name: input.name,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      keyId: input.keyId,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...(input.label !== undefined ? { label: input.label } : {}),
    }
    this.rows.set(meta.secretId, { meta, sealed: input.sealed })
    return meta
  }
  remove(t: SecretScopeType, s: string, n: string): boolean {
    return this.rows.delete(this.key(t, s, n))
  }
  listByScope(t: SecretScopeType, s: string): SecretMetadata[] {
    return [...this.rows.values()].filter((r) => r.meta.scopeType === t && r.meta.scopeId === s).map((r) => r.meta)
  }
  getByScopeAndName(t: SecretScopeType, s: string, n: string): SecretMetadata | null {
    return this.rows.get(this.key(t, s, n))?.meta ?? null
  }
}

let db: InitializedDatabase
let router: IpcRouter
let secretStore: FakeSecretStore
let workspaces: WorkspaceRepository
let workflowRepo: WorkflowRepository

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  const workflows = new WorkflowRepository(db.kvStore)
  workflowRepo = workflows
  const runs = new RunRepository(db.kvStore)
  const environments = new EnvironmentRepository(db.kvStore)
  const nodePresets = new NodePresetRepository(db.kvStore)
  const collections = new CollectionRepository(db.kvStore)
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  const scopeResolver = new ScopeResolver(existence)
  secretStore = new FakeSecretStore()

  const workflowService = new WorkflowService(workflows, scopeResolver, collections, environments)
  const runService = new RunService(runs, scopeResolver)
  const deps: HandlerDeps = {
    workspaces: new WorkspaceService(workspaces, workflows, scopeResolver),
    collections: new CollectionService(collections, workflows, scopeResolver),
    workflows: workflowService,
    workflowAnalysis: new WorkflowAnalysisService(workflowService, runService),
    assertionAuthoring: new AssertionAuthoringService(workflowService, runService),
    environments: new EnvironmentService(environments, scopeResolver),
    nodePresets: new NodePresetService(nodePresets, scopeResolver),
    runs: runService,
    secrets: new SecretService(secretStore, scopeResolver, environments, new Uint8Array(32)),
    projects: new ProjectExportService(
      collections,
      workflows,
      environments,
      scopeResolver,
      secretStore,
      () => "2026-01-01T00:00:00.000Z",
    ),
    imports: new ImportService(workflows, environments, collections, scopeResolver),
  }
  router = new IpcRouter()
  registerAllHandlers(router, deps)
})

afterEach(() => db.close())

async function ok<T = unknown>(domain: string, action: string, payload?: unknown): Promise<T> {
  const res = await router.dispatch({ domain, action, payload })
  if (!res.ok) throw new Error(`expected ok, got ${JSON.stringify(res.error)}`)
  return res.data as T
}

describe("IPC handlers — dispatch envelope + scope check + validate (QA: task-13-handler-parity)", () => {
  it("round-trips workspace → workflow create/get/list through the router", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await ok<{ workflowId: string; name: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "demo",
    })
    expect(created.name).toBe("demo")

    const fetched = await ok<{ workflowId: string }>("workflows", "get", {
      workspaceId: workspace.workspaceId,
      workflowId: created.workflowId,
    })
    expect(fetched.workflowId).toBe(created.workflowId)

    const list = await ok<{ items: { workflowId: string }[]; total: number }>("workflows", "list", {
      workspaceId: workspace.workspaceId,
    })
    expect(list.items.map((w) => w.workflowId)).toContain(created.workflowId)
    expect(list.total).toBeGreaterThanOrEqual(1)
  })

  it("rejects a workflow update based on a stale revision instead of overwriting the newer one", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await ok<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "demo",
    })
    const ids = { workspaceId: workspace.workspaceId, workflowId: created.workflowId }
    // An agent edits first; the canvas still holds the revision it loaded.
    const agentEdit = await ok<{ rev: number }>("workflows", "update", { ...ids, variables: { from: "agent" } })

    const stale = await router.dispatch({
      domain: "workflows",
      action: "update",
      payload: { ...ids, variables: { from: "canvas" }, expectedRevision: created.rev },
    })
    expect(stale).toMatchObject({
      ok: false,
      error: { code: "conflict", details: { expectedRevision: created.rev, currentRevision: agentEdit.rev } },
    })
    expect(await ok("workflows", "get", ids)).toMatchObject({ variables: { from: "agent" } })

    const current = await ok("workflows", "update", { ...ids, variables: { from: "canvas" }, expectedRevision: agentEdit.rev })
    expect(current).toMatchObject({ variables: { from: "canvas" }, rev: agentEdit.rev + 1 })
  })

  it("round-trips workflows.listItems with the attachment filter and no graph keys", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workspaceId = workspace.workspaceId
    const loose = await ok<{ workflowId: string }>("workflows", "create", { workspaceId, name: "loose" })
    const attached = workflowRepo.create({ workspaceId, name: "attached", collectionId: "col-1" })

    const defaultList = await ok<{ items: Array<Record<string, unknown>>; total: number }>("workflows", "listItems", {
      workspaceId,
    })
    expect(defaultList.total).toBe(1)
    expect(defaultList.items.map((item) => item.workflowId)).toEqual([loose.workflowId])
    for (const item of defaultList.items) {
      expect(item).not.toHaveProperty("nodes")
      expect(item).not.toHaveProperty("edges")
      expect(item).not.toHaveProperty("variables")
    }

    const all = await ok<{ items: Array<{ workflowId: string }>; total: number }>("workflows", "listItems", {
      workspaceId,
      includeAttached: true,
    })
    expect(all.total).toBe(2)
    expect(all.items.map((item) => item.workflowId).sort()).toEqual([loose.workflowId, attached.workflowId].sort())
  })

  it("keeps workflows.listItems payload bounded for 100 workflows of 50 nodes", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workspaceId = workspace.workspaceId
    const nodes = Array.from({ length: 50 }, (_, i) => ({
      nodeId: `n-${i}`,
      type: "http-request",
      position: { x: 0, y: 0 },
      config: { method: "GET", url: "https://api.example.test/items" },
    }))
    for (let i = 0; i < 100; i += 1) {
      workflowRepo.create({ workspaceId, name: `wf-${i}`, nodes: nodes as never, edges: [] })
    }

    const items = await ok("workflows", "listItems", { workspaceId })
    const full = await ok("workflows", "list", { workspaceId })
    const itemsJson = JSON.stringify(items)
    expect(itemsJson.length).toBeLessThan(50 * 1024)
    expect(itemsJson.length).toBeLessThan(0.05 * JSON.stringify(full).length)
  })

  it("returns not_found for an unknown workspace on workflows.listItems", async () => {
    const res = await router.dispatch({
      domain: "workflows",
      action: "listItems",
      payload: { workspaceId: "ws-nope" },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "not_found" } })
  })

  it("returns not_found for an unknown workspace (existence-hiding, never denied)", async () => {
    const res = await router.dispatch({
      domain: "workflows",
      action: "get",
      payload: { workspaceId: "ws-nope", workflowId: "w1" },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "not_found" } })
  })

  it("returns not_found for a missing domain.action", async () => {
    const res = await router.dispatch({ domain: "workflows", action: "teleport", payload: {} })
    expect(res).toMatchObject({ ok: false, error: { code: "not_found" } })
  })

  it("fails the whole workflow read when a stored node's config no longer validates", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    // A row an older build saved: on disk it is not checked against the node
    // schema, so it survives there; every full read validates its output.
    const stored = workflowRepo.create({
      workspaceId: workspace.workspaceId,
      name: "legacy",
      nodes: [
        { nodeId: "m", type: "merge", position: { x: 0, y: 0 }, config: { mergeStrategy: "any" } },
      ] as never,
      edges: [],
    })

    await expect(
      router.dispatch({
        domain: "workflows",
        action: "get",
        payload: { workspaceId: workspace.workspaceId, workflowId: stored.workflowId },
      }),
    ).rejects.toThrow(/mergeStrategy/)
  })

  it("returns validation for a malformed payload", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    // Missing required `name`.
    const res = await router.dispatch({
      domain: "workflows",
      action: "create",
      payload: { workspaceId: workspace.workspaceId },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "validation" } })
  })

  it("maps a delete-conflict to the conflict code", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const collection = await ok<{ collectionId: string }>("projects", "create", {
      workspaceId: workspace.workspaceId,
      name: "Col",
    })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "wf",
    })
    await ok("projects", "addWorkflow", {
      workspaceId: workspace.workspaceId,
      collectionId: collection.collectionId,
      workflowId: workflow.workflowId,
    })
    const res = await router.dispatch({
      domain: "projects",
      action: "delete",
      payload: { workspaceId: workspace.workspaceId, collectionId: collection.collectionId },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "conflict" } })
  })

  it("moves a workflow to another workspace, into a project there", async () => {
    const source = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Source", isPersonal: false })
    const target = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Target", isPersonal: false })
    const arrivals = await ok<{ collectionId: string }>("projects", "create", {
      workspaceId: target.workspaceId,
      name: "Arrivals",
    })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: source.workspaceId,
      name: "Mover",
    })

    const moved = await ok<{ workspaceId: string; collectionId: string | null }>(
      "workflows",
      "moveToWorkspace",
      {
        workspaceId: source.workspaceId,
        workflowId: workflow.workflowId,
        targetWorkspaceId: target.workspaceId,
        targetCollectionId: arrivals.collectionId,
      },
    )
    expect(moved).toMatchObject({
      workspaceId: target.workspaceId,
      collectionId: arrivals.collectionId,
    })

    // The source workspace can no longer see it, and the pair is not_found there.
    const res = await router.dispatch({
      domain: "workflows",
      action: "get",
      payload: { workspaceId: source.workspaceId, workflowId: workflow.workflowId },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "not_found" } })
  })

  it("duplicates a workflow in place, keeping its project and graph", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const project = await ok<{ collectionId: string }>("projects", "create", {
      workspaceId: workspace.workspaceId,
      name: "Checkout",
    })
    const source = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "Login",
      collectionId: project.collectionId,
      variables: { token: "abc" },
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "end", type: "end", position: { x: 100, y: 0 } },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "end" }],
    })

    const copy = await ok<{
      workflowId: string
      name: string
      collectionId: string | null
      variables: Record<string, unknown>
      nodes: unknown[]
      edges: unknown[]
    }>("workflows", "duplicate", { workspaceId: workspace.workspaceId, workflowId: source.workflowId })

    expect(copy.workflowId).not.toBe(source.workflowId)
    expect(copy).toMatchObject({
      name: "Login (copy)",
      collectionId: project.collectionId,
      variables: { token: "abc" },
    })
    expect(copy.nodes).toHaveLength(2)
    expect(copy.edges).toHaveLength(1)
  })

  it("answers a duplicate of a workflow outside the workspace as not_found, and rejects stray keys", async () => {
    const mine = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Mine", isPersonal: false })
    const theirs = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Theirs", isPersonal: false })
    const foreign = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: theirs.workspaceId,
      name: "Foreign",
    })

    const missing = await router.dispatch({
      domain: "workflows",
      action: "duplicate",
      payload: { workspaceId: mine.workspaceId, workflowId: foreign.workflowId },
    })
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } })

    // The copy's name is never the caller's to choose: a `name` is not accepted.
    const stray = await router.dispatch({
      domain: "workflows",
      action: "duplicate",
      payload: { workspaceId: theirs.workspaceId, workflowId: foreign.workflowId, name: "Mine now" },
    })
    expect(stray).toMatchObject({ ok: false, error: { code: "validation" } })
  })

  it("requires targetCollectionId on a workflow move — omitting it is not the same as null", async () => {
    const source = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Source", isPersonal: false })
    const target = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Target", isPersonal: false })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: source.workspaceId,
      name: "Mover",
    })

    const res = await router.dispatch({
      domain: "workflows",
      action: "moveToWorkspace",
      payload: {
        workspaceId: source.workspaceId,
        workflowId: workflow.workflowId,
        targetWorkspaceId: target.workspaceId,
      },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "validation" } })
  })

  it("moves a project and its workflows to another workspace", async () => {
    const source = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Source", isPersonal: false })
    const target = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Target", isPersonal: false })
    const project = await ok<{ collectionId: string }>("projects", "create", {
      workspaceId: source.workspaceId,
      name: "Checkout",
    })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: source.workspaceId,
      name: "Member",
      collectionId: project.collectionId,
    })

    const moved = await ok<{ workspaceId: string; workflowCount: number }>(
      "projects",
      "moveToWorkspace",
      {
        workspaceId: source.workspaceId,
        collectionId: project.collectionId,
        targetWorkspaceId: target.workspaceId,
      },
    )
    expect(moved).toMatchObject({ workspaceId: target.workspaceId, workflowCount: 1 })

    const arrived = await ok<{ items: { workflowId: string }[] }>("projects", "listWorkflows", {
      workspaceId: target.workspaceId,
      collectionId: project.collectionId,
    })
    expect(
      (arrived as unknown as { workflowId: string }[]).map((w) => w.workflowId),
    ).toEqual([workflow.workflowId])
  })

  it("rejects a same-workspace move as validation, not a silent no-op", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "Stayer",
    })

    const res = await router.dispatch({
      domain: "workflows",
      action: "moveToWorkspace",
      payload: {
        workspaceId: workspace.workspaceId,
        workflowId: workflow.workflowId,
        targetWorkspaceId: workspace.workspaceId,
        targetCollectionId: null,
      },
    })
    expect(res).toMatchObject({ ok: false, error: { code: "validation" } })
  })
})

describe("IPC handlers — run history maintenance", () => {
  it("lists summaries without node results, deletes one finished run and clears a workflow's history", async () => {
    const { workspaceId } = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const { workflowId } = await ok<{ workflowId: string }>("workflows", "create", { workspaceId, name: "demo" })
    const create = () => ok<{ runId: string }>("runs", "create", { workspaceId, workflowId })
    const first = await create()
    const second = await create()
    const live = await create()
    new RunRepository(db.kvStore).upsertNodeResult(first.runId, {
      nodeId: "http-1",
      status: "passed",
      duration: 1,
      response: { body: "large-response-body" },
    })
    await ok("runs", "cancel", { workspaceId, runId: first.runId })
    await ok("runs", "cancel", { workspaceId, runId: second.runId })

    const page = await ok<{ items: Record<string, unknown>[] }>("runs", "history", { workspaceId, workflowId })
    expect(page.items).toHaveLength(3)
    expect(page.items.find((item) => item["runId"] === first.runId)).toMatchObject({ nodeCount: 1 })
    expect(JSON.stringify(page)).not.toContain("large-response-body")
    expect(page.items.every((item) => !("results" in item))).toBe(true)

    // A run still pending or running is refused, not deleted under the scheduler.
    const refused = await router.dispatch({ domain: "runs", action: "delete", payload: { workspaceId, runId: live.runId } })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.code).toBe("conflict")

    expect(await ok("runs", "delete", { workspaceId, runId: first.runId })).toBeNull()
    expect(await ok("runs", "clearHistory", { workspaceId, workflowId })).toEqual({ deleted: 1 })
    const left = await ok<{ items: { runId: string }[] }>("runs", "history", { workspaceId, workflowId })
    expect(left.items.map((item) => item.runId)).toEqual([live.runId])
  })
})

describe("IPC handlers — nodePresets domain", () => {
  it("round-trips create/list/update/delete through the router", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await ok<{ presetId: string; nodeType: string; config: Record<string, unknown> }>(
      "nodePresets",
      "create",
      {
        workspaceId: workspace.workspaceId,
        name: "Standard auth headers",
        nodeType: "http-request",
        config: { headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }] },
      },
    )
    expect(created).toMatchObject({ nodeType: "http-request" })

    const listed = await ok<{ items: { presetId: string }[]; total: number }>("nodePresets", "list", {
      workspaceId: workspace.workspaceId,
    })
    expect(listed.total).toBe(1)
    expect(listed.items[0]?.presetId).toBe(created.presetId)

    const renamed = await ok<{ name: string }>("nodePresets", "update", {
      workspaceId: workspace.workspaceId,
      presetId: created.presetId,
      name: "Auth headers",
    })
    expect(renamed.name).toBe("Auth headers")

    expect(
      await ok("nodePresets", "delete", { workspaceId: workspace.workspaceId, presetId: created.presetId }),
    ).toBeNull()
    expect((await ok<{ total: number }>("nodePresets", "list", { workspaceId: workspace.workspaceId })).total).toBe(0)
  })

  it("accepts a legacy string headers config and stores it canonicalised", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await ok<{ config: Record<string, unknown> }>("nodePresets", "create", {
      workspaceId: workspace.workspaceId,
      name: "Legacy",
      nodeType: "http-request",
      config: { headers: "Accept: application/json" },
    })
    expect(created.config).toEqual({ headers: [{ key: "Accept", value: "application/json" }] })
  })

  it("rejects an unknown node type and a config the node type would refuse", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })

    // `start` carries no config, so it is not a preset node type at all.
    expect(
      await router.dispatch({
        domain: "nodePresets",
        action: "create",
        payload: { workspaceId: workspace.workspaceId, name: "Nope", nodeType: "start" },
      }),
    ).toMatchObject({ ok: false, error: { code: "validation" } })

    expect(
      await router.dispatch({
        domain: "nodePresets",
        action: "create",
        payload: {
          workspaceId: workspace.workspaceId,
          name: "Nope",
          nodeType: "delay",
          config: { url: "https://api.test" },
        },
      }),
    ).toMatchObject({ ok: false, error: { code: "validation" } })
  })

  it("hides an unknown workspace as not_found", async () => {
    expect(
      await router.dispatch({
        domain: "nodePresets",
        action: "list",
        payload: { workspaceId: "ws-unknown" },
      }),
    ).toMatchObject({ ok: false, error: { code: "not_found" } })
  })
})

describe("IPC handlers — no secret plaintext in read responses (QA: task-13-handler-no-secret-leak)", () => {
  const PLAINTEXT = "super-secret-value-1234"

  it("returns a scope public key for write-only secret ingress", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const publicKey = await ok<{ keyId: string; publicKey: string; algorithm: string }>("secrets", "publicKey", {
      workspaceId: workspace.workspaceId,
      scopeType: "workspace",
      scopeId: workspace.workspaceId,
    })

    expect(publicKey).toMatchObject({
      keyId: `sealed-box:workspace:${workspace.workspaceId}`,
      algorithm: "libsodium-sealed-box",
    })
    expect(Buffer.from(publicKey.publicKey, "base64")).toHaveLength(32)
  })

  it("workflows.get, environments.list, and secrets.list never surface secret plaintext or sealed bytes", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })

    // The secret value lives ONLY in the sealed store; a reference lives in the workflow.
    await ok("secrets", "set", {
      workspaceId: workspace.workspaceId,
      name: "TEST_KEY",
      scopeType: "workspace",
      scopeId: workspace.workspaceId,
      keyId: "k1",
      sealed: new TextEncoder().encode(PLAINTEXT),
    })
    const env = await ok<{ environmentId: string }>("environments", "create", {
      workspaceId: workspace.workspaceId,
      name: "Env",
      variables: { base: "http://api", token: "{{secrets.TEST_KEY}}" },
    })
    const workflow = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "wf",
      variables: { auth: "{{secrets.TEST_KEY}}" },
    })

    const got = await ok("workflows", "get", {
      workspaceId: workspace.workspaceId,
      workflowId: workflow.workflowId,
    })
    const envs = await ok("environments", "list", { workspaceId: workspace.workspaceId })
    const secrets = await ok("secrets", "list", {
      workspaceId: workspace.workspaceId,
      scopeType: "workspace",
      scopeId: workspace.workspaceId,
    })

    for (const payload of [got, envs, secrets]) {
      const serialized = JSON.stringify(payload)
      expect(serialized).not.toContain(PLAINTEXT)
    }
    // The reference placeholder DOES survive — it is not a secret value.
    expect(JSON.stringify(got)).toContain("{{secrets.TEST_KEY}}")
    // Metadata only: the sealed field never crosses the boundary.
    expect(JSON.stringify(secrets)).not.toContain("sealed")
    expect((secrets as { metadata?: unknown }[])?.[0]).toMatchObject({ name: "TEST_KEY", keyId: "k1" })
    void env
  })

  it("environments.create/update reject a legacy 'secrets' field and never return one", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })

    const rejected = await router.dispatch({
      domain: "environments",
      action: "create",
      payload: { workspaceId: workspace.workspaceId, name: "Env", secrets: { KEY: "plaintext" } },
    })
    expect(rejected.ok).toBe(false)

    const env = await ok<{ environmentId: string; secrets: Record<string, unknown> }>("environments", "create", {
      workspaceId: workspace.workspaceId,
      name: "Env",
    })
    expect(env.secrets).toEqual({})

    const listed = await ok<{ items: { secrets: Record<string, unknown> }[] }>("environments", "list", {
      workspaceId: workspace.workspaceId,
    })
    expect(listed.items.every((item) => Object.keys(item.secrets).length === 0)).toBe(true)
  })

  it("environments.setDefault moves the workspace default, returns the environment, and rejects a foreign or unknown one", async () => {
    const workspace = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const other = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Other" })
    const first = await ok<{ environmentId: string }>("environments", "create", {
      workspaceId: workspace.workspaceId,
      name: "First",
      isDefault: true,
    })
    const second = await ok<{ environmentId: string }>("environments", "create", {
      workspaceId: workspace.workspaceId,
      name: "Second",
    })

    const result = await ok<{ environmentId: string; isDefault: boolean; secrets: Record<string, unknown> }>(
      "environments",
      "setDefault",
      { workspaceId: workspace.workspaceId, environmentId: second.environmentId },
    )
    expect(result).toMatchObject({ environmentId: second.environmentId, isDefault: true, secrets: {} })

    const listed = await ok<{ items: { environmentId: string; isDefault: boolean }[] }>("environments", "list", {
      workspaceId: workspace.workspaceId,
    })
    expect(listed.items.filter((item) => item.isDefault).map((item) => item.environmentId)).toEqual([second.environmentId])
    expect(listed.items.find((item) => item.environmentId === first.environmentId)?.isDefault).toBe(false)

    const foreign = await router.dispatch({
      domain: "environments",
      action: "setDefault",
      payload: { workspaceId: other.workspaceId, environmentId: first.environmentId },
    })
    expect(foreign).toMatchObject({ ok: false, error: { code: "not_found" } })
    const extra = await router.dispatch({
      domain: "environments",
      action: "setDefault",
      payload: { workspaceId: workspace.workspaceId, environmentId: first.environmentId, isDefault: false },
    })
    expect(extra.ok).toBe(false)
  })
})

describe("workflows.diagnose — variables a calling workflow passes in", () => {
  const node = (nodeId: string, type: string, x: number, config: Record<string, unknown> = {}) =>
    ({ nodeId, type, position: { x, y: 0 }, config })
  const edges = (ids: readonly string[]) => ids.slice(1).map((target, index) => ({ edgeId: `e${index}`, source: ids[index]!, target }))

  async function sourceMissing(workspaceId: string, workflowId: string): Promise<unknown[]> {
    const diagnosis = await ok<{ diagnostics: { code: string; evidence?: { variableName?: unknown } }[] }>("workflows", "diagnose", { workspaceId, workflowId })
    return diagnosis.diagnostics.filter((item) => item.code === "variable_source_missing").map((item) => item.evidence?.variableName).sort()
  }

  it("counts a caller's inputMapping keys and forEach variables as set in the called workflow", async () => {
    const { workspaceId } = await ok<{ workspaceId: string }>("workspaces", "create", { name: "Calls" })
    const child = await ok<{ workflowId: string }>("workflows", "create", {
      workspaceId,
      name: "Per case",
      nodes: [
        node("start", "start", 0),
        node("read", "http-request", 100, { method: "GET", url: "https://api.example.test/{{variables.case.title}}/{{variables.i}}/{{variables.tenant}}/{{variables.stray}}" }),
        node("end", "end", 200),
      ],
      edges: edges(["start", "read", "end"]),
    })
    expect(await sourceMissing(workspaceId, child.workflowId)).toEqual(["case", "i", "stray", "tenant"])

    await ok("workflows", "create", {
      workspaceId,
      name: "Every case",
      nodes: [
        node("start", "start", 0),
        node("call", "workflow", 100, {
          targetWorkflowId: child.workflowId,
          inputMapping: { tenant: "north" },
          forEach: { items: "[{\"title\":\"one\"}]", itemVariable: "case", indexVariable: "i" },
        }),
        node("end", "end", 200),
      ],
      edges: edges(["start", "call", "end"]),
    })
    expect(await sourceMissing(workspaceId, child.workflowId)).toEqual(["stray"])
  })
})
