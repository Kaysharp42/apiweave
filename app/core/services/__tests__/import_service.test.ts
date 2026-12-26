import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ScopeResolver, type ScopeExistence } from "../scope_resolver"
import { ImportService } from "../import_service"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowBundle } from "../import_service"

let db: InitializedDatabase
let service: ImportService
let wsId: string
let environments: EnvironmentRepository
let workflows: WorkflowRepository
let collections: CollectionRepository
let workspaces: WorkspaceRepository

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  const scopeResolver = new ScopeResolver(existence)
  service = new ImportService(workflows, environments, collections, scopeResolver)
  wsId = workspaces.create({ name: "test", slug: "test" }).workspaceId
})

afterEach(() => db.close())

describe("ImportService — workflow bundle export/import", () => {
  it("exports a bundle with {workflow, environments, secretReferences, metadata} shape", async () => {
    const wf = await service.importWorkflow(wsId, {
      workflow: {
        name: "Test WF",
        nodes: [{ nodeId: "n1", type: "http-request", label: "req", position: { x: 0, y: 0 }, config: { method: "GET", url: "https://a.com", headers: "", queryParams: "", cookies: "", timeout: 30, followRedirects: true, extractors: {} } }],
        edges: [],
        variables: {},
      },
      environments: [],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 0, secretReferenceCount: 0 },
    }, false, true)

    const bundle = await service.exportWorkflow(wsId, wf.workflowId, false)
    expect(bundle).toHaveProperty("workflow")
    expect(bundle).toHaveProperty("environments")
    expect(bundle).toHaveProperty("secretReferences")
    expect(bundle).toHaveProperty("metadata")
    expect(bundle.workflow.name).toBe("Test WF")
  })

  it("carries browser settings through a workflow bundle, omitting them when absent", async () => {
    const localized = workflows.create({ workspaceId: wsId, name: "Localized", browser: { locale: "fr-FR", timezoneId: "Europe/Paris" } })
    const bundle = await service.exportWorkflow(wsId, localized.workflowId, false)
    expect(bundle.workflow.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })

    const target = workspaces.create({ name: "target", slug: "target" }).workspaceId
    const imported = await service.importWorkflow(target, bundle, false, false)
    expect(workflows.getById(imported.workflowId)?.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })

    const plain = workflows.create({ workspaceId: wsId, name: "Plain" })
    const plainBundle = await service.exportWorkflow(wsId, plain.workflowId, false)
    expect(plainBundle.workflow).not.toHaveProperty("browser")
    const importedPlain = await service.importWorkflow(target, plainBundle, false, false)
    expect(workflows.getById(importedPlain.workflowId)?.browser).toBeUndefined()

    await expect(service.importWorkflow(target, {
      ...bundle,
      workflow: { ...bundle.workflow, browser: { locale: "fr_FR" } },
    }, false, false)).rejects.toThrow("browser settings")
  })

  it("imports a bundle and creates environment when createMissingEnvironments=true", async () => {
    const bundle: WorkflowBundle = {
      workflow: {
        name: "Imported",
        nodes: [{ nodeId: "n1", type: "http-request", label: "req", position: { x: 0, y: 0 }, config: { method: "GET", url: "https://a.com", headers: "", queryParams: "", cookies: "", timeout: 30, followRedirects: true, extractors: {} } }],
        edges: [],
        variables: {},
        selectedEnvironmentId: "env-1",
      },
      environments: [{
        environmentId: "env-1",
        name: "Bundled Env",
        description: null,
        variables: { base: "https://api.test.com" },
        swaggerDocUrl: null,
      }],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 1, secretReferenceCount: 0 },
    }

    const result = await service.importWorkflow(wsId, bundle, true, true)
    expect(result.workflowId).toBeTruthy()
    expect(result.name).toBe("Imported")
  })

  it("leaves no bundled environment behind when the workflow cannot be imported", async () => {
    const bundle = (nodes: WorkflowBundle["workflow"]["nodes"]): WorkflowBundle => ({
      workflow: { name: "Imported", nodes, edges: [], variables: {}, selectedEnvironmentId: "env-1" },
      environments: [{ environmentId: "env-1", name: "Bundled Env", description: null, variables: {}, swaggerDocUrl: null }],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 1, secretReferenceCount: 0 },
    })
    const invalidNode = [{ nodeId: "n1", type: "no-such-type", label: "x", position: { x: 0, y: 0 }, config: {} }] as unknown as WorkflowBundle["workflow"]["nodes"]
    await expect(service.importWorkflow(wsId, bundle(invalidNode), true, true)).rejects.toThrow()

    vi.spyOn(workflows, "create").mockImplementation(() => {
      throw new Error("workflow write failed")
    })
    await expect(service.importWorkflow(wsId, bundle([]), true, true)).rejects.toThrow("workflow write failed")

    expect(environments.listByWorkspace(wsId).items).toEqual([])
  })

  it("dryRun validates a bundle without creating anything", async () => {
    const bundle: WorkflowBundle = {
      workflow: {
        name: "Test",
        nodes: [{ nodeId: "n1", type: "http-request", label: "req", position: { x: 0, y: 0 }, config: { method: "GET", url: "https://a.com", headers: "", queryParams: "", cookies: "", timeout: 30, followRedirects: true, extractors: {} } }],
        edges: [],
        variables: { x: "y" },
      },
      environments: [],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 0, secretReferenceCount: 0 },
    }
    const result = await service.dryRunWorkflow(wsId, bundle)
    expect(result.valid).toBe(true)
    expect(result.stats.nodes).toBe(1)
    expect(result.stats.variables).toBe(1)
  })

  it("rejects bundles with forbidden secret fields", async () => {
    const bundle = {
      workflow: {
        name: "Bad",
        nodes: [],
        edges: [],
        variables: { ciphertext: "evil" },
      },
      environments: [],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 0, secretReferenceCount: 0 },
    }
    await expect(
      service.importWorkflow(wsId, bundle as unknown as WorkflowBundle, false, true),
    ).rejects.toThrow()
  })

  it("preserves indirection references through export and re-import", async () => {
    const created = await service.importWorkflow(wsId, {
      workflow: {
        name: "Refs",
        nodes: [{
          nodeId: "n1",
          type: "http-request",
          label: "req",
          position: { x: 0, y: 0 },
          config: {
            method: "GET",
            url: "https://api.test/run?token={{variables.token}}&password=abc1234",
            headers: [{ key: "Authorization", value: "Bearer {{variables.token}}" }],
            body: "{\"password\":\"abc1234\",\"user\":\"{{variables.token}}\",\"max_tokens\":50}",
            extractors: { token: "response.body.token" },
            timeout: 30,
            followRedirects: true,
          },
        }],
        edges: [],
        variables: {
          token: "{{secrets.password}}",
          password: "abc1234",
          nested: { token: "{{env.TOKEN}}" },
        },
        selectedEnvironmentId: "env-1",
      },
      environments: [{
        environmentId: "env-1",
        name: "Env",
        description: null,
        variables: { apiKey: "literal-secret", base: "https://api.test" },
        swaggerDocUrl: null,
      }],
      secretReferences: [],
      metadata: { exportedAt: "", workflowCount: 1, environmentCount: 1, secretReferenceCount: 0 },
    }, true, false)

    const bundle = await service.exportWorkflow(wsId, created.workflowId, true)
    const config = (bundle.workflow.nodes[0] as { config: Record<string, unknown> }).config
    expect(config["url"]).toBe("https://api.test/run?token={{variables.token}}&password=%3CSECRET%3E")
    expect(config["headers"]).toEqual([{ key: "Authorization", value: "Bearer {{variables.token}}" }])
    expect(JSON.parse(config["body"] as string)).toEqual({ password: "<SECRET>", user: "{{variables.token}}", max_tokens: 50 })
    expect(config["extractors"]).toEqual({ token: "response.body.token" })
    expect(bundle.workflow.variables).toEqual({
      token: "{{secrets.password}}",
      password: "<SECRET>",
      nested: { token: "{{env.TOKEN}}" },
    })
    expect(bundle.environments?.[0]?.variables).toEqual({ apiKey: "<SECRET>", base: "https://api.test" })
    expect(JSON.stringify(bundle)).not.toContain("abc1234")
    expect(JSON.stringify(bundle)).not.toContain("literal-secret")

    const reimported = await service.importWorkflow(wsId, bundle, true, true)
    const bundle2 = await service.exportWorkflow(wsId, reimported.workflowId, true)
    expect(bundle2.workflow.variables).toEqual(bundle.workflow.variables)
    const config2 = (bundle2.workflow.nodes[0] as { config: Record<string, unknown> }).config
    expect(config2["url"]).toBe("https://api.test/run?token={{variables.token}}&password=%3CSECRET%3E")
    expect(config2["headers"]).toEqual([{ key: "Authorization", value: "Bearer {{variables.token}}" }])
    expect(config2["extractors"]).toEqual({ token: "response.body.token" })
  })

  it("imports a workflow straight into a project, and never into another workspace's project", async () => {
    const bundle: WorkflowBundle = { workflow: { name: "Member", nodes: [], edges: [], variables: {} } }
    const project = collections.create({ workspaceId: wsId, name: "Project" })
    const result = await service.importWorkflow(wsId, bundle, false, true, project.collectionId)
    expect(workflows.getById(result.workflowId)?.collectionId).toBe(project.collectionId)

    const otherWorkspace = workspaces.create({ name: "other", slug: "other" }).workspaceId
    const foreign = collections.create({ workspaceId: otherWorkspace, name: "Foreign" })
    await expect(service.importWorkflow(wsId, bundle, false, true, foreign.collectionId)).rejects.toThrow("not found")
    expect(workflows.listByWorkspace(wsId, true).items.map((workflow) => workflow.workflowId)).toEqual([result.workflowId])
  })

  it("keeps a Call Workflow target that exists in the workspace and clears one that does not", async () => {
    const local = workflows.create({ workspaceId: wsId, name: "Local login" })
    const call = (nodeId: string, targetWorkflowId: string) => ({
      nodeId, type: "workflow", label: nodeId, position: { x: 0, y: 0 }, config: { targetWorkflowId, targetWorkflowName: "Log in" },
    })
    const result = await service.importWorkflow(wsId, {
      workflow: { name: "Caller", nodes: [call("kept", local.workflowId), call("gone", "wf_elsewhere")], edges: [], variables: {} },
    }, false, true)

    const nodes = workflows.getById(result.workflowId)!.nodes
    expect(nodes.find((node) => node.nodeId === "kept")?.config).toMatchObject({ targetWorkflowId: local.workflowId })
    expect(nodes.find((node) => node.nodeId === "gone")?.config).toMatchObject({ targetWorkflowId: null, targetWorkflowName: null })
    expect(result.warnings).toEqual([expect.stringContaining("Call workflow node 'gone' in workflow 'Caller' targeted workflow 'Log in', which is not in the import or this workspace; its target was cleared")])
  })
})

describe("ImportService — cURL", () => {
  it("parses curl and creates a workflow with start→http→end chain", async () => {
    const wf = await service.importCurlAsWorkflow(wsId, 'curl "https://api.example.com/users"')
    expect(wf.workflowId).toBeTruthy()
    expect(wf.nodes.length).toBe(3)
    expect(wf.nodes[0]!.type).toBe("start")
    expect(wf.nodes[1]!.type).toBe("http-request")
    expect(wf.nodes[2]!.type).toBe("end")
    expect(wf.edges.length).toBe(2)
  })

  it("arranges a new workflow with the default layout and remembers it", async () => {
    const lined = new ImportService(workflows, environments, collections, new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true }), undefined, {
      defaultLayout: () => "line",
    })
    const wf = await lined.importCurlAsWorkflow(wsId, 'curl "https://a.com"; curl "https://b.com"')

    expect(wf.canvasLayout).toBe("line")
    expect(new Set(wf.nodes.map((n) => n.position.y)).size).toBe(1)
  })

  it("finds chapters for an import when the default layout is map", async () => {
    const mapped = new ImportService(workflows, environments, collections, new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true }), undefined, {
      defaultLayout: () => "map",
    })
    const commands = ["users/1", "users/2", "users/3", "orders/1", "orders/2", "orders/3"]
    const wf = await mapped.importCurlAsWorkflow(wsId, commands.map((path) => `curl "https://a.com/${path}"`).join("\n"))

    expect(wf.nodes.filter((n) => n.type === "group").map((n) => n.label)).toEqual(["Users", "Orders"])
  })

  it("adds requests below an existing workflow without moving what is there", async () => {
    const wf = await service.importCurlAsWorkflow(wsId, 'curl "https://a.com"')
    workflows.update(wf.workflowId, { canvasLayout: null })
    const grown = await service.importCurlAsWorkflow(wsId, 'curl "https://b.com"', { workflowId: wf.workflowId })

    expect(grown.nodes.slice(0, 3).map((n) => n.position)).toEqual(wf.nodes.map((n) => n.position))
    expect(grown.nodes[3]!.position).toEqual({ x: 0, y: Math.max(...wf.nodes.map((n) => n.position.y)) + 204 })
  })

  it("puts added requests between what led to End and End, and leaves a failed check alone", async () => {
    const at = { x: 0, y: 0 }
    const wf = workflows.create({
      workspaceId: wsId,
      name: "Checked",
      nodes: [
        { nodeId: "start", type: "start", position: at },
        { nodeId: "get", type: "http-request", position: at, config: { method: "GET", url: "https://a.com" } },
        { nodeId: "check", type: "assertion", position: at, config: { assertions: [] } },
        { nodeId: "end", type: "end", position: at },
        { nodeId: "note", type: "note", position: at, config: { content: "" } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "get" },
        { edgeId: "e2", source: "get", target: "check" },
        { edgeId: "e3", source: "check", target: "end", sourceHandle: "pass" },
        { edgeId: "e4", source: "check", target: "end", sourceHandle: "fail" },
      ],
    })
    const links = (grown: Workflow) => {
      const name = new Map(grown.nodes.map((n) => [n.nodeId, n.type === "http-request" ? String(n.config?.url) : n.nodeId]))
      return grown.edges.map((e) => [name.get(e.source), e.sourceHandle, name.get(e.target)].filter(Boolean).join(" "))
    }

    const grown = await service.importCurlAsWorkflow(wsId, 'curl "https://b.com"\ncurl "https://c.com"', { workflowId: wf.workflowId })
    expect(links(grown)).toEqual([
      "start https://a.com",
      "https://a.com check",
      "check pass https://b.com",
      "check fail end",
      "https://b.com https://c.com",
      "https://c.com end",
    ])

    // Nothing leads to End yet: they follow the last step instead.
    workflows.update(wf.workflowId, { nodes: wf.nodes, edges: wf.edges.slice(0, 2) })
    const joined = await service.importCurlAsWorkflow(wsId, 'curl "https://b.com"', { workflowId: wf.workflowId })
    expect(links(joined).slice(2)).toEqual(["check pass https://b.com", "https://b.com end"])
  })

  it("arranges the whole workflow again when it was arranged before", async () => {
    const wf = await service.importCurlAsWorkflow(wsId, 'curl "https://a.com"')
    expect(wf.canvasLayout).toBe("rows")
    const scattered = wf.nodes.map((n) => ({ ...n, position: { x: n.position.x, y: 900 } }))
    workflows.update(wf.workflowId, { nodes: scattered })

    const grown = await service.importCurlAsWorkflow(wsId, 'curl "https://b.com"', { workflowId: wf.workflowId })

    expect(grown.nodes.every((n) => n.position.y < 900)).toBe(true)
  })

  it("dryRun returns stats without creating", () => {
    const result = service.dryRunCurl('curl "https://a.com"\ncurl "https://b.com"')
    expect(result.stats.totalRequests).toBe(2)
  })

  it("validates workflowId belongs to workspace", async () => {
    await expect(
      service.importCurlAsWorkflow(wsId, 'curl "https://a.com"', { workflowId: "nonexistent" }),
    ).rejects.toThrow()
  })

  it("validates collectionId belongs to workspace", async () => {
    await expect(
      service.importCurlAsWorkflow(wsId, 'curl "https://a.com"', { collectionId: "nonexistent" }),
    ).rejects.toThrow()
  })
})

describe("ImportService — HAR", () => {
  it("parses HAR data with start/end chain", () => {
    const har = {
      log: {
        entries: [
          { request: { method: "GET", url: "https://a.com", headers: [], cookies: [], queryString: [] }, response: { status: 200 }, time: 10 },
        ],
      },
    }
    const result = service.parseHar(har)
    expect(result.nodes.length).toBe(3)
    expect(result.edges.length).toBe(2)
  })

  it("dryRun produces sanitized preview", () => {
    const har = {
      log: {
        entries: [
          { request: { method: "GET", url: "https://a.com", headers: [{ name: "Authorization", value: "Bearer secret" }] }, time: 10 },
        ],
      },
    }
    const result = service.dryRunHar(har, { sanitize: true })
    expect(result.stats.totalEntries).toBe(1)
    expect(result.preview[0]!.headers).toContain("[FILTERED]")
  })
})

describe("ImportService — OpenAPI", () => {
  const spec = JSON.stringify({
    openapi: "3.0.0",
    info: { title: "Test", version: "1.0" },
    paths: { "/items": { get: { operationId: "list" } } },
  })

  it("parses OpenAPI spec text", () => {
    const result = service.parseOpenApi(spec)
    expect(result.nodes.filter((n) => n.type === "http-request").length).toBe(1)
  })

  it("preview returns metadata", () => {
    const result = service.previewOpenApi(spec)
    expect(result.stats.apiTitle).toBe("Test")
    expect(result.stats.totalEndpoints).toBe(1)
  })
})

describe("ImportService — workflow identity across imports", () => {
  const node = { nodeId: "n1", type: "http-request", label: "req", position: { x: 0, y: 0 }, config: { method: "GET", url: "https://a.com", headers: "", queryParams: "", cookies: "", timeout: 30, followRedirects: true, extractors: {} } }
  const bundle = (name: string, workflowId?: string): WorkflowBundle => ({
    workflow: { ...(workflowId === undefined ? {} : { workflowId }), name, nodes: [node], edges: [], variables: {} },
    environments: [],
    secretReferences: [],
    metadata: { exportedAt: "", workflowCount: 1, environmentCount: 0, secretReferenceCount: 0 },
  })

  /** A new database and service: what the CLI builds on every invocation. */
  function freshService(): { service: ImportService; workspaceId: string; close: () => void } {
    const database = initDatabase({ databasePath: ":memory:" })
    const spaces = new WorkspaceRepository(database.kvStore)
    const envs = new EnvironmentRepository(database.kvStore)
    const resolver = new ScopeResolver({
      workspaceExists: (id) => spaces.getById(id) !== undefined,
      environmentExists: (id) => envs.getById(id) !== undefined,
    })
    return {
      service: new ImportService(new WorkflowRepository(database.kvStore), envs, new CollectionRepository(database.kvStore), resolver),
      workspaceId: spaces.create({ name: "fresh", slug: "fresh" }).workspaceId,
      close: () => database.close(),
    }
  }

  it("gives an id-less bundle the same id in every fresh database", async () => {
    const first = freshService()
    const second = freshService()
    const a = await first.service.importWorkflow(first.workspaceId, bundle("Health"), false, false)
    const b = await second.service.importWorkflow(second.workspaceId, bundle("Health"), false, false)
    first.close()
    second.close()
    expect(a.workflowId).toBe(b.workflowId)
    expect(a.workflowId).toMatch(/^[0-9A-Z]{26}$/)
  })

  it("gives bundles with different names different ids", async () => {
    const a = await service.importWorkflow(wsId, bundle("One"), false, false)
    const b = await service.importWorkflow(wsId, bundle("Two"), false, false)
    expect(a.workflowId).not.toBe(b.workflowId)
  })

  it("keeps a declared id when it is free", async () => {
    const result = await service.importWorkflow(wsId, bundle("Declared", "wf_declared"), false, false)
    expect(result.workflowId).toBe("wf_declared")
  })

  it("mints a different id when the declared or derived id is already taken", async () => {
    const declared = await service.importWorkflow(wsId, bundle("Declared", "wf_taken"), false, false)
    const again = await service.importWorkflow(wsId, bundle("Declared", "wf_taken"), false, false)
    expect(declared.workflowId).toBe("wf_taken")
    expect(again.workflowId).not.toBe("wf_taken")
    expect(workflows.getById(again.workflowId)).toBeDefined()

    const derived = await service.importWorkflow(wsId, bundle("Derived"), false, false)
    const derivedAgain = await service.importWorkflow(wsId, bundle("Derived"), false, false)
    expect(derivedAgain.workflowId).not.toBe(derived.workflowId)
  })

  it("does not reuse an id that another workspace holds", async () => {
    const other = workspaces.create({ name: "other", slug: "other" }).workspaceId
    const first = await service.importWorkflow(other, bundle("Shared", "wf_shared"), false, false)
    const second = await service.importWorkflow(wsId, bundle("Shared", "wf_shared"), false, false)
    expect(first.workflowId).toBe("wf_shared")
    expect(second.workflowId).not.toBe("wf_shared")
  })
})
