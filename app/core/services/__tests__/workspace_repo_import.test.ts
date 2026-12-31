import { afterEach, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { analyzeWorkflowGraph } from "@shared/analysis/workflow_graph_analyzer"
import { initDatabase, type InitializedDatabase } from "../../db"
import { CollectionRepository, EnvironmentRepository, NodePresetRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { workspaceSnapshot, type WorkspaceSnapshot } from "../workspace_repo_format"
import { WorkspaceRepoImporter } from "../workspace_repo_import"

interface Store {
  readonly db: InitializedDatabase
  readonly workspaces: WorkspaceRepository
  readonly collections: CollectionRepository
  readonly workflows: WorkflowRepository
  readonly environments: EnvironmentRepository
  readonly presets: NodePresetRepository
  readonly workspaceId: string
  readonly importer: WorkspaceRepoImporter
  readonly changes: Array<{ readonly kind: string; readonly workflowId?: string }>
}

const stores: Store[] = []

function openStore(): Store {
  const db = initDatabase({ databasePath: ":memory:" })
  const workspaces = new WorkspaceRepository(db.kvStore)
  const collections = new CollectionRepository(db.kvStore)
  const changes: Array<{ readonly kind: string; readonly workflowId?: string }> = []
  const workflows = new WorkflowRepository(db.kvStore, (event) => changes.push({ kind: event.kind, workflowId: event.workflowId }))
  const environments = new EnvironmentRepository(db.kvStore)
  const presets = new NodePresetRepository(db.kvStore)
  const workspaceId = workspaces.create({ name: "Workspace", slug: "workspace", description: "local description" }).workspaceId
  const store = {
    db,
    workspaces,
    collections,
    workflows,
    environments,
    presets,
    workspaceId,
    importer: new WorkspaceRepoImporter(workspaces, collections, workflows, environments, presets),
    changes,
  }
  stores.push(store)
  return store
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) store.db.close()
})

function seedUserEnvironment(store: Store): void {
  store.db.kvStore.set(
    "INSERT INTO environments (id, workspace_id, scopeType, scopeId, name, slug, variables_json, settings_json) VALUES (?, ?, 'user', ?, ?, ?, ?, ?)",
    ["env-user", store.workspaceId, "owner", "User env", "user-env", "{}", JSON.stringify({ description: null, swaggerDocUrl: null, baseEnvironmentId: null, secrets: {}, isDefault: true })],
  )
}

function seed(store: Store): void {
  const project = store.collections.create({
    collectionId: "proj-main",
    workspaceId: store.workspaceId,
    name: "Main",
    workflowOrder: [{ workflowId: "wf-stale", order: 0, enabled: false, continueOnFail: true }],
  })
  store.environments.create({ environmentId: "env-root", workspaceId: store.workspaceId, name: "Root env", variables: { region: "eu" } })
  store.environments.create({
    environmentId: "env-main",
    workspaceId: store.workspaceId,
    name: "Main env",
    baseEnvironmentId: "env-root",
    isDefault: true,
    variables: { token: "local-env-token" },
  })
  store.presets.create({
    presetId: "preset-main",
    workspaceId: store.workspaceId,
    name: "Main request",
    nodeType: "http-request",
    config: {
      method: "GET",
      url: "https://api.example.test",
      headers: [{ key: "X-Trace", value: "{{secrets.TRACE}}" }],
      body: '{"password":"preset-literal"}',
    },
  })
  store.workflows.create({
    workflowId: "wf-member",
    workspaceId: store.workspaceId,
    collectionId: project.collectionId,
    name: "Member",
    variables: { password: "local-password", apiKey: "local-api-key" },
    nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } } as WorkflowNode],
  })
  store.workflows.create({
    workflowId: "wf-free",
    workspaceId: store.workspaceId,
    name: "Free workflow",
    nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } } as WorkflowNode],
  })
}

function snapshotOf(store: Store): WorkspaceSnapshot {
  const environments = store.environments.listByWorkspace(store.workspaceId).items
  return workspaceSnapshot({
    workspace: store.workspaces.getById(store.workspaceId)!,
    projects: store.collections.listByWorkspace(store.workspaceId).items,
    workflows: store.workflows.listByWorkspace(store.workspaceId, true).items,
    environments,
    presets: store.presets.listByWorkspace(store.workspaceId).items,
  })
}

function withSnapshot(snapshot: WorkspaceSnapshot, edit: (draft: {
  workspace: WorkspaceSnapshot["workspace"]
  projects: Array<WorkspaceSnapshot["projects"][number]>
  workflows: Array<WorkspaceSnapshot["workflows"][number]>
  environments: Array<WorkspaceSnapshot["environments"][number]>
  presets: Array<WorkspaceSnapshot["presets"][number]>
}) => void): WorkspaceSnapshot {
  const draft = {
    workspace: { ...snapshot.workspace },
    projects: snapshot.projects.map((project) => ({ ...project, workflowOrder: [...project.workflowOrder] })),
    workflows: snapshot.workflows.map((workflow) => ({ ...workflow, variables: { ...workflow.variables }, nodes: [...workflow.nodes] })),
    environments: snapshot.environments.map((environment) => ({ ...environment, variables: { ...environment.variables } })),
    presets: snapshot.presets.map((preset) => ({ ...preset, config: { ...preset.config } })),
  }
  edit(draft)
  return draft
}

it("WorkspaceRepoImporter upserts by id, removes absent workspace records and preserves user environments", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    store.collections.create({ collectionId: "proj-extra", workspaceId: store.workspaceId, name: "Extra" })
    store.workflows.create({ workflowId: "wf-extra", workspaceId: store.workspaceId, name: "Extra" })
    store.environments.create({ environmentId: "env-extra", workspaceId: store.workspaceId, name: "Extra" })
    store.presets.create({ presetId: "preset-extra", workspaceId: store.workspaceId, name: "Extra", nodeType: "delay", config: { duration: 10 } })
    store.db.kvStore.set(
      "INSERT INTO environments (id, workspace_id, scopeType, scopeId, name, slug, variables_json, settings_json) VALUES (?, ?, 'user', ?, ?, ?, ?, ?)",
      ["env-user", store.workspaceId, "owner", "User env", "user-env", "{}", JSON.stringify({ description: null, swaggerDocUrl: null, baseEnvironmentId: null, secrets: {}, isDefault: true })],
    )
    store.changes.length = 0

    store.importer.apply(store.workspaceId, snapshot)

    expect(store.collections.listByWorkspace(store.workspaceId).items.map((project) => project.collectionId)).toEqual(["proj-main"])
    expect(store.workflows.listByWorkspace(store.workspaceId, true).items.map((workflow) => workflow.workflowId).sort()).toEqual(["wf-free", "wf-member"])
    expect(store.environments.listByWorkspace(store.workspaceId).items.map((environment) => environment.environmentId).sort()).toEqual(["env-main", "env-root", "env-user"])
    expect(store.presets.listByWorkspace(store.workspaceId).items.map((preset) => preset.presetId)).toEqual(["preset-main"])
    expect(store.changes).toEqual([{ kind: "delete", workflowId: "wf-extra" }])
})

it("WorkspaceRepoImporter keeps redacted literals, but replaces a genuinely changed value and returns the placeholder warning", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const redacted = store.importer.apply(store.workspaceId, snapshot)
    expect(store.workflows.getById("wf-member")?.variables.password).toBe("local-password")
    expect(redacted).toEqual([])

    const changed = withSnapshot(snapshot, (draft) => {
      const workflow = draft.workflows.find((item) => item.workflowId === "wf-member")!
      ;(workflow.variables as Record<string, unknown>)["password"] = "changed-password"
      ;(workflow.variables as Record<string, unknown>)["unavailableCredential"] = "<SECRET>"
    })
    const warnings = store.importer.apply(store.workspaceId, changed)
    expect(store.workflows.getById("wf-member")?.variables.password).toBe("changed-password")
    expect(store.workflows.getById("wf-member")?.variables.apiKey).toBe("local-api-key")
    expect(warnings).toEqual([expect.stringContaining('Workflow \'Member\' has the placeholder "<SECRET>"')])
})

it("WorkspaceRepoImporter applies browser settings from a Git file and clears them when the file removes them", () => {
  const store = openStore()
  seed(store)
  const withBrowser = withSnapshot(snapshotOf(store), (draft) => {
    const workflow = draft.workflows.find((item) => item.workflowId === "wf-member")!
    workflow.browser = { locale: "fr-FR", timezoneId: "Europe/Paris" }
  })
  store.importer.apply(store.workspaceId, withBrowser)
  expect(store.workflows.getById("wf-member")?.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })

  const without = withSnapshot(withBrowser, (draft) => {
    const workflow = draft.workflows.find((item) => item.workflowId === "wf-member")!
    delete (workflow as unknown as Record<string, unknown>)["browser"]
  })
  store.importer.apply(store.workspaceId, without)
  expect(store.workflows.getById("wf-member")?.browser).toBeUndefined()
})

it("WorkspaceRepoImporter rolls back all writes and withholds workflow notifications when an import fails", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const invalid = withSnapshot(snapshot, (draft) => {
      draft.workspace.name = "should roll back"
      const item = draft.workflows.find((workflow) => workflow.workflowId === "wf-member")!
      ;(item.nodes as unknown[])[0] = { nodeId: "bad", type: "not-a-node", position: { x: 0, y: 0 } }
    })
    store.changes.length = 0

    expect(() => store.importer.apply(store.workspaceId, invalid)).toThrow()
    expect(store.workspaces.getById(store.workspaceId)?.name).toBe("Workspace")
    expect(store.changes).toEqual([])
})

it("WorkspaceRepoImporter records git revisions only for changed workflows and leaves identical imports untouched", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const changed = withSnapshot(snapshot, (draft) => { draft.workflows.find((workflow) => workflow.workflowId === "wf-member")!.name = "Changed" })

    store.importer.apply(store.workspaceId, changed)
    expect(store.workflows.revisions.list("wf-member").map((revision) => revision.source)).toEqual(["git"])
    expect(store.workflows.revisions.list("wf-free")).toEqual([])
    const notifications = [...store.changes]
    store.importer.apply(store.workspaceId, changed)
    expect(store.workflows.revisions.list("wf-member")).toHaveLength(1)
    expect(store.changes).toEqual(notifications)
})

it("WorkspaceRepoImporter makes an identical first import without revisions or workflow notifications", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    store.changes.length = 0

    store.importer.apply(store.workspaceId, snapshot)

    expect(store.workflows.revisions.list("wf-member")).toEqual([])
    expect(store.workflows.revisions.list("wf-free")).toEqual([])
    expect(store.changes).toEqual([])
})

it("WorkspaceRepoImporter resolves defaults deterministically and preserves project order and project-less workflows", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const unusual = withSnapshot(snapshot, (draft) => {
      draft.projects[0] = { ...draft.projects[0]!, workflowOrder: [
        { workflowId: "wf-not-a-member", enabled: false, continueOnFail: true },
        { workflowId: "wf-member", enabled: true, continueOnFail: false },
        { workflowId: "wf-member", enabled: false, continueOnFail: true },
        { workflowId: "wf-does-not-exist", enabled: true, continueOnFail: false },
      ] }
      draft.environments.push({ ...draft.environments[0]!, environmentId: "env-second", name: "Second", isDefault: true })
      draft.environments[0] = { ...draft.environments[0]!, isDefault: true }
    })
    store.importer.apply(store.workspaceId, unusual)

    expect(store.environments.listByWorkspace(store.workspaceId).items.filter((environment) => environment.isDefault).map((environment) => environment.environmentId)).toEqual(["env-main"])
    expect(store.collections.getById("proj-main")?.workflowOrder).toEqual([
      { workflowId: "wf-not-a-member", order: 0, enabled: false, continueOnFail: true },
      { workflowId: "wf-member", order: 1, enabled: true, continueOnFail: false },
      { workflowId: "wf-member", order: 2, enabled: false, continueOnFail: true },
      { workflowId: "wf-does-not-exist", order: 3, enabled: true, continueOnFail: false },
    ])
    expect(store.workflows.getById("wf-free")?.collectionId).toBeNull()

    const oneClaim = withSnapshot(snapshotOf(store), (draft) => {
      draft.environments.forEach((environment) => { environment.isDefault = environment.environmentId === "env-second" })
    })
    store.importer.apply(store.workspaceId, oneClaim)
    expect(store.environments.listByWorkspace(store.workspaceId).items.filter((environment) => environment.isDefault).map((environment) => environment.environmentId)).toEqual(["env-second"])

    const noClaims = withSnapshot(snapshotOf(store), (draft) => { draft.environments.forEach((environment) => { environment.isDefault = false }) })
    store.importer.apply(store.workspaceId, noClaims)
    expect(store.environments.getById("env-second")?.isDefault).toBe(true)
})

it("WorkspaceRepoImporter repairs a missing workspace default without changing a user-scoped default", () => {
    const store = openStore()
    seed(store)
    store.environments.update("env-main", { isDefault: false })
    seedUserEnvironment(store)
    const snapshot = snapshotOf(store)

    const warnings = store.importer.apply(store.workspaceId, snapshot)

    expect(store.environments.getById("env-main")?.isDefault).toBe(true)
    expect(store.environments.getById("env-user")?.isDefault).toBe(true)
    expect(warnings).toEqual(["No default environment was set; 'Main env' is now the workspace default."])
})

it("WorkspaceRepoImporter resolves a base that appears after the environment extending it, and refuses a missing one", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const childFirst = withSnapshot(snapshot, (draft) => {
      draft.environments = [...draft.environments].reverse()
      draft.environments.push({
        ...draft.environments[0]!,
        environmentId: "env-leaf",
        name: "Leaf",
        baseEnvironmentId: "env-main",
      })
    })
    childFirst.environments.sort((left, right) => left.environmentId.localeCompare(right.environmentId))

    store.importer.apply(store.workspaceId, childFirst)
    expect(store.environments.getById("env-leaf")?.baseEnvironmentId).toBe("env-main")
    expect(store.environments.getById("env-main")?.baseEnvironmentId).toBe("env-root")

    const missing = withSnapshot(snapshotOf(store), (draft) => {
      draft.environments = draft.environments.map((environment) =>
        (environment.environmentId === "env-leaf" ? { ...environment, baseEnvironmentId: "env-ghost" } : environment))
    })
    expect(() => store.importer.apply(store.workspaceId, missing)).toThrow(/environment 'Leaf' extends an environment that is not in this workspace/)
    expect(store.environments.getById("env-leaf")?.baseEnvironmentId).toBe("env-main")
})

it("WorkspaceRepoImporter clears a base reference to an environment the repository removed", () => {
    const store = openStore()
    seed(store)
    const snapshot = withSnapshot(snapshotOf(store), (draft) => {
      draft.environments = draft.environments.filter((environment) => environment.environmentId !== "env-root")
      draft.environments = draft.environments.map((environment) =>
        (environment.environmentId === "env-main" ? { ...environment, baseEnvironmentId: null } : environment))
    })
    // A local-only environment the repository never held, extending the removed one.
    store.environments.create({ environmentId: "env-local", workspaceId: store.workspaceId, name: "Local only", baseEnvironmentId: "env-root" })

    store.importer.apply(store.workspaceId, snapshot)

    expect(store.environments.getById("env-root")).toBeUndefined()
    expect(store.environments.getById("env-local")).toBeUndefined()
    expect(store.environments.getById("env-main")?.baseEnvironmentId).toBeNull()
})

it("WorkspaceRepoImporter creates, updates and deletes presets by their stable id, keeping a withheld literal config", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    const changed = withSnapshot(snapshot, (draft) => {
      const preset = draft.presets.find((item) => item.presetId === "preset-main")!
      preset.name = "Renamed"
      preset.config = { method: "POST", url: "https://api.example.test" }
      draft.presets.push({
        presetId: "preset-new",
        name: "New",
        nodeType: "delay",
        config: { duration: 100 },
      })
    })

    store.importer.apply(store.workspaceId, changed)

    expect(store.presets.listByWorkspace(store.workspaceId).items.map((preset) => [preset.presetId, preset.name]).sort()).toEqual([
      ["preset-main", "Renamed"],
      ["preset-new", "New"],
    ])
    expect(store.presets.getById("preset-main")?.config).toEqual({ method: "POST", url: "https://api.example.test" })

    const redactedStore = openStore()
    seed(redactedStore)
    const redacted = withSnapshot(snapshotOf(redactedStore), (draft) => {
      const preset = draft.presets.find((item) => item.presetId === "preset-main")!
      preset.config["body"] = JSON.stringify({ password: "<SECRET>" }, null, 2)
    })
    redactedStore.importer.apply(redactedStore.workspaceId, redacted)
    expect(redactedStore.presets.getById("preset-main")?.config).toEqual({
      method: "GET",
      url: "https://api.example.test",
      headers: [{ key: "X-Trace", value: "{{secrets.TRACE}}" }],
      body: '{"password":"preset-literal"}',
    })

    const removed = withSnapshot(snapshotOf(store), (draft) => {
      draft.presets = draft.presets.filter((preset) => preset.presetId !== "preset-new")
    })
    store.importer.apply(store.workspaceId, removed)
    expect(store.presets.getById("preset-new")).toBeUndefined()
})

it("WorkspaceRepoImporter keeps a stored request when a file written before counts of tokens were kept says <SECRET> for one", () => {
  const store = openStore()
  seed(store)
  const config = {
    method: "POST" as const,
    url: "https://api.example.test/chat",
    headers: [{ key: "auth_token_count", value: "5" }],
    body: '{"max_tokens":50,"password":"local-literal"}',
  }
  const nodes = [...store.workflows.getById("wf-member")!.nodes, { nodeId: "chat", type: "http-request", position: { x: 1, y: 0 }, config } as WorkflowNode]
  store.workflows.update("wf-member", { nodes, nodeTemplates: [{ name: "Chat", type: "http-request", config }] })
  store.presets.update("preset-main", { config })
  // What those versions wrote: the count withheld in the body, the header row gone.
  const old = { method: config.method, url: config.url, headers: [], body: JSON.stringify({ max_tokens: "<SECRET>", password: "<SECRET>" }, null, 2) }
  const before = withSnapshot(snapshotOf(store), (draft) => {
    const workflow = draft.workflows.find((item) => item.workflowId === "wf-member")!
    for (const node of workflow.nodes as { type: string; config?: unknown }[]) if (node.type === "http-request") node.config = old
    workflow.nodeTemplates = [{ name: "Chat", type: "http-request", config: old }]
    draft.presets.find((item) => item.presetId === "preset-main")!.config = old
  })
  const stored = (): unknown[] => [
    store.workflows.getById("wf-member")!.nodes.find((node) => node.type === "http-request")!.config,
    store.workflows.getById("wf-member")!.nodeTemplates,
    store.presets.getById("preset-main")!.config,
  ]
  const kept = stored()

  expect(store.importer.apply(store.workspaceId, before)).toEqual([])
  expect(stored()).toEqual(kept)
})

it("WorkspaceRepoImporter keeps the local #… part of addresses when a file written without it is imported", () => {
  const store = openStore()
  seed(store)
  const page = "https://app.test/#/login"
  const config = { method: "POST" as const, url: "https://api.example.test/chat?max_tokens=5#/chat", body: '{"max_tokens":50,"password":"local-literal"}' }
  const nodes = [...store.workflows.getById("wf-member")!.nodes, { nodeId: "chat", type: "http-request", position: { x: 1, y: 0 }, config } as WorkflowNode]
  store.workflows.update("wf-member", { nodes, variables: { page }, nodeTemplates: [{ name: "Chat", type: "http-request", config }] })
  store.presets.update("preset-main", { config })
  store.environments.update("env-main", { variables: { page } })
  const old = { method: config.method, url: "https://api.example.test/chat?max_tokens=5", body: JSON.stringify({ max_tokens: 50, password: "<SECRET>" }, null, 2) }
  const oldPage = "https://app.test/"
  const before = withSnapshot(snapshotOf(store), (draft) => {
    const workflow = draft.workflows.find((item) => item.workflowId === "wf-member")!
    for (const node of workflow.nodes as { type: string; config?: unknown }[]) if (node.type === "http-request") node.config = old
    workflow.nodeTemplates = [{ name: "Chat", type: "http-request", config: old }]
    workflow.variables = { page: oldPage }
    draft.presets.find((item) => item.presetId === "preset-main")!.config = old
    draft.environments.find((item) => item.environmentId === "env-main")!.variables = { page: oldPage }
  })
  const stored = (): unknown[] => [
    store.workflows.getById("wf-member")!.nodes.find((node) => node.type === "http-request")!.config,
    store.workflows.getById("wf-member")!.nodeTemplates,
    store.workflows.getById("wf-member")!.variables,
    store.presets.getById("preset-main")!.config,
    store.environments.getById("env-main")!.variables,
  ]
  const kept = stored()

  expect(store.importer.apply(store.workspaceId, before)).toEqual([])
  expect(stored()).toEqual(kept)
})

it("WorkspaceRepoImporter detaches selections for deleted environments but preserves user-scoped selections", () => {
    const store = openStore()
    seed(store)
    store.environments.create({ environmentId: "env-removed", workspaceId: store.workspaceId, name: "Removed" })
    seedUserEnvironment(store)
    store.workflows.update("wf-member", { selectedEnvironmentId: "env-removed" })
    store.workflows.update("wf-free", { selectedEnvironmentId: "env-user" })
    const snapshot = withSnapshot(snapshotOf(store), (draft) => {
      draft.environments = draft.environments.filter((environment) => environment.environmentId !== "env-removed")
    })

    store.importer.apply(store.workspaceId, snapshot)

    expect(store.workflows.getById("wf-member")?.selectedEnvironmentId).toBeNull()
    expect(store.workflows.getById("wf-free")?.selectedEnvironmentId).toBe("env-user")
    expect(store.environments.getById("env-removed")).toBeUndefined()
})

it("WorkspaceRepoImporter refuses workflows attached to a project absent from the snapshot before writing", () => {
    const store = openStore()
    seed(store)
    const snapshot = withSnapshot(snapshotOf(store), (draft) => {
      draft.workspace.name = "must not write"
      const workflow = draft.workflows.find((item) => item.workflowId === "wf-free")!
      ;(workflow as { projectId: string | null }).projectId = "proj-ghost"
    })

    expect(() => store.importer.apply(store.workspaceId, snapshot)).toThrow(/workflow 'Free workflow' belongs to a project that is not in the snapshot/)
    expect(store.workspaces.getById(store.workspaceId)?.name).toBe("Workspace")
})

it("WorkspaceRepoImporter rolls back a deletion-stage failure and discards queued notifications", () => {
    const store = openStore()
    seed(store)
    const snapshot = snapshotOf(store)
    store.collections.create({ collectionId: "proj-extra", workspaceId: store.workspaceId, name: "Extra" })
    store.workflows.create({ workflowId: "wf-extra", workspaceId: store.workspaceId, name: "Extra" })
    store.changes.length = 0
    vi.spyOn(store.collections, "park").mockImplementation(() => { throw new Error("late delete failure") })

    expect(() => store.importer.apply(store.workspaceId, snapshot)).toThrow("late delete failure")
    expect(store.workflows.getById("wf-extra")).toBeDefined()
    expect(store.collections.getById("proj-extra")).toBeDefined()
    expect(store.changes).toEqual([])
})

it("WorkspaceRepoImporter refuses a snapshot whose workspace id differs from the target", () => {
    const store = openStore()
    seed(store)
    const snapshot = withSnapshot(snapshotOf(store), (draft) => { draft.workspace.workspaceId = "another-workspace" })
    expect(() => store.importer.apply(store.workspaceId, snapshot)).toThrow(/does not match target workspace/)
})

/**
 * Git sync is a file-shaped import, not an authored write: it goes through the
 * repository so a repository that already holds a graph the editor would now
 * refuse (two edges on one connection) still imports, and `workflow_diagnose`
 * is what reports it. Refusing the import would leave the user no way to pull
 * their own repository.
 */
it("WorkspaceRepoImporter imports a graph with a repeated connection instead of refusing it", () => {
    const store = openStore()
    store.workflows.create({
      workflowId: "wf-repeat",
      workspaceId: store.workspaceId,
      name: "Repeated connection",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "end", type: "end", position: { x: 100, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "end" },
        { edgeId: "e2", source: "start", target: "end" },
      ],
    })
    const snapshot = snapshotOf(store)
    store.workflows.delete("wf-repeat")

    expect(() => store.importer.apply(store.workspaceId, snapshot)).not.toThrow()

    const stored = store.workflows.getById("wf-repeat")!
    expect(stored.edges.map((edge) => edge.edgeId).sort()).toEqual(["e1", "e2"])
    expect(analyzeWorkflowGraph(stored).diagnostics.map((item) => item.code)).toContain("duplicate_edge")
})
