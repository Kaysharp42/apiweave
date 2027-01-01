import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rmSync, readFileSync } from "node:fs"
import http from "node:http"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { AGENT_CHANNELS, BROWSER_CHANNELS, GIT_CHANNELS, NETWORK_CHANNELS, OAUTH_CHANNELS, STORAGE_CHANNELS } from "../../ipc/channels"
import { RunEventBroker } from "../../runner/run_event_broker"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ScopeResolver, type ScopeExistence } from "../../services/scope_resolver"
import { WorkspaceService } from "../../services/workspace_service"
import { CollectionService } from "../../services/collection_service"
import { WorkflowService } from "../../services/workflow_service"
import { WorkflowAnalysisService } from "../../services/workflow_analysis_service"
import { AssertionAuthoringService } from "../../services/assertion_authoring_service"
import { EnvironmentService } from "../../services/environment_service"
import { ImportService } from "../../services/import_service"
import { NodePresetService } from "../../services/node_preset_service"
import { RunService } from "../../services/run_service"
import { SecretService, type SecretWriteStore, type SecretUpsert } from "../../services/secret_service"
import { ProjectExportService } from "../../services/project_export_service"
import type { SecretMetadata, SecretScopeType } from "../../secrets/scoped_secret_resolver"
import { IpcRouter } from "../../ipc/router"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import { registerAllHandlers, type HandlerDeps } from "../../ipc/handlers"
import { CanvasSettingsService } from "../../services/canvas_settings_service"
import { AppSettingsRepository } from "../../repositories/AppSettingsRepository"
import { MCP_TOOLS, toolName } from "../tools"
import { MCP_PROMPTS, AUTHOR_ASSERTIONS_PROMPT, E2E_PROMPT } from "../prompts"
import { MCP_GUIDES, guideUri } from "../guide"
import { createMcpServer } from "../server"
import { McpHost } from "../host"
import type { CanvasLayout } from "@shared/types/CanvasLayout"

/** In-memory write-only secret store (mirrors handlers.test.ts). */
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
let runRepository: RunRepository
let workflowService: WorkflowService
/** Settings > Canvas > Default layout. */
let defaultLayout: CanvasLayout
/** Every `onAgentWrite` the router fanned out this test — the renderer's only
 *  notice that an agent changed a workspace, project, environment or preset. */
let agentWrites: AgentWriteEvent[] = []

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  const workspaces = new WorkspaceRepository(db.kvStore)
  const workflows = new WorkflowRepository(db.kvStore)
  const runs = new RunRepository(db.kvStore)
  runRepository = runs
  const environments = new EnvironmentRepository(db.kvStore)
  const nodePresets = new NodePresetRepository(db.kvStore)
  const collections = new CollectionRepository(db.kvStore)
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  const scopeResolver = new ScopeResolver(existence)
  const secretStore = new FakeSecretStore()
  defaultLayout = "rows"
  workflowService = new WorkflowService(workflows, scopeResolver, collections, environments, { defaultLayout: () => defaultLayout })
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
    // The parse-only importers are agent tools now, so the harness they need.
    imports: new ImportService(workflows, environments, collections, scopeResolver),
    canvasSettings: new CanvasSettingsService(new AppSettingsRepository(db.kvStore)),
  }
  agentWrites = []
  router = new IpcRouter({ onAgentWrite: (event) => agentWrites.push(event) })
  registerAllHandlers(router, deps)
})

afterEach(() => db.close())

async function dispatchOk<T = unknown>(domain: string, action: string, payload?: unknown): Promise<T> {
  const res = await router.dispatch({ domain, action, payload })
  if (!res.ok) throw new Error(`expected ok, got ${JSON.stringify(res.error)}`)
  return res.data as T
}

/** Connect an in-memory MCP client to a fresh bridge server over the same router. */
async function connectClient(name = "test-client"): Promise<Client> {
  const server = createMcpServer(router, "test")
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport as never)
  const client = new Client({ name, version: "1.0.0" })
  await client.connect(clientTransport as never)
  return client
}

/** Like connectClient, but the server is wired to a broker so run resources
 *  advertise subscriptions and emit update notifications. */
async function connectClientWithBroker(broker: RunEventBroker): Promise<Client> {
  const server = createMcpServer(router, "test", broker)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport as never)
  const client = new Client({ name: "test-client", version: "1.0.0" })
  await client.connect(clientTransport as never)
  return client
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((c) => c.text ?? "").join("")
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

/** Budget for the tests that poll for an async delivery (SSE notification,
 *  session teardown). The poll loops exit as soon as the condition holds, so
 *  this bounds a hang; it must exceed the loop's own ceiling or the default 5s
 *  timeout fires first and reports a timeout instead of the real assertion. */
const POLL_TEST_TIMEOUT_MS = 20_000

describe("MCP whitelist — derived from the IPC registry, drops the right surface", () => {
  it("every whitelisted tool maps to a real IPC handler (no dangling entry)", () => {
    for (const spec of MCP_TOOLS) {
      expect(router.getRegistration(spec.domain, spec.action), `${spec.domain}.${spec.action}`).toBeDefined()
    }
  })

  it("every whitelisted tool carries a non-empty description", () => {
    for (const spec of MCP_TOOLS) {
      expect(spec.description.length, `${spec.domain}.${spec.action}`).toBeGreaterThan(0)
    }
  })

  it("every whitelisted tool declares read/write intent", () => {
    for (const spec of MCP_TOOLS) {
      expect(["read", "write"], `${spec.domain}.${spec.action}`).toContain(spec.intent)
    }
  })

  it("publishes the recent API operations report as a read-only tool beside the overview", () => {
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "runs_operations")).toMatchObject({
      domain: "runs",
      action: "operations",
      intent: "read",
    })
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "runs_overview")).toMatchObject({ intent: "read" })
  })

  it("returns a few marks per workflow from runs_overview unless the agent asks for more, and says what that does not change", async () => {
    const dispatch = vi.spyOn(router, "dispatch")
    const client = await connectClient()
    await client.callTool({ name: "runs_overview", arguments: { workspaceId: "w" } })
    await client.callTool({ name: "runs_overview", arguments: { workspaceId: "w", runsPerWorkflow: 12 } })
    await client.callTool({ name: "runs_operations", arguments: { workspaceId: "w" } })
    await client.close()

    const payloadOf = (action: string): Record<string, unknown>[] =>
      dispatch.mock.calls.filter(([request]) => request.action === action).map(([request]) => request.payload as Record<string, unknown>)
    expect(payloadOf("overview").map((payload) => payload["runsPerWorkflow"])).toEqual([5, 12])
    // Operations samples are the run window itself, so it keeps its own default.
    expect(payloadOf("operations")[0]).not.toHaveProperty("runsPerWorkflow")
    const description = MCP_TOOLS.find((spec) => toolName(spec) === "runs_overview")?.description ?? ""
    expect(description).toMatch(/default 5/)
    expect(description).toMatch(/last 30 runs/)
    expect(description).toMatch(/workflowIds \(at most 50\)/)
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "runs_operations")?.description).toMatch(/current graph/)
  })

  it("publishes project runs: start and cancel as writes, reads as reads, and the agent approval stated", () => {
    const byName = new Map(MCP_TOOLS.map((spec) => [toolName(spec), spec]))
    // Starting one sends real requests, like runs_create; it never deletes anything.
    expect(byName.get("projects_run")).toMatchObject({ domain: "projects", action: "run", intent: "write", openWorld: true })
    expect(byName.get("projects_run")?.destructive).toBeUndefined()
    expect(byName.get("projects_run")?.description).toMatch(/approve/)
    expect(byName.get("projects_getRun")).toMatchObject({ intent: "read" })
    expect(byName.get("projects_listRuns")).toMatchObject({ intent: "read" })
    expect(byName.get("projects_cancelRun")).toMatchObject({ intent: "write", destructive: true })
  })

  it("uses unique public names and maps explicit diagnostic and assertion names", () => {
    const names = MCP_TOOLS.map(toolName)
    expect(new Set(names).size).toBe(names.length)
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "workflow_diagnose")).toMatchObject({
      domain: "workflows",
      action: "diagnose",
      intent: "read",
    })
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "assertion_suggest")).toMatchObject({
      domain: "assertions",
      action: "suggest",
      intent: "read",
    })
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "assertion_validate")).toMatchObject({ intent: "read" })
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "assertion_apply")).toMatchObject({ intent: "write" })
  })

  it("excludes keystore mutations, Electron shell/dialog ops and phase-6 superseded selectors", () => {
    const names = new Set(MCP_TOOLS.map((t) => `${t.domain}.${t.action}`))
    for (const excluded of [
      "secrets.set",
      "secrets.delete",
      // Duplicate/move carry sealed BYTES between scopes. Exposing them would
      // let an agent re-home a credential it is not allowed to read, which is
      // the whole posture the metadata-only surface exists to hold.
      "secrets.duplicate",
      "secrets.moveToScope",
      // Home adds a response-time check to one API call's requests; an agent
      // authors assertions with assertion_apply on an existing assertion node.
      "assertions.addResponseTimeCheck",
      "runs.report",
      "projects.runReport",
      // The run resource reads this narrow snapshot through the router with
      // redaction on; agents read runs through runs_get instead.
      "runs.getSnapshot",
      // A background run per row; an agent passes one row per runs_create.
      "runs.createIterations",
      // A load run fans the workflow out as up to thousands of parallel real
      // requests: the user's call (Run options → Load run…, or the CLI's
      // --concurrency), never an agent's. createLoad also never threads
      // `context.agent`, so whitelisting it as-is would bypass the
      // secret-approval gate runs_create waits behind.
      "runs.createLoad",
      "runs.loadResult",
      "runs.loadReport",
      // Accepting a changed snapshot baseline takes a caller-supplied value an
      // agent only ever saw redacted/truncated: the user's call alone (Accept
      // snapshot in the run inspector, or the CLI's --update-snapshots).
      "runs.acceptSnapshot",
      // Deleting run history is irreversible and the user's call alone.
      "runs.delete",
      "runs.clearHistory",
      // Expanded Home workflow detail is the renderer's on-demand read; the
      // overview stays the agent-facing summary.
      "runs.workflowDetail",
      // Phase 6: runs.history is the one run query (workspace/workflow/status
      // filtering, newest first, limit 1 for latest). The IPC handlers stay for
      // the renderer and debug-context; they are just not agent tools.
      "runs.listByWorkflow",
      "runs.listByWorkspace",
      "runs.getLatest",
      "runs.getLatestFailed",
      // Phase 6: projects.listWorkflows returned an unbounded full-workflow
      // array (workflows.search with collectionId pages summaries instead), and
      // projects.addWorkflow duplicates
      // workflows.attachToCollection. IPC handlers stay for the renderer.
      "projects.listWorkflows",
      "projects.addWorkflow",
      // Version history: an agent sees which revisions exist, but reading one
      // is the whole unredacted graph and restoring one replaces the workflow.
      // Both are the user's, from the Version history dialog.
      "workflows.getRevision",
      "workflows.restoreRevision",
      // Whole-graph replace: workflows_patch (including name/description/tags)
      // plus workflows_create cover it. The handler stays as the renderer's save.
      "workflows.update",
      // server_info already lists the guides; guides_get reads one.
      "guides.list",
      // About describes the machine and opens its data folder. A local agent
      // has no business reading the user's paths or popping a file manager.
      "app.info",
      "app.revealDataFolder",
    ]) {
      expect(names.has(excluded), excluded).toBe(false)
    }
  })

  /**
   * An environment move clears references in the workspace it leaves, so it is
   * annotated destructive; a duplicate only adds a row and is not. Both are
   * writes, and neither is idempotent — calling duplicate twice makes two copies.
   */
  it("annotates the environment duplicate/move pair for what each actually does", () => {
    const duplicate = MCP_TOOLS.find((spec) => toolName(spec) === "environments_duplicate")
    expect(duplicate).toMatchObject({ intent: "write" })
    expect(duplicate?.destructive ?? false).toBe(false)
    expect(MCP_TOOLS.find((spec) => toolName(spec) === "environments_moveToWorkspace")).toMatchObject({
      intent: "write",
      destructive: true,
    })
  })

  /** Choosing the workspace default is a reversible, repeatable write: idempotent, not destructive. */
  it("publishes environments_setDefault as an idempotent, non-destructive write", () => {
    const setDefault = MCP_TOOLS.find((spec) => toolName(spec) === "environments_setDefault")
    expect(setDefault).toMatchObject({ intent: "write", idempotent: true })
    expect(setDefault?.destructive ?? false).toBe(false)
  })

  /**
   * A workflow duplicate is a server-side copy, which is what makes it worth a
   * tool: an agent's own read-then-create would carry `<SECRET>` placeholders
   * (every MCP read redacts) and cannot read a graph over 64 KiB. It only adds a
   * row, so it is not destructive; calling it twice makes two copies, so it is
   * not idempotent either.
   */
  it("publishes workflows_duplicate as a non-destructive, non-idempotent write", () => {
    const duplicate = MCP_TOOLS.find((spec) => toolName(spec) === "workflows_duplicate")
    expect(duplicate).toMatchObject({ domain: "workflows", action: "duplicate", intent: "write" })
    expect(duplicate?.destructive ?? false).toBe(false)
    expect(duplicate?.idempotent ?? false).toBe(false)
    expect(duplicate?.resultProjection).toBe("workflowWrite")
  })

  /**
   * The agents surface spawns processes with a caller-influenced working
   * directory. The MCP bridge is a second transport over the same router, so
   * anything reachable there is reachable by a local agent over loopback HTTP —
   * which would turn "an agent can drive APIWeave" into "an agent can execute
   * arbitrary code". It is kept off the router entirely (a privileged preload
   * world instead), and this asserts it stays that way.
   */
  it("exposes no agents tools — agent launching is not on the router at all", () => {
    for (const spec of MCP_TOOLS) {
      expect(spec.domain).not.toBe("agents")
    }
    const names = new Set(MCP_TOOLS.map((t) => `${t.domain}.${t.action}`))
    for (const excluded of ["agents.launchExternal", "agents.chooseLocalPath", "agents.saveCustomAgent"]) {
      expect(names.has(excluded), excluded).toBe(false)
    }
  })

  /**
   * Settings > Network decides where every request goes (the proxy), which
   * servers are trusted (CAs) and makes main read files from disk. An agent
   * able to change it could route a run's secrets through a proxy it controls,
   * so it lives off the router (NETWORK_CHANNELS, a privileged preload world).
   */
  it("exposes no network settings tools — the proxy and trust store are not on the router", () => {
    for (const spec of MCP_TOOLS) {
      expect(spec.domain).not.toBe("network")
      expect(spec.domain).not.toBe("settings")
    }
  })

  /**
   * Whatever main does for the user alone — run git, write files, set the
   * proxy, launch an agent — is a privileged channel with its own preload
   * world. None of them may be published as a tool, under its own name.
   */
  it("publishes no privileged channel as a tool", () => {
    const privileged = [GIT_CHANNELS, NETWORK_CHANNELS, BROWSER_CHANNELS, OAUTH_CHANNELS, AGENT_CHANNELS, STORAGE_CHANNELS].flatMap((channels) => Object.values(channels))
    const published = new Set(MCP_TOOLS.map((spec) => `${spec.domain}:${spec.action}`))
    for (const channel of privileged) expect(published.has(channel), channel).toBe(false)
    // Purging history or shortening how long it is kept is not on the router at all.
    for (const channel of Object.values(STORAGE_CHANNELS)) {
      expect(router.getRegistration(...(channel.split(":") as [string, string])), channel).toBeUndefined()
    }
  })

  /**
   * Settings > Browser decides which browser drives a run and whether a window
   * appears on the user's screen — and finding out launches processes. An agent
   * may start a run; it may never pop a window at the person using the machine.
   * It lives off the router (BROWSER_CHANNELS, the `__APIWEAVE_BROWSER__` world).
   * The one browser tool, `browser_inspect`, always runs headless.
   */
  it("exposes no browser settings tools — the browser choice is not on the router", () => {
    expect(MCP_TOOLS.filter((spec) => spec.domain === "browser").map(toolName)).toEqual(["browser_inspect"])
    const published = new Set(MCP_TOOLS.map((spec) => `${spec.domain}:${spec.action}`))
    for (const channel of Object.values(BROWSER_CHANNELS)) {
      expect(published.has(channel), channel).toBe(false)
      expect(router.getRegistration(...(channel.split(":") as [string, string])), channel).toBeUndefined()
    }
  })

  /** An agent picks a layout per workflow; the user's default is not its to change. */
  it("exposes no canvas settings tools", () => {
    expect(router.keys()).toEqual(expect.arrayContaining(["canvasSettings.get", "canvasSettings.set"]))
    expect(MCP_TOOLS.filter((spec) => spec.domain === "canvasSettings")).toEqual([])
  })

  /**
   * `browser_inspect` continues an inspection by runId instead of starting a
   * second run: exactly one of workflowId and runId, and a runId names a run
   * whose page is still kept.
   */
  it("browser_inspect takes exactly one of workflowId and runId", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const both = await client.callTool({
      name: "browser_inspect",
      arguments: { workspaceId: workspace.workspaceId, workflowId: "wf", runId: "run-1" },
    })
    expect(both.isError).toBe(true)
    expect(textOf(both as { content: Array<{ type: string; text?: string }> })).toContain("exactly one of workflowId")

    const neither = await client.callTool({ name: "browser_inspect", arguments: { workspaceId: workspace.workspaceId } })
    expect(neither.isError).toBe(true)
    expect(textOf(neither as { content: Array<{ type: string; text?: string }> })).toContain("exactly one of workflowId")

    // A runId that is not a kept inspection says how to start one.
    const unknown = await client.callTool({ name: "browser_inspect", arguments: { workspaceId: workspace.workspaceId, runId: "run-1" } })
    expect(unknown.isError).toBe(true)
    expect(textOf(unknown as { content: Array<{ type: string; text?: string }> })).toContain("browser_inspect with a workflowId")
    await client.close()
  })

  /**
   * Version history runs git and, through `connectRemote`, decides where a
   * workspace is pushed: an agent that could reach it could send the workspace
   * to a repository it controls. It lives off the router (GIT_CHANNELS, the
   * `__APIWEAVE_GIT__` preload world).
   */
  it("exposes no git tools — version history is not on the router", () => {
    for (const spec of MCP_TOOLS) {
      expect(spec.domain).not.toBe("git")
      expect(`${spec.domain}.${spec.action}`.toLowerCase()).not.toMatch(/git|track|sync|remote/)
    }
  })

  it("gives an agent four branch tools, and none that discards, connects or picks an account", () => {
    const branchTools = ["branches.status", "branches.use", "branches.merge", "branches.delete"]
    expect(router.keys().filter((key) => key.startsWith("branches."))).toEqual(branchTools)
    for (const spec of MCP_TOOLS) expect(`${spec.domain}.${spec.action}`).not.toMatch(/discard|connect|account/i)
  })

  it("keeps connecting, disconnecting and cloning from a git remote off the router", () => {
    const published = new Set(MCP_TOOLS.map((spec) => `${spec.domain}:${spec.action}`))
    for (const channel of [GIT_CHANNELS.connectRemote, GIT_CHANNELS.disconnectRemote, GIT_CHANNELS.openFromGit]) {
      expect(published.has(channel), channel).toBe(false)
    }
  })

  /**
   * The user's gh and glab accounts: an agent that could list or pick one
   * could push a workspace anywhere that account can write, and one that
   * could list or create repositories could find one to publish a workspace
   * to, or make one. Not a tool, and not even a handler on the router the MCP
   * bridge serves.
   */
  it("keeps git accounts and repositories off the router and off MCP", () => {
    const routed = router.keys().map((key) => key.toLowerCase())
    for (const channel of Object.values(GIT_CHANNELS)) {
      expect(routed, channel).not.toContain(channel.replace(":", ".").toLowerCase())
    }
    expect(routed.filter((key) => /^git\.|account|repositor/.test(key))).toEqual([])
    for (const spec of MCP_TOOLS) expect(`${spec.domain}.${spec.action}`.toLowerCase()).not.toMatch(/account|token|sign.?in|repositor|owner/)
  })

  /**
   * The import handlers live on this router under the `workflows`/`projects`
   * domains — the old "no `imports` domain" check passed vacuously while every
   * handler sat one domain over. The two parse-only importers ARE agent tools;
   * every other import/bundle handler is a real, registered exclusion,
   * asserted by exact name (existence on the router is asserted too, so the
   * exclusion can never go vacuous again). No webhook handlers exist on the
   * router at all, so there is nothing to exclude under that name.
   */
  it("exposes the two parse-only importers, and excludes the rest of the import surface by name", () => {
    const published = new Set(MCP_TOOLS.map((spec) => `${spec.domain}.${spec.action}`))
    const byName = new Map(MCP_TOOLS.map((spec) => [toolName(spec), spec]))
    for (const exposed of ["workflows.importOpenapi", "workflows.importWsdl"]) {
      expect(published.has(exposed), exposed).toBe(true)
      expect(router.getRegistration(...(exposed.split(".") as [string, string])), exposed).toBeDefined()
    }
    // Read tools: parse-only, no destructive bit, and they send nothing (openWorld false).
    for (const name of ["workflows_importOpenapi", "workflows_importWsdl"]) {
      expect(byName.get(name), name).toMatchObject({ intent: "read" })
      expect(byName.get(name)?.destructive).toBeUndefined()
      expect(byName.get(name)?.openWorld).toBeUndefined()
    }

    for (const excluded of [
      // Fetches remote URLs (Swagger UI config discovery); an agent reads the spec itself.
      "workflows.importOpenapiUrl",
      // Default mode writes a workflow outside the create/patch contract.
      "workflows.importCurl",
      // A captured-traffic dump; the renderer import dialog is its path.
      "workflows.importHar",
      // The renderer palette write; nodePresets_create is the agent surface.
      "workflows.saveTemplates",
      // The single-workflow bundle trio behind the Import/Export dialogs.
      "workflows.import",
      "workflows.export",
      "workflows.dryRun",
      // A whole project written in one transaction from untyped collection JSON.
      "projects.previewPostman",
      "projects.importPostman",
      // The renderer sidebar's graph-free rows; agents use workflows_search.
      "workflows.listItems",
    ]) {
      expect(published.has(excluded), excluded).toBe(false)
      expect(router.getRegistration(...(excluded.split(".") as [string, string])), excluded).toBeDefined()
    }
    // The old comment's "webhook tools" never existed as handlers either.
    expect(router.keys().filter((key) => key.startsWith("webhooks."))).toEqual([])
  })
})

describe("MCP bridge — second transport, parity by construction", () => {
  it("tools/list is non-empty, includes server_info + workflows_search, excludes secrets_set", async () => {
    const client = await connectClient()
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toContain("workflows_search")
    expect(names).toContain("workflows_searchNodes")
    expect(names).toContain("workspaces_map")
    expect(names).toContain("runs_history")
    expect(names).toContain("workflow_diagnose")
    expect(names).toContain("assertion_suggest")
    expect(names).toContain("assertion_validate")
    expect(names).toContain("assertion_apply")
    expect(names).toContain("server_info")
    expect(names).not.toContain("secrets_set")
    expect(names).not.toContain("workflows_list")
    expect(names).not.toContain("runs_report")
    const workflowSearch = tools.find((tool) => tool.name === "workflows_search")
    const workspaceDelete = tools.find((tool) => tool.name === "workspaces_delete")
    const runCreate = tools.find((tool) => tool.name === "runs_create")
    const workflowDiagnose = tools.find((tool) => tool.name === "workflow_diagnose")
    expect(workflowSearch?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    })
    expect(workspaceDelete?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    expect(runCreate?.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true })
    expect(workflowDiagnose?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    })
    expect(workflowSearch?.outputSchema).toMatchObject({ type: "object" })
    await client.close()
  })

  it("a tool call returns the SAME body as the IPC dispatch it wraps", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "demo",
    })

    const client = await connectClient()
    const toolResult = await client.callTool({
      name: "workflows_search",
      arguments: { workspaceId: workspace.workspaceId },
    })
    const viaTool = JSON.parse(textOf(toolResult as { content: Array<{ type: string; text?: string }> }))
    const viaIpc = await dispatchOk("workflows", "search", { workspaceId: workspace.workspaceId })

    // The tool is the IPC result minus the workspaceId the caller supplied.
    const expected = {
      ...viaIpc,
      items: (viaIpc as { items: Array<Record<string, unknown>> }).items.map(({ workspaceId: _workspaceId, ...row }) => row),
    }
    expect(viaTool).toEqual(expected)
    expect((toolResult as { structuredContent?: unknown }).structuredContent).toEqual({ result: expected })
    expect(viaTool.items.map((w: { workflowId: string }) => w.workflowId)).toContain(created.workflowId)
    // Summaries carry counts, never graphs.
    expect(viaTool.items[0]).not.toHaveProperty("nodes")
    expect(viaTool.items[0]).not.toHaveProperty("edges")
    expect(viaTool.items[0]).not.toHaveProperty("variables")
    await client.close()
  })

  it("projects run tools to an aggregate summary and drops bodies, headers, URLs, values and per-node results", async () => {
    const secret = "opaque-value-that-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "run projection",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      variables: { harmlessName: secret },
      nodeStatuses: {
        request: { status: "failed", statusCode: 401, variables: { token: secret }, error: secret, message: secret },
      },
      error: secret,
      failureMessage: secret,
      results: [
        {
          nodeId: "request",
          status: "failed",
          duration: 12,
          request: { method: "GET", url: `https://user:${secret}@example.test/?token=${secret}` },
          response: {
            statusCode: 401,
            headers: { authorization: `Bearer ${secret}` },
            cookies: { session: secret },
            body: { innocuousKey: secret },
          },
          error: secret,
          expectedStatus: 200,
          unresolvedPlaceholders: ["env.EMAIL"],
          assertions: [{ outcome: "fail", message: `actual: ${secret}` }],
        },
      ],
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "runs_get",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId },
    })
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as Record<string, unknown>

    expect(text).not.toContain(secret)
    expect(text).not.toContain("headers")
    expect(text).not.toContain("cookies")
    expect(text).not.toContain("url")
    expect(text).not.toContain("variables")
    expect(text).not.toContain("message")
    expect(text).not.toContain("error\"")
    // One per-node representation (failed-node detail), not nodeStatuses + results.
    expect(parsed).not.toHaveProperty("nodeStatuses")
    expect(parsed).not.toHaveProperty("results")
    expect(parsed).toMatchObject({
      runId: run.runId,
      status: "pending",
      terminal: false,
      hasError: true,
      failedNodes: [],
      failedNodeCount: 0,
      nodeCount: 1,
      statusCounts: { failed: 1 },
    })
    expect(parsed["failedNodeDetails"]).toEqual([
      expect.objectContaining({
        nodeId: "request",
        status: "failed",
        durationMs: 12,
        expectedStatus: 200,
        unresolvedPlaceholders: ["env.EMAIL"],
        hasError: true,
        responseStatusCode: 401,
      }),
    ])
    expect((result as { structuredContent?: unknown }).structuredContent).toEqual({ result: parsed })
    await client.close()
  })

  // FB-019: runs_get is metadata-only unless the caller opts in; the opt-in
  // returns the run's stored variables masked and bounded, never sliced.
  it("runs_get exposes stored variables only on the variables opt-in, masked and bounded", async () => {
    const secret = "opaque-value-that-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "final variables",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      status: "completed",
      variables: {
        token: secret,
        petName: "Rex",
        bigField: "x".repeat(12 * 1024),
      },
    })

    const client = await connectClient()
    const withoutOptIn = await client.callTool({
      name: "runs_get",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId },
    })
    const plain = JSON.parse(textOf(withoutOptIn as { content: Array<{ type: string; text?: string }> })) as Record<string, unknown>
    expect(plain).not.toHaveProperty("variables")
    expect(textOf(withoutOptIn as { content: Array<{ type: string; text?: string }> })).not.toContain(secret)

    const withOptIn = await client.callTool({
      name: "runs_get",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId, variables: true },
    })
    const text = textOf(withOptIn as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as {
      variables: {
        values: Record<string, unknown>
        omittedVariableNames: string[]
        budgetBytes: number
        budgetLimitBytes: number
      }
    }
    // A secret-named key never crosses: the transport redaction blanks it, and
    // an ordinary value arrives as stored.
    expect(parsed.variables.values).toMatchObject({ token: "<SECRET>", petName: "Rex" })
    // The 12 KiB entry cannot fit the 8 KiB budget: named, not sliced.
    expect(parsed.variables.values).not.toHaveProperty("bigField")
    expect(parsed.variables.omittedVariableNames).toEqual(["bigField"])
    expect(parsed.variables.budgetLimitBytes).toBe(8192)
    expect(parsed.variables.budgetBytes).toBeLessThanOrEqual(8192)
    expect(text).not.toContain(secret)
    await client.close()
  })

  it("names a failed browser step's page and its own error, with the evidence read to open next", async () => {
    const secret = "opaque-browser-error-that-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "browser summary",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      status: "failed",
      failedNodes: ["fill-email", "raw-error"],
      results: [
        {
          nodeId: "fill-email",
          status: "failed",
          duration: 10_003,
          error: "Browser step: fill on getByLabel('Email') timed out after 10s: it was not found",
          browser: {
            action: "fill",
            url: "https://app.example.test/login",
            title: "Sign in",
            detail: "locator.fill: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByLabel('Email')",
            ariaSnapshot: '- heading "Sign in" [level=1]\n- textbox "Email"',
            screenshotArtifactId: "shot-1",
          },
        },
        {
          // A stored error that is not the runner's own browser-step diagnosis:
          // the summary keeps it behind hasError instead of republishing it.
          nodeId: "raw-error",
          status: "failed",
          duration: 5,
          error: secret,
          browser: { action: "click" },
        },
      ],
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "runs_get",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId },
    })
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as {
      failedNodeDetails: Array<{
        nodeId: string
        status: string
        durationMs: number
        unresolvedPlaceholders: string[]
        hasError: boolean
        browser?: { action: string; url?: string; title?: string; error?: string }
        nextRead?: { tool: string; args: Record<string, unknown> }
      }>
    }

    expect(parsed.failedNodeDetails).toHaveLength(2)
    const step = parsed.failedNodeDetails[0]!
    const raw = parsed.failedNodeDetails[1]!
    expect(step).toEqual({
      nodeId: "fill-email",
      status: "failed",
      durationMs: 10_003,
      unresolvedPlaceholders: [],
      hasError: true,
      browser: {
        action: "fill",
        url: "https://app.example.test/login",
        title: "Sign in",
        error: "Browser step: fill on getByLabel('Email') timed out after 10s: it was not found",
      },
      nextRead: {
        tool: "runs_getNodeResult",
        args: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["fill-email"], sections: ["browser"] },
      },
    })
    expect(raw).toEqual({
      nodeId: "raw-error",
      status: "failed",
      durationMs: 5,
      unresolvedPlaceholders: [],
      hasError: true,
      browser: { action: "click" },
      nextRead: {
        tool: "runs_getNodeResult",
        args: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["raw-error"], sections: ["browser"] },
      },
    })
    // Playwright's own account, the page's ARIA snapshot and the screenshot's id
    // stay in the evidence tool; an unmasked stored error stays out entirely.
    expect(text).not.toContain("ariaSnapshot")
    expect(text).not.toContain("shot-1")
    expect(text).not.toContain("waiting for")
    expect(text).not.toContain(secret)
    await client.close()
  })

  it("runs_getNodeResult returns bounded evidence for one node, with secret-looking values redacted", async () => {
    const responseSecret = "Bearer sensitive-token-that-must-leave-redacted"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "node-result",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      results: [
        {
          nodeId: "mc-create",
          status: "failed",
          duration: 4,
          request: { method: "POST", url: "https://example.test/policies", body: "{\"name\":\"whatever\"}" },
          response: {
            statusCode: 404,
            headers: { "content-type": "application/json", authorization: responseSecret },
            body: { error: "LEGAL_CATEGORY_NOT_FOUND", ref: "ROLE_NOT_FOUND" },
          },
          error: "Request configuration invalid",
        },
      ],
    })

    const client = await connectClient()
    const toolResult = await client.callTool({
      name: "runs_getNodeResult",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["mc-create"] },
    })
    const text = textOf(toolResult as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as {
      runId: string
      items: Array<{
        nodeId: string
        status: string
        error: string
        omittedSections: string[]
        budgetOmitted: boolean
        request: { method: string; url: string }
        response: { statusCode: number; preview: string; storedTruncated: boolean }
      }>
      missingNodeIds: string[]
    }

    // The failure detail the target service returned is what makes this tool
    // worth having, instead of the bare 404 the summary returns — but it
    // travels as a bounded preview, never a whole body:
    const item = parsed.items[0]!
    expect(parsed.items).toHaveLength(1)
    expect(parsed.missingNodeIds).toEqual([])
    expect(item.nodeId).toBe("mc-create")
    expect(item.status).toBe("failed")
    expect(item.error).toBe("Request configuration invalid")
    expect(item.omittedSections).toEqual([])
    expect(item.budgetOmitted).toBe(false)
    expect(item.request.method).toBe("POST")
    expect(JSON.parse(item.response.preview)).toEqual({ error: "LEGAL_CATEGORY_NOT_FOUND", ref: "ROLE_NOT_FOUND" })
    expect(item.response.statusCode).toBe(404)
    expect(item.response.storedTruncated).toBe(false)
    // The same secret-redaction pass every MCP read applies still runs (the
    // transport redacts Authorization headers and secret-looking strings):
    expect(text).not.toContain(responseSecret)
    await client.close()
  })

  it("runs_getNodeResult names the cookies a request sent (even secret-named ones), never a value, and runs_get leaves them out", async () => {
    const cookieValue = "opaque-cookie-value-that-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "sent-cookies",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      results: [
        {
          nodeId: "me",
          status: "failed",
          duration: 4,
          sentCookies: [
            { name: "session", source: "jar" },
            { name: "theme", source: "node" },
          ],
          request: { method: "GET", url: "https://example.test/me" },
          response: { statusCode: 401, headers: { "set-cookie": `session=${cookieValue}; Path=/` }, body: {} },
          error: "Request failed",
        },
      ],
    })

    const client = await connectClient()
    const evidenceText = textOf(
      (await client.callTool({
        name: "runs_getNodeResult",
        arguments: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["me"] },
      })) as { content: Array<{ type: string; text?: string }> },
    )
    const parsed = JSON.parse(evidenceText) as { items: Array<{ request: { sentCookies: unknown } }> }
    expect(parsed.items[0]!.request.sentCookies).toEqual([
      { name: "session", source: "jar" },
      { name: "theme", source: "node" },
    ])
    expect(evidenceText).not.toContain(cookieValue)

    // A caller that did not ask for the request section does not get them.
    const responseOnly = textOf(
      (await client.callTool({
        name: "runs_getNodeResult",
        arguments: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["me"], sections: ["response"] },
      })) as { content: Array<{ type: string; text?: string }> },
    )
    expect(responseOnly).not.toContain("sentCookies")

    // The run summary stays free of cookie names, as it is of headers and URLs.
    const summary = textOf(
      (await client.callTool({
        name: "runs_get",
        arguments: { workspaceId: workspace.workspaceId, runId: run.runId },
      })) as { content: Array<{ type: string; text?: string }> },
    )
    expect(summary).not.toContain("sentCookies")
    expect(summary).not.toContain("session")
    await client.close()
  })

  it("runs_getNodeResult reports unknown node ids as missing instead of not_found", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "missing-node",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })

    const client = await connectClient()
    const result = await client.callTool({
      name: "runs_getNodeResult",
      arguments: { workspaceId: workspace.workspaceId, runId: run.runId, nodeIds: ["nope"] },
    })
    expect((result as { isError?: boolean }).isError).toBeFalsy()
    const parsed = JSON.parse(textOf(result as { content: Array<{ type: string; text?: string }> })) as {
      items: unknown[]
      missingNodeIds: string[]
    }
    expect(parsed.items).toEqual([])
    expect(parsed.missingNodeIds).toEqual(["nope"])
    await client.close()
  })

  it("runs_getNodeResult still hides a run in another workspace (existence parity)", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "foreign-run",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })

    const client = await connectClient()
    const result = await client.callTool({
      name: "runs_getNodeResult",
      arguments: { workspaceId: "ws-not-mine", runId: run.runId, nodeIds: ["nope"] },
    })
    expect((result as { isError?: boolean }).isError).toBe(true)
    expect(textOf(result as { content: Array<{ type: string; text?: string }> })).toContain("not_found")
    await client.close()
  })

  it("runs_get exposes the workflow revision the run executed", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "run revision name",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, workflowRev: workflow.rev })

    const client = await connectClient()
    const result = await client.callTool({ name: "runs_get", arguments: { workspaceId: workspace.workspaceId, runId: run.runId } })
    const parsed = JSON.parse(textOf(result as { content: Array<{ type: string; text?: string }> })) as Record<string, unknown>

    expect(parsed["workflowRev"]).toBe(workflow.rev)
    expect(parsed).not.toHaveProperty("runRev")
    expect(parsed).not.toHaveProperty("rev")
    await client.close()
  })

  it("maps an unknown workspace to an isError result carrying not_found (existence-hiding)", async () => {
    const client = await connectClient()
    const result = await client.callTool({
      name: "workflows_get",
      arguments: { workspaceId: "ws-nope", workflowId: "w1" },
    })
    expect((result as { isError?: boolean }).isError).toBe(true)
    expect(textOf(result as { content: Array<{ type: string; text?: string }> })).toContain("not_found")
    await client.close()
  })

  it("diagnoses static and run evidence with IPC parity and no value leakage", async () => {
    const secret = "diagnosis-secret-value"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "diagnose",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        {
          nodeId: "login",
          type: "http-request",
          position: { x: 100, y: 0 },
          config: { method: "POST", url: "https://example.test/login", extractors: { token: "response.body.token" } },
        },
        { nodeId: "end", type: "end", position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "login" },
        { edgeId: "e2", source: "login", target: "end" },
      ],
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      status: "failed",
      variables: { token: secret },
      error: secret,
      failureMessage: secret,
      results: [{
        nodeId: "login",
        status: "failed",
        duration: 12,
        request: { url: `https://example.test/?token=${secret}` },
        response: { statusCode: 401, headers: { authorization: secret }, body: { token: secret } },
        error: secret,
        extractorOutcomes: [{
          producerNodeId: "login",
          variableName: "token",
          path: "response.body.token",
          matched: false,
          observedType: null,
        }],
      }],
    })

    const ipc = await dispatchOk("workflows", "diagnose", {
      workspaceId: workspace.workspaceId,
      workflowId: workflow.workflowId,
      runId: run.runId,
    })
    const client = await connectClient()
    const result = await client.callTool({
      name: "workflow_diagnose",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, runId: run.runId },
    })
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    const viaMcp = JSON.parse(text) as { diagnostics: Array<{ code: string }> }

    expect(viaMcp).toEqual(ipc)
    expect(viaMcp.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
      "extractor_path_missing",
      "http_request_failed",
    ]))
    expect(text).not.toContain(secret)
    expect(text).not.toContain('"headers":')
    expect(text).not.toContain('"body":')
    expect(text).not.toContain('"url":')
    expect(text).not.toContain("failureMessage")
    expect((result as { structuredContent?: unknown }).structuredContent).toEqual({ result: viaMcp })
    await client.close()
  })

  it("projects browser_fill_file_path through workflow_diagnose without the file path", async () => {
    const filePath = "C:\\fakepath\\private-passport.pdf"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "upload",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "open", type: "browser", position: { x: 100, y: 0 }, config: { action: "navigate", url: "https://app.example.test/upload" } },
        {
          nodeId: "upload",
          type: "browser",
          position: { x: 200, y: 0 },
          config: { action: "fill", locator: { kind: "label", value: "Passport" }, value: filePath },
        },
        {
          nodeId: "check",
          type: "browser",
          position: { x: 300, y: 0 },
          config: { action: "expect-visible", locator: { kind: "role", role: "status", name: "Saved" } },
        },
        { nodeId: "end", type: "end", position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "open" },
        { edgeId: "e2", source: "open", target: "upload" },
        { edgeId: "e3", source: "upload", target: "check" },
        { edgeId: "e4", source: "check", target: "end" },
      ],
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "workflow_diagnose",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId },
    })
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as { diagnostics: Array<{ code: string; evidence?: Record<string, unknown>; remediation?: unknown }> }
    expect(parsed.diagnostics.find((item) => item.code === "browser_fill_file_path")).toMatchObject({
      code: "browser_fill_file_path",
      evidence: { action: "fill" },
      remediation: { kind: "remove_step", nodeId: "upload" },
    })
    expect(text).not.toContain("fakepath")
    expect(text).not.toContain("private-passport")
    await client.close()
  })

  it("projects browser_needs_review through workflow_diagnose", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "needs review",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "open", type: "browser", position: { x: 100, y: 0 }, config: { action: "navigate", url: "https://app.example.test/editor" } },
        {
          nodeId: "gap",
          type: "browser",
          position: { x: 200, y: 0 },
          config: {
            action: "needs-review",
            reason: "click-unmeasured",
            locator: { kind: "role", role: "button", name: "Canvas" },
          },
        },
        {
          nodeId: "check",
          type: "browser",
          position: { x: 300, y: 0 },
          config: { action: "expect-visible", locator: { kind: "role", role: "status", name: "Saved" } },
        },
        { nodeId: "end", type: "end", position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "open" },
        { edgeId: "e2", source: "open", target: "gap" },
        { edgeId: "e3", source: "gap", target: "check" },
        { edgeId: "e4", source: "check", target: "end" },
      ],
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "workflow_diagnose",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId },
    })
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    const parsed = JSON.parse(text) as { diagnostics: Array<{ code: string; severity?: string; nodeIds?: string[]; message?: string }> }
    const diagnostic = parsed.diagnostics.find((item) => item.code === "browser_needs_review")
    expect(diagnostic).toMatchObject({
      code: "browser_needs_review",
      severity: "error",
      nodeIds: ["gap"],
    })
    expect(diagnostic?.message).toContain("Needs review")
    await client.close()
  })

  it("hides a same-workspace run that belongs to another workflow", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const first = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "first",
    })
    const second = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "second",
    })
    const foreignRun = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: second.workflowId })
    const client = await connectClient()
    const result = await client.callTool({
      name: "workflow_diagnose",
      arguments: { workspaceId: workspace.workspaceId, workflowId: first.workflowId, runId: foreignRun.runId },
    })

    expect((result as { isError?: boolean }).isError).toBe(true)
    expect(textOf(result as { content: Array<{ type: string; text?: string }> })).toContain("not_found")
    await client.close()
  })

  it("suggests, validates, and revision-applies assertions through the shared IPC/MCP path", async () => {
    const secret = "Bearer mcp-observed-secret"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "author assertions",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
        { nodeId: "assert", type: "assertion", position: { x: 200, y: 0 }, config: { assertions: [] } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "assert" },
      ],
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      results: [{
        nodeId: "request",
        status: "passed",
        duration: 37,
        response: {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: { ready: true, token: secret },
        },
      }],
    })

    const suggestArgs = {
      workspaceId: workspace.workspaceId,
      workflowId: workflow.workflowId,
      runId: run.runId,
      sourceNodeId: "request",
    }
    const viaIpc = await dispatchOk("assertions", "suggest", suggestArgs)
    const client = await connectClient()
    const suggested = await client.callTool({ name: "assertion_suggest", arguments: suggestArgs })
    const viaMcp = JSON.parse(textOf(suggested as { content: Array<{ type: string; text?: string }> }))
    expect(viaMcp).toEqual(viaIpc)
    expect(JSON.stringify(viaMcp)).not.toContain(secret)

    const validateArgs = {
      ...suggestArgs,
      rules: [{ source: "prev", path: "body.ready", operator: "exists" }],
    }
    const validatedIpc = await dispatchOk("assertions", "validate", validateArgs)
    const validated = await client.callTool({ name: "assertion_validate", arguments: validateArgs })
    expect(JSON.parse(textOf(validated as { content: Array<{ type: string; text?: string }> }))).toEqual(validatedIpc)

    const applyArgs = {
      workspaceId: workspace.workspaceId,
      workflowId: workflow.workflowId,
      expectedRevision: workflow.rev,
      assertionNodeId: "assert",
      mode: "append",
      rules: [{ source: "prev", path: "response.body.ready", operator: "exists" }],
    }
    const applied = await client.callTool({ name: "assertion_apply", arguments: applyArgs })
    const appliedBody = JSON.parse(textOf(applied as { content: Array<{ type: string; text?: string }> })) as {
      result: { rev: number; touchedNodeIds: string[] }
      diagnosis: { status: string }
    }
    const persisted = await dispatchOk<{ rev: number; nodes: Array<{ nodeId: string; config?: { assertions?: unknown[] } }> }>(
      "workflows",
      "get",
      { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId },
    )
    expect(appliedBody.result.rev).toBe(persisted.rev)
    expect(appliedBody.result.touchedNodeIds).toEqual(["assert"])
    expect(appliedBody.diagnosis.status).toBe("complete")
    expect(persisted.nodes.find((node) => node.nodeId === "assert")?.config?.assertions).toEqual([
      { source: "prev", path: "response.body.ready", operator: "exists" },
    ])

    const stale = await client.callTool({ name: "assertion_apply", arguments: applyArgs })
    expect((stale as { isError?: boolean }).isError).toBe(true)
    expect(textOf(stale as { content: Array<{ type: string; text?: string }> })).toContain("conflict")
    await client.close()
  })
})

describe("MCP guides — the conventions are discoverable without reverse-engineering", () => {
  it("lists every guide as a concrete resource, not a template only", async () => {
    const client = await connectClient()
    const { resources } = await client.listResources()
    const uris = resources.map((resource) => resource.uri)

    // The complaint this fixes: resources/list answered [] because the only
    // resource was a template, so an agent saw an undocumented server.
    expect(resources.length).toBeGreaterThan(0)
    for (const guide of MCP_GUIDES) expect(uris).toContain(guideUri(guide.slug))
    await client.close()
  })

  it("serves each guide as readable markdown", async () => {
    const client = await connectClient()
    for (const guide of MCP_GUIDES) {
      const read = await client.readResource({ uri: guideUri(guide.slug) })
      const contents = read.contents[0] as { mimeType?: string; text?: string }
      expect(contents.mimeType).toBe("text/markdown")
      expect(contents.text).toBe(guide.text)
    }
    await client.close()
  })

  it("documents the two conventions that are invisible in the JSON schemas", async () => {
    const client = await connectClient()
    const authoring = (await client.readResource({ uri: guideUri("workflow-authoring") }))
      .contents[0] as { text: string }
    const assertions = (await client.readResource({ uri: guideUri("assertions") }))
      .contents[0] as { text: string }

    expect(authoring.text).toContain("sourceHandle")
    expect(authoring.text).toContain('"pass"')
    expect(authoring.text).toContain('"fail"')
    expect(assertions.text).toContain("response.body.id")
    await client.close()
  })

  /**
   * Post-1.0 features an agent cannot discover anywhere else: SOAP bodies and
   * the Call Workflow for-each are not in tools/list, and the full path
   * grammar — dot, `$` JSONPath, `xpath:` — is summarized away in the schemas.
   */
  it("teaches SOAP, the Call Workflow for-each, and the full path grammar", async () => {
    const client = await connectClient()
    const authoring = (await client.readResource({ uri: guideUri("workflow-authoring") }))
      .contents[0] as { text: string }
    const assertions = (await client.readResource({ uri: guideUri("assertions") }))
      .contents[0] as { text: string }

    // SOAP rides the http-request section: bodyType, the fault fields, XPath.
    expect(authoring.text).toContain('"bodyType": "soap"')
    expect(authoring.text).toContain("response.fault.code")
    expect(authoring.text).toContain("xpath:")
    // The for-each paragraph: item grammar, bounds and the output mapping.
    expect(authoring.text).toContain("forEach")
    expect(authoring.text).toContain("1000 items")
    expect(authoring.text).toContain("$.fetch.response.body.items")
    // Extractors and assertions state all three path grammars.
    expect(authoring.text).toContain("$.response.body.items[?@.id==3].name")
    expect(assertions.text).toContain("$.response.body.items[?@.id==3].name")
    expect(assertions.text).toContain("xpath://*[local-name()=")
    await client.close()
  })

  it("teaches the browser authoring loop, its locator order and the repair recipe", async () => {
    const client = await connectClient()
    const authoring = (await client.readResource({ uri: guideUri("workflow-authoring") }))
      .contents[0] as { text: string }

    // The page is inspected, not guessed from source, and `selector` is never written by hand.
    expect(authoring.text).toContain("browser_inspect")
    expect(authoring.text).toContain("beforeNodeId")
    expect(authoring.text).toContain('kind: "selector"')
    expect(authoring.text).toContain('{"kind": "role", "role": "button", "name": "Sign in"}')
    // Repair: evidence, then one patched node, then a rerun that restarts the chain.
    expect(authoring.text).toContain("sections: [\"browser\"]")
    expect(authoring.text).toContain("resume: { nodeId }")
    // The replace recipe — a merged patch cannot drop keys, so a locator-kind
    // or action change is removeNodeIds + a complete upsert of the same id.
    expect(authoring.text).toContain("Re-pick element")
    expect(authoring.text).toContain("Turn into extract")
    expect(authoring.text).toContain("removeNodeIds")
    // What a scoped snapshot left out is named, a still-changing page says so
    // in its own evidence, and inspection replays side effects.
    expect(authoring.text).toContain("scopeNote")
    expect(authoring.text).toContain("The page was still changing")
    expect(authoring.text).toContain("replays side effects")
    await client.close()
  })

  it("tells agents that a needs-review step blocks a run until it is repaired", async () => {
    const client = await connectClient()
    const authoring = (await client.readResource({ uri: guideUri("workflow-authoring") }))
      .contents[0] as { text: string }
    const diagnostics = (await client.readResource({ uri: guideUri("diagnostics") }))
      .contents[0] as { text: string }

    const text = `${authoring.text}\n${diagnostics.text}`
    expect(text).toContain("needs-review")
    expect(text).toContain("browser_needs_review")
    expect(text).toContain("delivery-unproven")
    expect(text).toContain("input-before-recorder")
    await client.close()
  })

  /**
   * `instructions` rides in the `initialize` result, so it is the only
   * documentation a client is handed without asking. Most of the agent roster
   * has no CLI flag for standing instructions, which makes this the whole of
   * what those agents are told about APIWeave before their first call — and the
   * only place that says a workflow is not a file in the working directory.
   */
  it("introduces itself in the initialize result", async () => {
    const client = await connectClient()

    const instructions = client.getInstructions() ?? ""
    expect(instructions).toContain("APIWeave")
    expect(instructions).toContain("not in files")
    expect(instructions).toContain("APIWEAVE_WORKFLOW_ID")
    expect(instructions).toContain(guideUri("start-here"))
    await client.close()
  })

  it("points at the guides from server_info, for clients that never read resources", async () => {
    const client = await connectClient()
    const info = JSON.parse(
      textOf((await client.callTool({ name: "server_info", arguments: {} })) as {
        content: Array<{ type: string; text?: string }>
      }),
    ) as { guides: Array<{ uri: string; title: string }> }
    expect(info.guides.map((guide) => guide.uri)).toEqual(MCP_GUIDES.map((guide) => guideUri(guide.slug)))
    await client.close()
  })

  it("carries the edge-handle and assertion-path rules in the tool input schemas", async () => {
    const client = await connectClient()
    const tools = (await client.listTools()).tools
    const createSchema = JSON.stringify(tools.find((tool) => tool.name === "workflows_create")?.inputSchema)

    // Field descriptions are the only prose that reaches a client rendering the
    // schema, so the two costly conventions have to survive into it: the edge
    // handles on the write tool itself, the path grammar in the node config
    // schema the write tool points at.
    expect(createSchema).toContain("pass")
    expect(createSchema).toContain("fail")
    expect(createSchema).toContain("workflows_nodeSchema")
    const assertion = await client.callTool({ name: "workflows_nodeSchema", arguments: { type: "assertion" } })
    expect(textOf(assertion as { content: Array<{ type: string; text?: string }> })).toContain("response.body")
    await client.close()
  })

  /**
   * FB-004. Reusing an edgeId replaces the stored edge, endpoints included —
   * that is what the service does, but an agent that read "matched by edgeId"
   * as "re-point this connection" could not have known. Both surfaces it reads
   * say so: the field description in the tool schema and the authoring guide.
   */
  it("says that a new connection needs a new edgeId, and a reused one replaces that edge", async () => {
    const client = await connectClient()
    const tools = (await client.listTools()).tools
    const patchSchema = JSON.stringify(tools.find((tool) => tool.name === "workflows_patch")?.inputSchema)
    expect(patchSchema).toContain("a new connection needs a new edgeId")
    expect(patchSchema).toContain("reusing one replaces that edge, including its source and target")

    const authoring = MCP_GUIDES.find((guide) => guide.slug === "workflow-authoring")?.text ?? ""
    expect(authoring).toContain("reusing one replaces that edge, including its source and target")
    // FB-005: the shape a chain has, and how to re-check it after removals.
    expect(authoring).toContain("has one edge fewer than")
    expect(authoring).toContain("read the outline back")
    await client.close()
  })
})

describe("MCP graph writes — mistakes surface statically, before any live request", () => {
  const brokenGraph = {
    name: "unhandled assertion",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
      {
        nodeId: "assert",
        type: "assertion",
        position: { x: 200, y: 0 },
        // `id` is the bare-field-name mistake: the value lives at response.body.id.
        config: { assertions: [{ source: "prev", path: "id", operator: "exists" }] },
      },
      { nodeId: "end", type: "end", position: { x: 300, y: 0 } },
    ],
    edges: [
      { edgeId: "e1", source: "start", target: "request" },
      { edgeId: "e2", source: "request", target: "assert" },
      // No sourceHandle: the branch would stop silently mid-run.
      { edgeId: "e3", source: "assert", target: "end" },
    ],
  }

  it("returns a diagnosis with the write, so a bad graph never needs a run to be found", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()

    const created = await client.callTool({
      name: "workflows_create",
      arguments: { workspaceId: workspace.workspaceId, ...brokenGraph },
    })
    const body = JSON.parse(textOf(created as { content: Array<{ type: string; text?: string }> })) as {
      result: { workflowId: string }
      diagnosis: { status: "complete"; summary: { errors: number }; items: Array<{ code: string }> }
    }

    const codes = body.diagnosis.items.map((diagnostic) => diagnostic.code)
    expect(codes).toContain("assertion_branch_handle_invalid")
    expect(codes).toContain("assertion_source_path_invalid")
    expect(body.diagnosis.summary.errors).toBeGreaterThan(0)
    // The write still succeeded — the diagnosis reports, it does not reject.
    expect(body.result.workflowId).toBeTruthy()
    await client.close()
  })

  it("reports a clean graph with no errors", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const created = await client.callTool({
      name: "workflows_create",
      arguments: {
        workspaceId: workspace.workspaceId,
        name: "clean",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
          {
            nodeId: "assert",
            type: "assertion",
            position: { x: 200, y: 0 },
            config: { assertions: [{ source: "prev", path: "response.body.id", operator: "exists" }] },
          },
          { nodeId: "cleanup", type: "http-request", position: { x: 300, y: 100 }, config: {} },
          // Branches may converge on one end, but multiple end nodes are also valid.
          { nodeId: "done", type: "end", position: { x: 400, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "request" },
          { edgeId: "e2", source: "request", target: "assert" },
          { edgeId: "e3", source: "assert", target: "done", sourceHandle: "pass" },
          { edgeId: "e4", source: "assert", target: "cleanup", sourceHandle: "fail" },
          { edgeId: "e5", source: "cleanup", target: "done" },
        ],
      },
    })
    const body = JSON.parse(textOf(created as { content: Array<{ type: string; text?: string }> })) as {
      diagnosis: { summary: { errors: number } }
    }
    expect(body.diagnosis.summary.errors).toBe(0)
    await client.close()
  })

  it("fixes an edge handle through workflows_patch without resending the graph", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const created = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_create",
          arguments: { workspaceId: workspace.workspaceId, ...brokenGraph },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { workflowId: string; rev: number } }

    const patched = await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: created.result.workflowId,
        expectedRevision: created.result.rev,
        // Only the two broken pieces travel — not the four nodes and three edges.
        upsertEdges: [{ edgeId: "e3", source: "assert", target: "end", sourceHandle: "pass" }],
        upsertNodes: [
          {
            nodeId: "assert",
            type: "assertion",
            position: { x: 200, y: 0 },
            config: { assertions: [{ source: "prev", path: "response.body.id", operator: "exists" }] },
          },
        ],
      },
    })
    const body = JSON.parse(textOf(patched as { content: Array<{ type: string; text?: string }> })) as {
      result: { touchedNodeIds: string[]; touchedEdgeIds: string[] }
      diagnosis: { items: Array<{ code: string }> }
    }
    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string }>; edges: Array<{ edgeId: string; sourceHandle?: string | null }> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: created.result.workflowId },
    )

    expect(persisted.nodes.map((node) => node.nodeId)).toEqual(["start", "request", "assert", "end"])
    expect(persisted.edges.find((edge) => edge.edgeId === "e3")?.sourceHandle).toBe("pass")
    expect(body.result.touchedNodeIds).toEqual(["assert"])
    expect(body.result.touchedEdgeIds).toEqual(["e3"])
    const codes = body.diagnosis.items.map((diagnostic) => diagnostic.code)
    expect(codes).not.toContain("assertion_branch_handle_invalid")
    expect(codes).not.toContain("assertion_source_path_invalid")
    await client.close()
  })

  it.each(["addNodes", "addEdges"])("rejects unknown MCP patch key %s without changing the workflow", async (key) => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      ...brokenGraph,
    })
    const ids = { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId }
    const before = await dispatchOk("workflows", "get", ids)
    const client = await connectClient()
    const result = await client.callTool({
      name: "workflows_patch",
      arguments: { ...ids, name: "must not be saved", [key]: [] },
    })
    expect(result.isError).toBe(true)
    // The SDK rejects unknown tool arguments before the bridge runs, preserving
    // the strict MCP input contract. Router-originated validation is covered by
    // the redacted-placeholder test below.
    expect(textOf(result as { content: Array<{ type: string; text?: string }> })).toContain(key)
    expect(await dispatchOk("workflows", "get", ids)).toEqual(before)
    await client.close()
  })

  it("rejects a patch computed against a stale revision instead of clobbering", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "concurrent",
    })
    await dispatchOk("workflows", "update", {
      workspaceId: workspace.workspaceId,
      workflowId: workflow.workflowId,
      name: "edited elsewhere",
    })

    const client = await connectClient()
    const stale = await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: workflow.workflowId,
        expectedRevision: workflow.rev,
        setVariables: { petId: "1" },
      },
    })
    expect((stale as { isError?: boolean }).isError).toBe(true)
    const error = JSON.parse(textOf(stale as { content: Array<{ type: string; text?: string }> })) as {
      error: { code: string; writeCommitted: boolean; details?: { expectedRevision?: number; currentRevision?: number } }
    }
    expect(error.error).toMatchObject({
      code: "conflict",
      writeCommitted: false,
      details: { expectedRevision: workflow.rev, currentRevision: workflow.rev + 1 },
    })
    await client.close()
  })

  it("drops the edges of a removed node and merges variables in place", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "prunable",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "doomed", type: "http-request", position: { x: 100, y: 0 }, config: {} },
        { nodeId: "end", type: "end", position: { x: 200, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "doomed" },
        { edgeId: "e2", source: "doomed", target: "end" },
      ],
      variables: { keep: "yes", drop: "no" },
    })

    const client = await connectClient()
    const patched = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_patch",
          arguments: {
            workspaceId: workspace.workspaceId,
            workflowId: workflow.workflowId,
            removeNodeIds: ["doomed"],
            upsertEdges: [{ edgeId: "e3", source: "start", target: "end" }],
            setVariables: { added: "1" },
            unsetVariables: ["drop"],
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { workflowId: string; touchedNodeIds: string[]; touchedEdgeIds: string[] } }
    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string }>; edges: Array<{ edgeId: string }>; variables: Record<string, unknown> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId },
    )

    expect(patched.result.workflowId).toBe(workflow.workflowId)
    expect(persisted.nodes.map((node) => node.nodeId)).toEqual(["start", "end"])
    expect(persisted.edges.map((edge) => edge.edgeId)).toEqual(["e3"])
    expect(persisted.variables).toEqual({ keep: "yes", added: "1" })
    await client.close()
  })

  it("graph writes return one compact diagnosis without a full graph echo", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "summary-default",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "http",
          type: "http-request",
          position: { x: 100, y: 0 },
          config: { method: "GET", url: "https://example.test" },
        },
        {
          nodeId: "assert",
          type: "assertion",
          position: { x: 200, y: 0 },
          config: { assertions: [{ source: "status", path: "", operator: "equals", expectedValue: 200 }] },
        },
        { nodeId: "end", type: "end", position: { x: 300, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "http" },
        { edgeId: "e2", source: "http", target: "assert" },
        { edgeId: "e3", source: "assert", target: "end", sourceHandle: "pass" },
      ],
    })

    const client = await connectClient()
    const patched = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_patch",
          arguments: {
            workspaceId: workspace.workspaceId,
            workflowId: created.workflowId,
            setVariables: { marker: "x" },
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as {
      result: {
        workflowId: string
        rev: number
        nodeCount: number
        edgeCount: number
        touchedNodeIds: string[]
        touchedEdgeIds: string[]
      }
      diagnosis: { status: "complete"; items: unknown[]; omittedItemCount: number }
    }

    // Graph writes return a small MCP DTO — never the stored node/edge arrays.
    expect(patched.result.workflowId).toBe(created.workflowId)
    expect(patched.result.rev).toBe(created.rev + 1)
    expect(patched.result.nodeCount).toBe(4)
    expect(patched.result.edgeCount).toBe(3)
    // No nodes/edges were touched by this patch.
    expect(patched.result.touchedNodeIds).toEqual([])
    expect(patched.result.touchedEdgeIds).toEqual([])
    expect(patched.result).not.toHaveProperty("nodes")
    expect(patched.result).not.toHaveProperty("edges")
    expect(patched.result).not.toHaveProperty("diagnosis")
    expect(patched.diagnosis.status).toBe("complete")
    expect(Array.isArray(patched.diagnosis.items)).toBe(true)
    await client.close()
  })

  it("workflows_patch reports touched ids when nodes/edges are upserted or removed", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "touched",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "doomed", type: "delay", position: { x: 100, y: 0 }, config: { duration: 1 } },
        { nodeId: "end", type: "end", position: { x: 300, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "doomed" },
        { edgeId: "e2", source: "doomed", target: "end" },
      ],
    })

    const client = await connectClient()
    const patched = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_patch",
          arguments: {
            workspaceId: workspace.workspaceId,
            workflowId: created.workflowId,
            removeNodeIds: ["doomed"],
            upsertEdges: [{ edgeId: "e3", source: "start", target: "end" }],
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { touchedNodeIds: string[]; touchedEdgeIds: string[] } }

    expect(patched.result.touchedNodeIds).toEqual(["doomed"])
    // e3 was upserted; e2 was implicitly dropped as the incoming/outgoing edge of the removed node, but is not named here.
    expect(patched.result.touchedEdgeIds).toEqual(["e3"])
    await client.close()
  })

  it("sets and clears browser settings through MCP, refuses an unknown key, and shows them in the outline", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const created = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_create",
          arguments: { workspaceId: workspace.workspaceId, ...brokenGraph },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { workflowId: string } }
    const ids = { workspaceId: workspace.workspaceId, workflowId: created.result.workflowId }

    const patched = await client.callTool({
      name: "workflows_patch",
      arguments: { ...ids, browser: { locale: "fr-FR", timezoneId: "Europe/Paris" } },
    })
    expect(patched.isError).toBeFalsy()
    const outline = JSON.parse(
      textOf((await client.callTool({
        name: "workflows_get",
        arguments: { ...ids, view: "outline" },
      })) as { content: Array<{ type: string; text?: string }> }),
    ) as { browser?: unknown }
    expect(outline.browser).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" })

    const cleared = await client.callTool({
      name: "workflows_patch",
      arguments: { ...ids, browser: {} },
    })
    expect(cleared.isError).toBeFalsy()
    expect(await dispatchOk<{ browser?: unknown }>("workflows", "get", ids)).not.toHaveProperty("browser")

    const unknown = await client.callTool({
      name: "workflows_patch",
      arguments: { ...ids, browser: { locale: "fr-FR", colorScheme: "dark" } },
    })
    expect(unknown.isError).toBe(true)
    await client.close()
  })

  it("workflows_get nodes view returns selected configs, incident edges and boundary identities", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "filtered read",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: { method: "GET", url: "https://example.test" } },
        { nodeId: "end", type: "end", position: { x: 200, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "end" },
      ],
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "workflows_get",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, nodeIds: ["start", "request"] },
    })
    const parsed = JSON.parse(textOf(result as { content: Array<{ type: string; text?: string }> })) as {
      view: string
      partial: boolean
      nodes: Array<{ nodeId: string }>
      edges: Array<{ edgeId: string }>
      boundaryNodes: Array<{ nodeId: string; type: string }>
      missingNodeIds: string[]
    }

    expect(parsed.view).toBe("nodes")
    expect(parsed.partial).toBe(true)
    expect(parsed.nodes.map((node) => node.nodeId)).toEqual(["start", "request"])
    // Incident edges — including the boundary edge the old between-only filter
    // dropped, which is what makes a rewire possible without a full read.
    expect(parsed.edges.map((edge) => edge.edgeId).sort()).toEqual(["e1", "e2"])
    expect(parsed.boundaryNodes).toEqual([{ nodeId: "end", type: "end", label: null }])
    expect(parsed.missingNodeIds).toEqual([])
    await client.close()
  })

  it("workflows_patch merges an existing node's config without resetting its position", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "safe partial patch",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "request",
          type: "http-request",
          position: { x: 120, y: 40 },
          config: {
            method: "POST",
            url: "https://example.test/expenses",
            headers: [{ key: "Content-Type", value: "application/json" }],
            auth: { type: "bearer", bearer: { token: "{{secrets.API_TOKEN}}" } },
            timeout: 30,
            body: "{\"amount\": 10}",
          },
        },
        { nodeId: "end", type: "end", position: { x: 240, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "end" },
      ],
    })

    const client = await connectClient()
    const patched = await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: created.workflowId,
        expectedRevision: created.rev,
        upsertNodes: [{ nodeId: "request", config: { body: "{\"amount\": 20}" } }],
      },
    })
    expect((patched as { isError?: boolean }).isError).toBeFalsy()

    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string; position: { x: number; y: number }; config: Record<string, unknown> }> }>(
      "workflows",
      "get",
      { workspaceId: workspace.workspaceId, workflowId: created.workflowId },
    )
    const request = persisted.nodes.find((node) => node.nodeId === "request")!
    expect(request.position).toEqual({ x: 120, y: 40 })
    expect(request.config).toMatchObject({
      body: "{\"amount\": 20}",
      headers: [{ key: "Content-Type", value: "application/json" }],
      auth: { type: "bearer", bearer: { token: "{{secrets.API_TOKEN}}" } },
      timeout: 30,
    })
    await client.close()
  })

  /**
   * The replace recipe. A merged patch cannot drop config keys, so changing a
   * browser step's locator kind — or its action — must replace the config, not
   * merge into it: the id leaves in `removeNodeIds` and returns as a complete
   * node in the same call, and its edges are filtered against the final node
   * set, which still contains the id.
   */
  it("replaces a browser step's locator by remove+upsert of the same id in one workflows_patch", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "locator repair",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "open", type: "browser", position: { x: 100, y: 0 }, config: { action: "navigate", url: "https://example.test/login" } },
        {
          nodeId: "email",
          type: "browser",
          position: { x: 200, y: 0 },
          config: { action: "fill", locator: { kind: "role", role: "textbox", name: "Email" }, value: "a@example.test" },
        },
        { nodeId: "end", type: "end", position: { x: 300, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "open" },
        { edgeId: "e2", source: "open", target: "email" },
        { edgeId: "e3", source: "email", target: "end" },
      ],
    })

    const client = await connectClient()
    // The naive merge leaves the role locator's `role`/`name` under the new
    // kind, and the strict locator union rejects the leftover keys. This is
    // the failure the recipe exists to bypass.
    const merged = await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: created.workflowId,
        upsertNodes: [{ nodeId: "email", config: { locator: { kind: "label", value: "Email address" } } }],
      },
    })
    expect((merged as { isError?: boolean }).isError).toBe(true)
    const mergedError = JSON.parse(textOf(merged as { content: Array<{ type: string; text?: string }> })) as {
      error: { details?: { issues: Array<{ message: string }> } }
    }
    expect(mergedError.error.details?.issues.some((issue) => issue.message.includes("role"))).toBe(true)

    const patched = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_patch",
          arguments: {
            workspaceId: workspace.workspaceId,
            workflowId: created.workflowId,
            // The failed merge wrote nothing, so the rev never moved.
            expectedRevision: created.rev,
            removeNodeIds: ["email"],
            upsertNodes: [
              {
                nodeId: "email",
                type: "browser",
                position: { x: 200, y: 0 },
                config: { action: "fill", locator: { kind: "label", value: "Email address" }, value: "a@example.test" },
              },
            ],
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { rev: number; touchedNodeIds: string[] }; diagnosis: { summary: { errors: number } } }

    // One write: rev+1, the replaced id touched, the graph still valid.
    expect(patched.result.rev).toBe(created.rev + 1)
    expect(patched.result.touchedNodeIds).toEqual(["email"])
    expect(patched.diagnosis.summary.errors).toBe(0)

    const persisted = await dispatchOk<{
      nodes: Array<{ nodeId: string; position: { x: number; y: number }; config: { locator?: Record<string, unknown> } }>
      edges: Array<{ edgeId: string; source: string; target: string }>
    }>("workflows", "get", { workspaceId: workspace.workspaceId, workflowId: created.workflowId })

    const replaced = persisted.nodes.find((node) => node.nodeId === "email")!
    expect(replaced.config.locator).toEqual({ kind: "label", value: "Email address" })
    expect(replaced.position).toEqual({ x: 200, y: 0 })
    // The replaced node keeps its incoming and outgoing edges.
    expect(persisted.edges).toEqual([
      { edgeId: "e1", source: "start", target: "open" },
      { edgeId: "e2", source: "open", target: "email" },
      { edgeId: "e3", source: "email", target: "end" },
    ])
    await client.close()
  })

  it("turns a browser step into an extract by remove+upsert of the same id in one workflows_patch", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "turn into extract",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "open", type: "browser", position: { x: 100, y: 0 }, config: { action: "navigate", url: "https://example.test/orders" } },
        {
          nodeId: "reference",
          type: "browser",
          position: { x: 200, y: 0 },
          config: { action: "expect-text", locator: { kind: "role", role: "cell", name: "Order number" }, text: "ORD-7", match: "equals" },
        },
        { nodeId: "end", type: "end", position: { x: 300, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "open" },
        { edgeId: "e2", source: "open", target: "reference" },
        { edgeId: "e3", source: "reference", target: "end" },
      ],
    })

    const client = await connectClient()
    const patched = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_patch",
          arguments: {
            workspaceId: workspace.workspaceId,
            workflowId: created.workflowId,
            expectedRevision: created.rev,
            removeNodeIds: ["reference"],
            upsertNodes: [
              {
                nodeId: "reference",
                type: "browser",
                position: { x: 200, y: 0 },
                config: {
                  action: "extract",
                  from: "text",
                  locator: { kind: "role", role: "cell", name: "Order number" },
                  variable: "orderNumber",
                },
              },
            ],
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { rev: number; touchedNodeIds: string[] }; diagnosis: { summary: { errors: number } } }

    expect(patched.result.rev).toBe(created.rev + 1)
    expect(patched.result.touchedNodeIds).toEqual(["reference"])
    expect(patched.diagnosis.summary.errors).toBe(0)

    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string; config: Record<string, unknown> }>; edges: Array<{ edgeId: string }> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: created.workflowId },
    )
    const replaced = persisted.nodes.find((node) => node.nodeId === "reference")!
    // The element stays; the old action's own fields are gone.
    expect(replaced.config).toMatchObject({
      action: "extract",
      from: "text",
      locator: { kind: "role", role: "cell", name: "Order number" },
      variable: "orderNumber",
    })
    expect(replaced.config).not.toHaveProperty("text")
    expect(replaced.config).not.toHaveProperty("match")
    expect(persisted.edges.map((edge) => edge.edgeId)).toEqual(["e1", "e2", "e3"])
    await client.close()
  })

  it("diagnoses an unknown dynamic placeholder function before a run", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const result = await client.callTool({
      name: "workflows_create",
      arguments: {
        workspaceId: workspace.workspaceId,
        name: "unknown function",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: { url: "https://example.test/{{randomInt(1,9)}}" } },
          { nodeId: "end", type: "end", position: { x: 200, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "request" },
          { edgeId: "e2", source: "request", target: "end" },
        ],
      },
    })
    const parsed = JSON.parse(textOf(result as { content: Array<{ type: string; text?: string }> })) as {
      diagnosis: { items: Array<{ code: string; message: string }> }
    }
    expect(parsed.diagnosis.items).toContainEqual(expect.objectContaining({ code: "unknown_function" }))
    await client.close()
  })
})

describe("MCP graph writes — one layout, after the last edit", () => {
  const step = (nodeId: string) => ({ nodeId, type: "delay", config: { duration: 1 } })
  const link = (source: string, target: string) => ({ edgeId: `${source}-${target}`, source, target })

  interface Stored {
    rev: number
    canvasLayout: string | null
    nodes: Array<{ nodeId: string; type: string; label?: string; parentId?: string; position: { x: number; y: number }; config?: Record<string, unknown> }>
  }

  interface Written {
    result: { workflowId: string; rev: number; layout?: { status: string; chapters?: Array<{ name: string; nodeCount: number; autoNamed: boolean }> } }
  }

  let workspaces = 0

  /** A workflow an agent just created: start → a. */
  async function agentWorkflow() {
    const { workspaceId } = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: `Acme ${++workspaces}` })
    const client = await connectClient()
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = (await client.callTool({ name, arguments: { workspaceId, ...args } })) as {
        isError?: boolean
        content: Array<{ type: string; text?: string }>
      }
      return { isError: result.isError === true, text: textOf(result) }
    }
    const write = async (name: string, args: Record<string, unknown>): Promise<Written["result"]> => {
      const answer = await call(name, args)
      expect(answer.isError, answer.text).toBe(false)
      return (JSON.parse(answer.text) as Written).result
    }
    const created = await write("workflows_create", {
      name: "flow",
      nodes: [{ nodeId: "start", type: "start" }, step("a")],
      edges: [link("start", "a")],
    })
    const { workflowId } = created
    const stored = () => dispatchOk<Stored>("workflows", "get", { workspaceId, workflowId })
    const patch = (args: Record<string, unknown>) => write("workflows_patch", { workflowId, ...args })
    const layout = (args: Record<string, unknown> = {}) => write("workflows_layout", { workflowId, ...args })
    const outline = async () => JSON.parse((await call("workflows_get", { workflowId })).text) as { layoutPending: boolean; canvasLayout: string | null }
    return { workspaceId, workflowId, created, call, write, patch, layout, stored, outline, client }
  }

  const positions = (workflow: Stored) => new Map(workflow.nodes.map((node) => [node.nodeId, node.position]))

  it("moves no stored step and stacks no new one until one workflows_layout arranges them", async () => {
    const flow = await agentWorkflow()
    expect(flow.created.layout?.status).toBe("pending")

    let before = positions(await flow.stored())
    for (const [from, to] of [["a", "b"], ["a", "c"], ["b", "d"]] as const) {
      // A sent position is ignored.
      const patched = await flow.patch({ upsertNodes: [{ ...step(to), position: { x: 0, y: 0 } }], upsertEdges: [link(from, to)] })
      expect(patched.layout?.status).toBe("pending")
      const after = positions(await flow.stored())
      for (const [nodeId, position] of before) expect(after.get(nodeId)).toEqual(position)
      const spots = [...after.values()]
      for (const [i, one] of spots.entries()) {
        for (const other of spots.slice(i + 1)) {
          expect(Math.abs(one.x - other.x) >= 280 || Math.abs(one.y - other.y) >= 120).toBe(true)
        }
      }
      before = after
    }
    expect((await flow.patch({ upsertNodes: [{ nodeId: "a", label: "First" }] })).layout).toBeUndefined()
    expect((await flow.patch({ repositionNodes: { d: { x: 40, y: 900 } } })).layout).toBeUndefined()
    expect(positions(await flow.stored()).get("d")).toEqual({ x: 40, y: 900 })
    expect((await flow.outline())).toMatchObject({ layoutPending: true, canvasLayout: null })

    expect((await flow.layout()).layout).toMatchObject({ status: "applied", type: "rows" })
    expect((await flow.outline())).toMatchObject({ layoutPending: false, canvasLayout: "rows" })
    expect(positions(await flow.stored()).get("d")).not.toEqual({ x: 40, y: 900 })
    await flow.client.close()
  })

  it("arranges with the user's default layout two minutes after the last write, or when the app quits", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      defaultLayout = "line"
      const flow = await agentWorkflow()
      vi.advanceTimersByTime(119_000)
      await flow.patch({ upsertNodes: [step("b")], upsertEdges: [link("a", "b")] })
      vi.advanceTimersByTime(119_000)
      expect((await flow.stored()).canvasLayout).toBeNull()
      vi.advanceTimersByTime(1_000)
      expect((await flow.stored()).canvasLayout).toBe("line")

      // Quitting does not wait for the two minutes.
      const next = await agentWorkflow()
      workflowService.pendingLayouts.flush()
      expect((await next.stored()).canvasLayout).toBe("line")
      await next.client.close()
      await flow.client.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it("arranges nothing later once the user has moved a step", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const flow = await agentWorkflow()
      const stored = await flow.stored()
      await dispatchOk("workflows", "update", {
        workspaceId: flow.workspaceId,
        workflowId: flow.workflowId,
        nodes: stored.nodes.map((node) => (node.nodeId === "a" ? { ...node, position: { x: 500, y: 500 } } : node)),
      })
      const { rev } = await flow.stored()
      vi.advanceTimersByTime(180_000)
      expect((await flow.stored()).rev).toBe(rev)
      await flow.client.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it("leaves a version the user restored as it was", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const flow = await agentWorkflow()
      await flow.layout()
      const { workspaceId, workflowId } = flow
      const arranged = await flow.stored()
      await dispatchOk("workflows", "update", {
        workspaceId,
        workflowId,
        nodes: arranged.nodes.map((node) => (node.nodeId === "a" ? { ...node, position: { x: 500, y: 500 } } : node)),
      })
      // Moves no stored step, so restoring moves none back.
      await flow.patch({ upsertNodes: [step("b")] })
      const [version] = await workflowService.listRevisions(workspaceId, workflowId)
      await workflowService.restoreRevision(workspaceId, workflowId, version!.revisionId, (await flow.stored()).rev)
      vi.advanceTimersByTime(180_000)
      const after = await flow.stored()
      expect(after.nodes).toHaveLength(2)
      expect(positions(after).get("a")).toEqual({ x: 500, y: 500 })
      await flow.client.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it("makes the named chapters, lists them, and gives the same graph when called again", async () => {
    const flow = await agentWorkflow()
    await flow.patch({ upsertNodes: [step("b"), step("c"), step("d")], upsertEdges: [link("a", "b"), link("b", "c"), link("c", "d")] })
    const request = {
      type: "map",
      chapters: [
        { name: "Sign in", nodeIds: ["start", "a", "b"] },
        { name: "Create order", nodeIds: ["c", "d"], color: "blue" },
      ],
    }

    const applied = await flow.layout(request)
    expect(applied.layout?.chapters).toMatchObject([
      { name: "Sign in", nodeCount: 3, autoNamed: false },
      { name: "Create order", nodeCount: 2, autoNamed: false },
    ])
    const first = await flow.stored()
    await flow.layout(request)
    expect((await flow.stored()).nodes).toEqual(first.nodes)
    await flow.client.close()
  })

  it("refuses a layout setting on a graph write, and a step named in two chapters", async () => {
    const flow = await agentWorkflow()
    for (const setting of [{ layout: false }, { layout: true }]) {
      const refused = await flow.call("workflows_patch", { workflowId: flow.workflowId, ...setting })
      expect(refused.isError).toBe(true)
      expect(refused.text).toContain("workflows_layout")
    }
    const created = await flow.call("workflows_create", { name: "other", canvasLayout: "map" })
    expect(created.text).toContain("workflows_layout")

    const twice = await flow.call("workflows_layout", {
      workflowId: flow.workflowId,
      chapters: [{ name: "One", nodeIds: ["a"] }, { name: "Two", nodeIds: ["a"] }],
    })
    expect(twice.isError).toBe(true)
    expect(twice.text).toContain("chapters.1.nodeIds.0")
    await flow.client.close()
  })
})

describe("MCP graph writes — auto-layout keeps nodes from ending up stacked", () => {
  const stackedNodes = [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    { nodeId: "a", type: "http-request", position: { x: 0, y: 0 }, config: {} },
    { nodeId: "b", type: "http-request", position: { x: 0, y: 0 }, config: {} },
    { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
  ]
  const stackedEdges = [
    { edgeId: "e1", source: "start", target: "a" },
    { edgeId: "e2", source: "a", target: "b" },
    { edgeId: "e3", source: "b", target: "end" },
  ]

  it("workflows_create spreads nodes an agent left stacked at the same position", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const { result } = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_create",
          arguments: { workspaceId: workspace.workspaceId, name: "stacked", nodes: stackedNodes, edges: stackedEdges },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { workflowId: string } }
    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string; position: { x: number; y: number } }> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: result.workflowId },
    )

    const xs = persisted.nodes.map((n) => n.position.x)
    expect(new Set(xs).size).toBe(4) // no longer all stacked at x:0
    await client.close()
  })

  it("workflows_layout re-lays-out an existing workflow on demand", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "needs-tidy",
      nodes: stackedNodes,
      edges: stackedEdges,
    })

    const client = await connectClient()
    const laidOut = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_layout",
          arguments: { workspaceId: workspace.workspaceId, workflowId: created.workflowId },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { result: { workflowId: string } }
    const persisted = await dispatchOk<{ nodes: Array<{ position: { x: number; y: number } }> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: laidOut.result.workflowId },
    )

    const xs = persisted.nodes.map((n) => n.position.x)
    expect(new Set(xs).size).toBe(4)
    await client.close()
  })
})

describe("MCP reads — redacted values, intact structure", () => {
  const httpNode = {
    nodeId: "request",
    type: "http-request",
    position: { x: 0, y: 0 },
    config: {
      method: "POST",
      url: "https://api.example.com/pets",
      headers: [
        { key: "Authorization", value: "Bearer literal-credential" },
        { key: "X-Tenant", value: "acme" },
        { key: "X-Api-Key", value: "{{secrets.API_KEY}}" },
      ],
      body: '{"name":"Rex","password":"hunter2"}',
      bodyType: "json",
    },
  }

  async function readBackConfig(): Promise<Record<string, unknown>> {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "redaction",
      nodes: [httpNode],
    })
    const client = await connectClient()
    const read = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_get",
          arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, view: "full" },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { nodes: Array<{ nodeId: string; config: Record<string, unknown> }> }
    await client.close()
    return read.nodes[0]!.config
  }

  it("keeps a secret-named header as an entry with a withheld value, instead of dropping it", async () => {
    const config = await readBackConfig()
    const headers = config["headers"] as Array<{ key: string; value: string }>

    // Dropping the entry made a read useless as a write confirmation: the agent
    // could not tell a stored-but-withheld header from one that never saved.
    expect(headers.map((header) => header.key)).toEqual(["Authorization", "X-Tenant", "X-Api-Key"])
    expect(headers[0]?.value).toBe("<SECRET>")
    expect(headers[1]?.value).toBe("acme")
    // A reference is an indirection, not a secret — it survives so the agent can
    // see which credential the request binds to.
    expect(headers[2]?.value).toBe("{{secrets.API_KEY}}")
  })

  it("redacts a body leaf by leaf rather than flattening the whole body", async () => {
    const config = await readBackConfig()
    const body = JSON.parse(config["body"] as string) as Record<string, unknown>

    expect(body["name"]).toBe("Rex")
    expect(body["password"]).toBe("<SECRET>")
  })

  it("returns a body with nothing to redact byte-for-byte, so a read is a usable diff", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const body = '{"name":"Rex","tag":"{{variables.tag}}"}'
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "plain body",
      nodes: [{ ...httpNode, config: { method: "POST", body, bodyType: "json" } }],
    })
    const client = await connectClient()
    const read = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_get",
          arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, view: "full" },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    ) as { nodes: Array<{ config: Record<string, unknown> }> }
    expect(read.nodes[0]?.config["body"]).toBe(body)
    await client.close()
  })

  it("still lets no credential value cross the bridge", async () => {
    const config = await readBackConfig()
    expect(JSON.stringify(config)).not.toContain("literal-credential")
    expect(JSON.stringify(config)).not.toContain("hunter2")
  })

  it("round-trips placeholder-valued auth, body and extractors byte-for-byte", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const node = {
      nodeId: "login",
      type: "http-request",
      position: { x: 0, y: 0 },
      config: {
        method: "POST",
        url: "https://example.test/login",
        headers: [{ key: "Authorization", value: "Bearer {{variables.token}}" }],
        auth: { type: "bearer", bearer: { token: "{{variables.token}}" } },
        body: '{\n  "email": "{{env.EMAIL}}",\n  "password": "{{env.PASSWORD}}",\n  "application": "BO"\n}',
        bodyType: "json",
        extractors: { token: "response.body.data.access_token" },
      },
    }
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "round trip",
      nodes: [node],
    })
    const client = await connectClient()
    const getConfig = async (): Promise<Record<string, unknown>> => {
      const read = JSON.parse(
        textOf(
          (await client.callTool({
            name: "workflows_get",
            arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, view: "full" },
          })) as { content: Array<{ type: string; text?: string }> },
        ),
      ) as { nodes: Array<{ nodeId: string; config: Record<string, unknown> }> }
      return read.nodes[0]!.config
    }

    // The read must show every reference verbatim, or the author cannot tell a
    // wired slot from a redacted literal — the whole point of item 6.
    expect(await getConfig()).toEqual(node.config)

    // Read-modify-write: writing the graph back unchanged must neither be
    // rejected (no <SECRET> placeholder smuggled in) nor alter the stored graph.
    const updated = (await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: workflow.workflowId,
        upsertNodes: (JSON.parse(
          textOf(
            (await client.callTool({
              name: "workflows_get",
              arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, view: "full" },
            })) as { content: Array<{ type: string; text?: string }> },
          ),
        ) as { nodes: Array<unknown> }).nodes,
      },
    })) as { isError?: boolean; content: Array<{ type: string; text?: string }> }
    expect(updated.isError).toBeUndefined()

    expect(await getConfig()).toEqual(node.config)
    await client.close()
  })

  it("refuses to store a value read back as <SECRET>, naming where it is", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    const rejected = (await client.callTool({
      name: "workflows_create",
      arguments: {
        workspaceId: workspace.workspaceId,
        name: "round trip",
        nodes: [
          {
            ...httpNode,
            config: { method: "POST", headers: [{ key: "Authorization", value: "<SECRET>" }] },
          },
        ],
      },
    })) as { isError?: boolean; content: Array<{ type: string; text?: string }> }

    // Without this the placeholder persists and the next run sends the literal
    // string `<SECRET>` upstream as the credential.
    expect(rejected.isError).toBe(true)
    const error = JSON.parse(textOf(rejected)) as {
      error: { code: string; writeCommitted: boolean; details?: { paths?: string[] } }
    }
    expect(error.error).toMatchObject({
      code: "validation",
      writeCommitted: false,
      details: { paths: ["nodes[0].config.headers[0].value"] },
    })
    await client.close()
  })

  it("leaves the unredacted renderer path free to store <SECRET>, so an imported bundle stays editable", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    // Export flattens a body to the placeholder, so a workflow imported from a
    // bundle legitimately holds one. The renderer autosaves the whole graph on
    // every edit; rejecting it there would make that workflow uneditable.
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "imported",
      nodes: [{ ...httpNode, config: { method: "POST", body: "<SECRET>" } }],
    })
    await expect(
      dispatchOk("workflows", "update", {
        workspaceId: workspace.workspaceId,
        workflowId: workflow.workflowId,
        name: "imported, renamed",
      }),
    ).resolves.toBeTruthy()
  })
})

describe("MCP assertions — one path rule, agreed on by validate and diagnose", () => {
  async function fixture(): Promise<{ workspaceId: string; workflowId: string }> {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "paths",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
        { nodeId: "assert", type: "assertion", position: { x: 200, y: 0 }, config: { assertions: [] } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "assert" },
      ],
    })
    return { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId }
  }

  it("canonicalizes a bare response path instead of rejecting it", async () => {
    const { workspaceId, workflowId } = await fixture()
    const validated = await dispatchOk<{ valid: boolean; rules: Array<{ path: string }> }>(
      "assertions",
      "validate",
      {
        workspaceId,
        workflowId,
        sourceNodeId: "request",
        rules: [
          { source: "prev", path: "body.id", operator: "exists" },
          { source: "prev", path: "statusCode", operator: "equals", expectedValue: 200 },
        ],
      },
    )
    expect(validated.valid).toBe(true)
    expect(validated.rules.map((rule) => rule.path)).toEqual(["response.body.id", "response.statusCode"])
  })

  it("explains what a valid path looks like when one cannot address a value", async () => {
    const { workspaceId, workflowId } = await fixture()
    const validated = await dispatchOk<{ valid: boolean; issues: Array<{ code: string; message: string }> }>(
      "assertions",
      "validate",
      {
        workspaceId,
        workflowId,
        sourceNodeId: "request",
        rules: [{ source: "prev", path: "id", operator: "exists" }],
      },
    )
    expect(validated.valid).toBe(false)
    const issue = validated.issues.find((candidate) => candidate.code === "invalid_path")
    expect(issue?.message).toContain("response.body.id")
  })

  it("accepts through validate exactly what diagnose accepts (no path that passes one and trips the other)", async () => {
    const { workspaceId, workflowId } = await fixture()
    const rules = [
      { source: "prev", path: "response.headers.content-type", operator: "exists" },
      { source: "prev", path: "response.duration", operator: "lte", expectedValue: 500 },
      { source: "headers", path: "content-type", operator: "exists" },
    ]
    const validated = await dispatchOk<{ valid: boolean; rules: unknown[] }>("assertions", "validate", {
      workspaceId,
      workflowId,
      sourceNodeId: "request",
      rules,
    })
    expect(validated.valid).toBe(true)

    await dispatchOk("workflows", "update", {
      workspaceId,
      workflowId,
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
        {
          nodeId: "assert",
          type: "assertion",
          position: { x: 200, y: 0 },
          config: { assertions: validated.rules },
        },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "assert" },
      ],
    })
    const diagnosis = await dispatchOk<{ diagnostics: Array<{ code: string }> }>("workflows", "diagnose", {
      workspaceId,
      workflowId,
    })
    expect(diagnosis.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("assertion_source_path_invalid")
  })
})

describe("MCP imports — spec/WSDL text in, node templates out, nothing written", () => {
  const OPENAPI_SPEC = JSON.stringify({
    openapi: "3.0.0",
    info: { title: "Pets API", version: "1.0.0" },
    servers: [{ url: "https://pets.example.test" }],
    paths: {
      "/pets": {
        get: {
          operationId: "listPets",
          summary: "List pets",
          tags: ["pets"],
          parameters: [{ name: "limit", in: "query", schema: { type: "integer", example: 5 } }],
          responses: {
            "200": {
              description: "ok",
              content: {
                "application/json": {
                  schema: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" } } },
                },
              },
            },
          },
        },
      },
    },
  })

  // The same fixture shape wsdl_parsers.test.ts proves the parser with.
  const WSDL = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"
             xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
             xmlns:tns="urn:orders"
             targetNamespace="urn:orders">
  <portType name="OrdersPortType">
    <operation name="GetOrder"><input message="tns:GetOrderInput"/></operation>
    <operation name="CancelOrder"><input message="tns:CancelOrderInput"/></operation>
  </portType>
  <binding name="OrdersBinding" type="tns:OrdersPortType">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <operation name="GetOrder">
      <soap:operation soapAction="urn:orders/GetOrder"/>
    </operation>
    <operation name="CancelOrder">
      <soap:operation soapAction="urn:orders/CancelOrder"/>
    </operation>
  </binding>
  <service name="OrdersService">
    <port name="OrdersPort" binding="tns:OrdersBinding">
      <soap:address location="http://orders.example.test/soap"/>
    </port>
  </service>
</definitions>`

  type ImportedBundle = {
    readonly name: string
    readonly description: string
    readonly nodes: ReadonlyArray<{
      readonly nodeId: string
      readonly type: string
      readonly label: string
      readonly position: { readonly x: number; readonly y: number }
      readonly config: Record<string, unknown>
    }>
    readonly edges: ReadonlyArray<{ readonly edgeId: string; readonly source: string; readonly target: string; readonly label: null }>
  }

  async function callToolJson(name: string, arguments_: Record<string, unknown>): Promise<Record<string, unknown>> {
    const client = await connectClient()
    const result = await client.callTool({ name, arguments: arguments_ })
    await client.close()
    const text = textOf(result as { content: Array<{ type: string; text?: string }> })
    if ((result as { isError?: boolean }).isError === true) throw new Error(`tool ${name} failed: ${text}`)
    return JSON.parse(text) as Record<string, unknown>
  }

  it("workflows_importOpenapi takes a blank baseUrl for none, so the file's address brings nothing with it", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const parsed = await callToolJson("workflows_importOpenapi", {
      workspaceId: workspace.workspaceId,
      spec: JSON.stringify({ servers: [{ url: "https://{{env.HOST}}" }], paths: { "/a": { get: {} } } }),
      baseUrl: "",
    }) as ImportedBundle

    expect(parsed.nodes[1]!.config["url"]).toBe("https://[not imported: env.HOST]/a")
  })

  it("workflows_importOpenapi returns templates carrying responseSchemas and openapiMeta, and writes nothing", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const parsed = await callToolJson("workflows_importOpenapi", {
      workspaceId: workspace.workspaceId,
      spec: OPENAPI_SPEC,
    }) as ImportedBundle

    // The whole template bundle, typed end to end.
    expect(parsed.nodes.map((node) => node.type)).toEqual(["start", "http-request", "end"])
    expect(parsed.edges).toHaveLength(2)
    expect(parsed.description).toContain("OpenAPI")
    const http = parsed.nodes[1]!.config
    expect(http["method"]).toBe("GET")
    expect(http["url"]).toBe("https://pets.example.test/pets")
    expect(http["openapiMeta"]).toMatchObject({ operationId: "listPets", method: "GET", path: "/pets" })
    // The contract payload the executor turns into a fail-by-default schema check.
    expect(http["responseSchemas"]).toMatchObject({
      "200": { type: "object", properties: { id: { type: "integer" } } },
    })

    // Parse-only by construction: no workflow appeared, no agent-write fired.
    const search = await dispatchOk<{ items: unknown[] }>("workflows", "search", { workspaceId: workspace.workspaceId })
    expect(search.items).toEqual([])
    expect(agentWrites).toEqual([])
  })

  it("the OpenAPI templates pass straight into workflows_create with their contract intact", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const imported = await callToolJson("workflows_importOpenapi", {
      workspaceId: workspace.workspaceId,
      spec: OPENAPI_SPEC,
    }) as ImportedBundle

    const client = await connectClient()
    const created = await client.callTool({
      name: "workflows_create",
      arguments: {
        workspaceId: workspace.workspaceId,
        name: "Pets contract",
        nodes: imported.nodes,
        edges: imported.edges,
      },
    })
    expect((created as { isError?: boolean }).isError).toBeFalsy()
    const body = JSON.parse(textOf(created as { content: Array<{ type: string; text?: string }> })) as {
      result: { workflowId: string }
      diagnosis: { summary: { errors: number } }
    }
    await client.close()

    const stored = await dispatchOk<{ nodes: Array<{ config: Record<string, unknown> }> }>(
      "workflows", "get", { workspaceId: workspace.workspaceId, workflowId: body.result.workflowId },
    )
    expect(stored.nodes[1]!.config["openapiMeta"]).toMatchObject({ operationId: "listPets" })
    expect(stored.nodes[1]!.config["responseSchemas"]).toMatchObject({ "200": { type: "object" } })
    expect(body.diagnosis.summary.errors).toBe(0)
  })

  it("workflows_importWsdl returns one SOAP node per operation with its generated envelope", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const parsed = await callToolJson("workflows_importWsdl", {
      workspaceId: workspace.workspaceId,
      wsdlText: WSDL,
    }) as ImportedBundle

    expect(parsed.name).toBe("OrdersService")
    expect(parsed.nodes.map((node) => node.type)).toEqual(["start", "http-request", "http-request", "end"])
    const getOrder = parsed.nodes[1]!
    expect(getOrder.config["method"]).toBe("POST")
    expect(getOrder.config["url"]).toBe("http://orders.example.test/soap")
    expect(getOrder.config["bodyType"]).toBe("soap")
    expect(getOrder.config["soap"]).toMatchObject({ version: "1.1", action: "urn:orders/GetOrder" })
    expect((getOrder.config["soap"] as { envelope: string }).envelope).toContain("<tns:GetOrder")

    const search = await dispatchOk<{ items: unknown[] }>("workflows", "search", { workspaceId: workspace.workspaceId })
    expect(search.items).toEqual([])
  })

  it("rejects the renderer-only dryRun key, an unknown workspace, and malformed or oversized text", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()

    // dryRun is the import dialog's shape, not this tool's; the advertised input rejects it.
    const preview = await client.callTool({
      name: "workflows_importOpenapi",
      arguments: { workspaceId: workspace.workspaceId, spec: OPENAPI_SPEC, dryRun: true },
    })
    expect((preview as { isError?: boolean }).isError).toBe(true)
    expect(textOf(preview as { content: Array<{ type: string; text?: string }> })).toContain("dryRun")

    // `keep` is the person's tick in the dialog, so neither importer offers it to an agent.
    for (const [name, input] of [["workflows_importOpenapi", { spec: OPENAPI_SPEC }], ["workflows_importWsdl", { wsdlText: WSDL }]] as const) {
      const kept = await client.callTool({ name, arguments: { workspaceId: workspace.workspaceId, ...input, keep: ["secrets.TOKEN"] } })
      expect((kept as { isError?: boolean }).isError, name).toBe(true)
      expect(textOf(kept as { content: Array<{ type: string; text?: string }> }), name).toContain("keep")
    }

    // Existence parity with every other workspace-scoped read.
    const foreign = await client.callTool({
      name: "workflows_importWsdl",
      arguments: { workspaceId: "ws-not-mine", wsdlText: WSDL },
    })
    expect((foreign as { isError?: boolean }).isError).toBe(true)
    expect(textOf(foreign as { content: Array<{ type: string; text?: string }> })).toContain("not_found")

    // A spec that does not parse is the input being wrong — validation, not an internal error.
    const malformed = await client.callTool({
      name: "workflows_importOpenapi",
      arguments: { workspaceId: workspace.workspaceId, spec: "not a spec at all" },
    })
    expect((malformed as { isError?: boolean }).isError).toBe(true)
    const malformedBody = JSON.parse(textOf(malformed as { content: Array<{ type: string; text?: string }> })) as {
      error: { code: string; message: string }
    }
    expect(malformedBody.error.code).toBe("validation")
    expect(malformedBody.error.message).toContain("Invalid spec format")

    const notWsdl = await client.callTool({
      name: "workflows_importWsdl",
      arguments: { workspaceId: workspace.workspaceId, wsdlText: "<note><to>x</to></note>" },
    })
    expect((notWsdl as { isError?: boolean }).isError).toBe(true)
    const notWsdlBody = JSON.parse(textOf(notWsdl as { content: Array<{ type: string; text?: string }> })) as {
      error: { code: string; message: string }
    }
    expect(notWsdlBody.error.code).toBe("validation")
    expect(notWsdlBody.error.message).toContain("Not a WSDL")

    // The shared 10 MiB text cap is part of the advertised input, so the SDK
    // rejects an oversized document before any parsing starts.
    const oversized = await client.callTool({
      name: "workflows_importWsdl",
      arguments: { workspaceId: workspace.workspaceId, wsdlText: "x".repeat(10 * 1024 * 1024 + 1) },
    })
    expect((oversized as { isError?: boolean }).isError).toBe(true)
    expect(textOf(oversized as { content: Array<{ type: string; text?: string }> })).toContain("10485760")
    await client.close()
  })
})

describe("MCP resources — read-only safe run snapshot", () => {
  const runUri = (workspaceId: string, runId: string): string =>
    `apiweave://workspaces/${workspaceId}/runs/${runId}`

  it("advertises the run resource template via resources/templates/list", async () => {
    const client = await connectClient()
    const { resourceTemplates } = await client.listResourceTemplates()
    const run = resourceTemplates.find((t) => t.name === "run-snapshot")
    expect(run?.uriTemplate).toBe("apiweave://workspaces/{workspaceId}/runs/{runId}")
    expect(run?.mimeType).toBe("application/json")
    await client.close()
  })

  it("reads a metadata-only snapshot and drops bodies, headers, URLs, values and messages", async () => {
    const secret = "resource-secret-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "snapshot",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      status: "failed",
      duration: 842,
      startedAt: "2026-07-27T12:00:00.000Z",
      variables: { token: secret },
      error: secret,
      failureMessage: secret,
      nodeStatuses: { login: { status: "passed", statusCode: 200 } },
      results: [
        {
          nodeId: "login",
          status: "passed",
          duration: 184,
          request: { method: "GET", url: `https://user:${secret}@example.test/?token=${secret}` },
          response: { statusCode: 200, headers: { authorization: `Bearer ${secret}` }, body: { token: secret } },
        },
      ],
    })

    const client = await connectClient()
    const uri = runUri(workspace.workspaceId, run.runId)
    const result = await client.readResource({ uri })
    expect(result.contents).toHaveLength(1)
    const content = result.contents[0] as { uri: string; mimeType?: string; text: string }
    expect(content.uri).toBe(uri)
    expect(content.mimeType).toBe("application/json")

    expect(content.text).not.toContain(secret)
    expect(content.text).not.toContain("headers")
    expect(content.text).not.toContain("cookies")
    expect(content.text).not.toContain("url")
    expect(content.text).not.toContain("message")

    const snapshot = JSON.parse(content.text) as Record<string, unknown>
    expect(snapshot).toMatchObject({
      runId: run.runId,
      workflowId: workflow.workflowId,
      status: "failed",
      terminal: true,
      durationMs: 842,
      hasError: true,
      nodes: { login: { status: "passed", statusCode: 200, durationMs: 184 } },
    })
    await client.close()
  })

  it("pins the exact snapshot payload across redaction and node-status/result merging", async () => {
    const secret = "resource-secret-must-never-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "snapshot-parity",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.update(run.runId, {
      status: "failed",
      duration: 1234,
      startedAt: "2026-07-27T12:00:00.000Z",
      completedAt: "2026-07-27T12:00:01.234Z",
      variables: { token: secret, nested: { password: secret } },
      error: secret,
      failureMessage: `failed with ${secret}`,
      nodeStatuses: {
        login: { status: "passed", statusCode: 200, variables: { token: secret } },
        fetch: "passed",
        token: "passed",
        password: { status: "failed", statusCode: 401, variables: { password: secret } },
        kek: { status: "passed", statusCode: 200 },
        statusOnly: { status: "running", variables: { body: secret } },
        nullEntry: null,
        numberEntry: 7,
      },
      results: [
        {
          nodeId: "login",
          status: "passed",
          duration: 184,
          request: { method: "GET", url: `https://user:${secret}@example.test/?token=${secret}` },
          response: { statusCode: 200, headers: { authorization: `Bearer ${secret}` }, body: { token: secret } },
        },
        {
          nodeId: "password",
          status: "failed",
          duration: 42,
          expectedStatus: 201,
          response: { statusCode: 401, body: { password: secret } },
        },
        {
          nodeId: "resultOnly",
          status: "passed",
          duration: 12,
          expectedStatus: [200, 201],
          response: { statusCode: true, body: "x".repeat(2048), headers: { authorization: `Bearer ${secret}` } },
        },
      ],
    })

    const client = await connectClient()
    const uri = runUri(workspace.workspaceId, run.runId)
    const result = await client.readResource({ uri })
    const content = result.contents[0] as { text: string }
    expect(content.text).not.toContain(secret)
    expect(content.text).toBe(
      `{"runId":"${run.runId}","workspaceId":"${workspace.workspaceId}","workflowId":"${workflow.workflowId}",`
      + "\"status\":\"failed\",\"terminal\":true,\"latestSequence\":0,"
      + "\"startedAt\":\"2026-07-27T12:00:00.000Z\",\"completedAt\":\"2026-07-27T12:00:01.234Z\",\"durationMs\":1234,\"hasError\":true,"
      + "\"nodes\":{\"login\":{\"status\":\"passed\",\"statusCode\":200,\"durationMs\":184},"
      + "\"fetch\":{\"status\":\"passed\"},\"token\":{\"status\":\"<SECRET>\"},"
      + "\"password\":{\"status\":\"failed\",\"statusCode\":401,\"durationMs\":42,\"expectedStatus\":201},"
      + "\"statusOnly\":{\"status\":\"running\"},"
      + "\"resultOnly\":{\"status\":\"passed\",\"durationMs\":12,\"expectedStatus\":[200,201]}}}",
    )
    await client.close()
  })

  it("reads the narrow snapshot without loading the full run record; runs_get still does", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "narrow",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    runRepository.appendNodeStatus(run.runId, "n1", { status: "passed", statusCode: 200, variables: { token: "x" } })
    runRepository.upsertNodeResult(run.runId, {
      nodeId: "n1",
      status: "passed",
      duration: 12,
      response: { statusCode: 200, body: { secret: "x".repeat(4096) } },
    })

    const getById = vi.spyOn(runRepository, "getById")
    const client = await connectClient()
    await client.readResource({ uri: runUri(workspace.workspaceId, run.runId) })
    expect(getById).not.toHaveBeenCalled()

    await client.callTool({ name: "runs_get", arguments: { workspaceId: workspace.workspaceId, runId: run.runId } })
    expect(getById).toHaveBeenCalled()
    getById.mockRestore()
    await client.close()
  })

  it("hides a run in another workspace (existence-hiding read)", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "owned",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })

    const client = await connectClient()
    await expect(client.readResource({ uri: runUri("ws-not-mine", run.runId) })).rejects.toThrow(/not_found/)
    await client.close()
  })
})

describe("MCP resources — live subscriptions over the run event broker", () => {
  const runUri = (workspaceId: string, runId: string): string =>
    `apiweave://workspaces/${workspaceId}/runs/${runId}`

  async function seedRun(): Promise<{ workspaceId: string; runId: string }> {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "subscribed",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    return { workspaceId: workspace.workspaceId, runId: run.runId }
  }

  it("advertises subscribe capability only when a broker is wired", async () => {
    const withBroker = await connectClientWithBroker(new RunEventBroker({ now: () => "t" }))
    expect(withBroker.getServerCapabilities()?.resources?.subscribe).toBe(true)
    await withBroker.close()

    const withoutBroker = await connectClient()
    expect(withoutBroker.getServerCapabilities()?.resources?.subscribe).toBeFalsy()
    await withoutBroker.close()
  })

  it("notifies a subscriber on each transition of its run and re-reads a newer sequence", async () => {
    let n = 0
    const broker = new RunEventBroker({ now: () => `t${++n}` })
    const { workspaceId, runId } = await seedRun()
    const uri = runUri(workspaceId, runId)

    const client = await connectClientWithBroker(broker)
    const notified: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (note) => {
      notified.push(note.params.uri)
    })
    await client.subscribeResource({ uri })

    broker.publish(runId, { kind: "run.started", runId })
    broker.publish(runId, { kind: "node.status", runId, nodeId: "a", status: "passed" })
    await tick()

    expect(notified.filter((u) => u === uri).length).toBeGreaterThanOrEqual(2)
    const read = await client.readResource({ uri })
    const snapshot = JSON.parse((read.contents[0] as { text: string }).text) as { latestSequence: number }
    expect(snapshot.latestSequence).toBe(broker.getLatestSequence(runId))
    expect(snapshot.latestSequence).toBeGreaterThan(0)
    await client.close()
  })

  it("delivers every running and terminal node transition and the read sees the persisted status", async () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const { workspaceId, runId } = await seedRun()
    const uri = runUri(workspaceId, runId)

    const client = await connectClientWithBroker(broker)
    const notified: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (note) => {
      notified.push(note.params.uri)
    })
    await client.subscribeResource({ uri })

    const readNodes = async (): Promise<Record<string, { status?: string; statusCode?: number }>> => {
      const read = await client.readResource({ uri })
      const snapshot = JSON.parse((read.contents[0] as { text: string }).text) as {
        nodes: Record<string, { status?: string; statusCode?: number }>
      }
      return snapshot.nodes
    }

    runRepository.appendNodeStatus(runId, "n1", { status: "running", variables: {} })
    broker.publish(runId, { kind: "node.status", runId, nodeId: "n1", status: "running" })
    await tick()
    expect(notified.filter((u) => u === uri)).toHaveLength(1)
    expect((await readNodes())["n1"]).toEqual({ status: "running" })

    runRepository.appendNodeStatus(runId, "n1", { status: "passed", statusCode: 200, variables: {} })
    broker.publish(runId, { kind: "node.status", runId, nodeId: "n1", status: "passed" })
    await tick()
    expect(notified.filter((u) => u === uri)).toHaveLength(2)
    expect((await readNodes())["n1"]).toEqual({ status: "passed", statusCode: 200 })
    await client.close()
  })

  it("does not notify a client about a run it did not subscribe to (isolation)", async () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const a = await seedRun()
    const b = await seedRun()

    const client = await connectClientWithBroker(broker)
    const notified: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (note) => {
      notified.push(note.params.uri)
    })
    await client.subscribeResource({ uri: runUri(a.workspaceId, a.runId) })

    broker.publish(b.runId, { kind: "run.started", runId: b.runId })
    await tick()
    expect(notified).toHaveLength(0)

    broker.publish(a.runId, { kind: "run.started", runId: a.runId })
    await tick()
    expect(notified).toEqual([runUri(a.workspaceId, a.runId)])
    await client.close()
  })

  it("stops notifying after unsubscribe and after the session closes (no listener leak)", async () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const { workspaceId, runId } = await seedRun()
    const uri = runUri(workspaceId, runId)

    const client = await connectClientWithBroker(broker)
    const notified: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (note) => {
      notified.push(note.params.uri)
    })
    await client.subscribeResource({ uri })
    await client.unsubscribeResource({ uri })

    broker.publish(runId, { kind: "run.started", runId })
    await tick()
    expect(notified).toHaveLength(0)

    // A fresh subscription then a session close must also detach the listener.
    const client2 = await connectClientWithBroker(broker)
    await client2.subscribeResource({ uri })
    await client2.close()
    // No throw and no delivery target — the broker fan-out stays clean.
    expect(() => broker.publish(runId, { kind: "run.finished", runId, status: "completed" })).not.toThrow()
  })
})

describe("MCP bridge — inherited secret masking holds across read/export tools", () => {
  const PLAINTEXT = "super-secret-value-1234"

  it("workflows_get, secrets_list and projects_export never surface the secret value", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    await dispatchOk("secrets", "set", {
      workspaceId: workspace.workspaceId,
      name: "TEST_KEY",
      scopeType: "workspace",
      scopeId: workspace.workspaceId,
      keyId: "k1",
      sealed: new TextEncoder().encode(PLAINTEXT),
    })
    const collection = await dispatchOk<{ collectionId: string }>("projects", "create", {
      workspaceId: workspace.workspaceId,
      name: "Col",
    })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "wf",
      collectionId: collection.collectionId,
      variables: { auth: "{{secrets.TEST_KEY}}" },
    })

    const client = await connectClient()
    const calls = [
      client.callTool({ name: "workflows_get", arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, view: "full" } }),
      client.callTool({ name: "secrets_list", arguments: { workspaceId: workspace.workspaceId, scopeType: "workspace", scopeId: workspace.workspaceId } }),
      client.callTool({ name: "projects_export", arguments: { workspaceId: workspace.workspaceId, projectId: collection.collectionId } }),
    ]
    for (const call of calls) {
      const text = textOf((await call) as { content: Array<{ type: string; text?: string }> })
      expect(text).not.toContain(PLAINTEXT)
    }
    await client.close()
  })
})

describe("MCP bridge — reuse primitives reach agents (presets, sub-workflows, inheritance)", () => {
  it("whitelists the nodePresets domain with the right intents and annotations", () => {
    const byName = new Map(MCP_TOOLS.map((spec) => [toolName(spec), spec]))
    expect(byName.get("nodePresets_list")).toMatchObject({
      domain: "nodePresets",
      action: "list",
      intent: "read",
    })
    expect(byName.get("nodePresets_create")).toMatchObject({ intent: "write" })
    expect(byName.get("nodePresets_update")).toMatchObject({ intent: "write", idempotent: true })
    expect(byName.get("nodePresets_delete")).toMatchObject({ intent: "write", destructive: true })
  })

  it("nodePresets_list returns the same body as the IPC dispatch it wraps", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const created = await dispatchOk<{ presetId: string }>("nodePresets", "create", {
      workspaceId: workspace.workspaceId,
      name: "Standard auth headers",
      nodeType: "http-request",
      config: { method: "GET", url: "https://api.example.test/ping" },
    })

    const client = await connectClient()
    const result = await client.callTool({
      name: "nodePresets_list",
      arguments: { workspaceId: workspace.workspaceId },
    })
    const viaTool = JSON.parse(textOf(result as { content: Array<{ type: string; text?: string }> }))
    const viaIpc = await dispatchOk("nodePresets", "list", { workspaceId: workspace.workspaceId })

    expect(viaTool).toEqual(viaIpc)
    expect(viaTool.items.map((p: { presetId: string }) => p.presetId)).toContain(created.presetId)
    await client.close()
  })

  it("redacts a preset's URL, body and header values on the way out, like any other MCP read", async () => {
    const LEAK = "opaque-header-value-that-must-not-cross-mcp"
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    await dispatchOk("nodePresets", "create", {
      workspaceId: workspace.workspaceId,
      name: "Promoted from a real request",
      nodeType: "http-request",
      config: {
        method: "POST",
        url: `https://api.example.test/login?token=${LEAK}`,
        headers: [{ key: "Authorization", value: `Bearer ${LEAK}` }],
        body: `{"password":"${LEAK}"}`,
      },
    })

    const client = await connectClient()
    const text = textOf(
      (await client.callTool({
        name: "nodePresets_list",
        arguments: { workspaceId: workspace.workspaceId },
      })) as { content: Array<{ type: string; text?: string }> },
    )

    expect(text).not.toContain(LEAK)
    // The catalogue itself still reaches the agent — only the values are gone.
    expect(text).toContain("Promoted from a real request")
    await client.close()
  })

  it("environments_create accepts a base environment and the read reports the link", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const base = await dispatchOk<{ environmentId: string }>("environments", "create", {
      workspaceId: workspace.workspaceId,
      name: "base",
      variables: { HOST: "api.base.test" },
    })

    const client = await connectClient()
    const created = JSON.parse(
      textOf(
        (await client.callTool({
          name: "environments_create",
          arguments: {
            workspaceId: workspace.workspaceId,
            name: "staging",
            baseEnvironmentId: base.environmentId,
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    )

    expect(created.baseEnvironmentId).toBe(base.environmentId)
    const read = JSON.parse(
      textOf(
        (await client.callTool({
          name: "environments_get",
          arguments: { workspaceId: workspace.workspaceId, environmentId: created.environmentId },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    )
    expect(read.baseEnvironmentId).toBe(base.environmentId)
    await client.close()
  })

  // Cross-workspace target rejection is covered in services.test.ts, which can
  // seed two real workspaces; this harness resolves a single local workspace.
  it("workflows_create accepts a Call Workflow node and workflows_patch refuses a self-call", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const target = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "Authenticate",
    })

    const client = await connectClient()
    const nodesFor = (targetWorkflowId: string) => [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      {
        nodeId: "call1",
        type: "workflow",
        position: { x: 120, y: 0 },
        config: {
          targetWorkflowId,
          inputMapping: { tenant: "{{variables.tenantId}}" },
          // `cartId` reads back literally; `token` is a secret-looking KEY, so
          // the bridge's blanket redaction rewrites its value on the way out.
          outputMapping: { cartId: "cartId", token: "accessToken" },
        },
      },
    ]

    // A graph write answers `{ result, diagnosis }` — see the fail-fast suite.
    const { result: created } = JSON.parse(
      textOf(
        (await client.callTool({
          name: "workflows_create",
          arguments: {
            workspaceId: workspace.workspaceId,
            name: "caller",
            nodes: nodesFor(target.workflowId),
          },
        })) as { content: Array<{ type: string; text?: string }> },
      ),
    )
    const readBack = JSON.parse(textOf(
      (await client.callTool({
        name: "workflows_get",
        arguments: { workspaceId: workspace.workspaceId, workflowId: created.workflowId, nodeIds: ["call1"] },
      })) as { content: Array<{ type: string; text?: string }> },
    )) as { nodes: Array<{ nodeId: string; config: Record<string, unknown> }> }
    const callNode = readBack.nodes.find((node) => node.nodeId === "call1")!
    expect(callNode.config.targetWorkflowId).toBe(target.workflowId)
    expect(callNode.config.inputMapping).toEqual({ tenant: "{{variables.tenantId}}" })
    expect(callNode.config.outputMapping).toEqual({ cartId: "cartId", token: "<SECRET>" })

    // Redaction is a read-time projection for the less-trusted MCP caller: the
    // stored mapping is intact, as the renderer's own (unredacted) read shows.
    const viaIpc = await dispatchOk<{ nodes: Array<{ nodeId: string; config?: Record<string, unknown> }> }>(
      "workflows",
      "get",
      { workspaceId: workspace.workspaceId, workflowId: created.workflowId },
    )
    expect(viaIpc.nodes.find((n) => n.nodeId === "call1")?.config?.["outputMapping"]).toEqual({
      cartId: "cartId",
      token: "accessToken",
    })

    const rejected = (await client.callTool({
      name: "workflows_patch",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: created.workflowId,
        upsertNodes: nodesFor(created.workflowId),
      },
    })) as { isError?: boolean; content: Array<{ type: string; text?: string }> }
    expect(rejected.isError).toBe(true)
    expect(textOf(rejected)).toContain("cannot call its own workflow")
    await client.close()
  })

  it("workflows_duplicate copies a graph with its credential-shaped values intact, which a read-then-create cannot", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const source = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "Checkout",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "map", type: "workflow", position: { x: 120, y: 0 }, config: { targetWorkflowId: null, outputMapping: { token: "accessToken" } } },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "map" }],
    })

    const client = await connectClient()
    const response = (await client.callTool({
      name: "workflows_duplicate",
      arguments: { workspaceId: workspace.workspaceId, workflowId: source.workflowId },
    })) as { isError?: boolean; content: Array<{ type: string; text?: string }> }
    expect(response.isError).not.toBe(true)
    const { result, diagnosis } = JSON.parse(textOf(response)) as {
      result: { workflowId: string; nodeCount: number; edgeCount: number }
      diagnosis: { status: string }
    }
    expect(result).toMatchObject({ nodeCount: 2, edgeCount: 1 })
    expect(result.workflowId).not.toBe(source.workflowId)
    expect(diagnosis.status).toBeDefined()

    // The copy holds the stored value, not the `<SECRET>` an MCP read shows.
    const stored = await dispatchOk<{ name: string; nodes: Array<{ nodeId: string; config?: Record<string, unknown> }> }>(
      "workflows",
      "get",
      { workspaceId: workspace.workspaceId, workflowId: result.workflowId },
    )
    expect(stored.name).toBe("Checkout (copy)")
    expect(stored.nodes.find((node) => node.nodeId === "map")?.config?.["outputMapping"]).toEqual({ token: "accessToken" })
    await client.close()
  })
})

describe("MCP prompts — /apiweave:e2e", () => {
  const textOfPrompt = (task?: string): string =>
    E2E_PROMPT.build(task === undefined ? {} : { task })
      .messages.map((m) => (m.content.type === "text" ? m.content.text : ""))
      .join("")

  it("names only tools the bridge publishes", () => {
    const published = new Set([...MCP_TOOLS.map(toolName), "server_info"])
    const named = [...textOfPrompt("x y").matchAll(/`([a-z]+_[a-zA-Z]+)`/g)].map((match) => match[1])
    expect(named.length).toBeGreaterThan(10)
    for (const name of named) expect(published, name).toContain(name)
  })

  it("asks what to test when nothing was typed, and never invents a task", () => {
    for (const blank of [undefined, "", "   "]) {
      const text = textOfPrompt(blank)
      expect(text).toContain("No task was typed")
      expect(text).not.toContain("The user asked")
    }
  })

  it("quotes a typed task, and flags a lone word as possibly cut short by the client", () => {
    const sentence = textOfPrompt("invoice create and list")
    expect(sentence).toContain("> invoice create and list")
    expect(sentence).not.toContain("only its first word")

    expect(textOfPrompt("invoice")).toContain("only its first word")
    // OpenCode 1.x sends `$1` and substitutes the full text into the output itself.
    expect(textOfPrompt("$1")).toContain("> $1")
    expect(textOfPrompt("$1")).not.toContain("only its first")
  })

  it("keeps the test-integrity and secret rules", () => {
    const text = textOfPrompt("x y")
    expect(text).toContain("Never loosen or delete an assertion")
    expect(text).toContain("{{secrets.NAME}}")
    expect(text).toContain("Do not write test scripts")
  })

  it("treats a page or user flow as a browser task and inspects the page first", () => {
    const text = textOfPrompt("log in and check the dashboard heading")
    expect(text).toContain("browser_inspect")
    expect(text).toContain("beforeNodeId")
    expect(text).toContain("{{env.BASE_URL}}")
    expect(text).toContain("{{secrets.NAME}}")
    expect(text).toContain("resume: { nodeId }")
  })

  it("is listed first and reads over an MCP client with its task", async () => {
    expect(MCP_PROMPTS[0]?.name).toBe("e2e")
    const client = await connectClient()
    const { prompts } = await client.listPrompts()
    expect(prompts.find((p) => p.name === "e2e")?.arguments).toEqual([
      expect.objectContaining({ name: "task", required: false }),
    ])
    const result = await client.getPrompt({ name: "e2e", arguments: { task: "pets crud" } })
    const text = result.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    expect(text).toContain("> pets crud")
    await client.close()
  })

  it.each(["claude-code", "opencode"])("keeps a whole unquoted sentence from %s, which sends one word per argument", async (name) => {
    const client = await connectClient(name)
    const { prompts } = await client.listPrompts()
    const slots = prompts.find((p) => p.name === "e2e")?.arguments ?? []
    const promptFor = async (typed: string): Promise<string> => {
      const words = typed.split(" ")
      const args = Object.fromEntries(slots.slice(0, words.length).map((slot, index) => [slot.name, words[index] ?? ""]))
      const result = await client.getPrompt({ name: "e2e", arguments: args })
      return result.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    }

    const sentence = "i need E2E testing to make sure the logic is correct. Find the kyra workflows and start testing."
    const text = await promptFor(sentence)
    expect(text).toContain(`> ${sentence}\n`)
    expect(text).not.toContain("may be only its first")

    expect(await promptFor(Array(slots.length + 1).fill("word").join(" "))).toContain("may be only its first 200 words")
    await client.close()
  })
})

describe("MCP prompts — agent-mediated assertion authoring (no embedded LLM)", () => {
  it("ships the e2e and author_assertions prompts, the latter with canonical guidance", () => {
    expect(MCP_PROMPTS.map((p) => p.name)).toEqual(["e2e", "author_assertions"])
    const { messages } = AUTHOR_ASSERTIONS_PROMPT.build({})
    const text = messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    // Canonical sources + operators are pulled from the shared enums — assert a few hold.
    for (const source of ["prev", "variables", "status", "cookies", "headers"]) {
      expect(text).toContain(source)
    }
    for (const operator of ["equals", "exists", "count", "gte"]) {
      expect(text).toContain(operator)
    }
    // The flow: validate → approve → apply, plus the secret-literal safety rule.
    expect(text).toContain("assertion_validate")
    expect(text).toContain("assertion_apply")
    expect(text).toContain("expectedRevision")
    expect(text).toContain("{{secrets.NAME}}")
    expect(text).toContain("approval")
  })

  it("weaves supplied context but embeds none by default", () => {
    const bare = AUTHOR_ASSERTIONS_PROMPT.build({})
    const bareText = bare.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    expect(bareText).not.toContain("workspaceId: ")
    expect(bareText).toContain("No workflow/run context was supplied")

    const withCtx = AUTHOR_ASSERTIONS_PROMPT.build({ workspaceId: "ws-1", workflowId: "wf-2", runId: "run-3" })
    const ctxText = withCtx.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    expect(ctxText).toContain("workspaceId: ws-1")
    expect(ctxText).toContain("workflowId: wf-2")
    expect(ctxText).toContain("runId: run-3")
  })

  it("discovers and reads the prompt over an in-memory MCP client", async () => {
    const client = await connectClient()
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toContain("author_assertions")

    const result = await client.getPrompt({ name: "author_assertions", arguments: { workflowId: "wf-42" } })
    const text = result.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).join("")
    expect(text).toContain("workflowId: wf-42")
    expect(text).toContain("assertion_validate")
    await client.close()
  })

  it("an agent following the prompt validates then revision-applies over the same client", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string; rev: number }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "prompt-driven authoring",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 }, config: {} },
        { nodeId: "request", type: "http-request", position: { x: 100, y: 0 }, config: {} },
        { nodeId: "assert", type: "assertion", position: { x: 200, y: 0 }, config: { assertions: [] } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "request" },
        { edgeId: "e2", source: "request", target: "assert" },
      ],
    })

    const client = await connectClient()
    // Step 1: the client fetches the prompt (the natural-language steering text).
    await client.getPrompt({
      name: "author_assertions",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, assertionNodeId: "assert" },
    })

    // Step 2: validate the translated rules before mutating anything.
    const rules = [{ source: "status", path: "", operator: "equals", expectedValue: 200 }]
    const validated = await client.callTool({
      name: "assertion_validate",
      arguments: { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId, sourceNodeId: "request", rules },
    })
    const validation = JSON.parse(textOf(validated as { content: Array<{ type: string; text?: string }> })) as {
      valid: boolean
    }
    expect(validation.valid).toBe(true)

    // Step 3: apply under the current revision.
    const applied = await client.callTool({
      name: "assertion_apply",
      arguments: {
        workspaceId: workspace.workspaceId,
        workflowId: workflow.workflowId,
        expectedRevision: workflow.rev,
        assertionNodeId: "assert",
        mode: "append",
        rules,
      },
    })
    expect((applied as { isError?: boolean }).isError).toBeFalsy()
    const persisted = await dispatchOk<{ nodes: Array<{ nodeId: string; config?: { assertions?: unknown[] } }> }>(
      "workflows",
      "get",
      { workspaceId: workspace.workspaceId, workflowId: workflow.workflowId },
    )
    expect(persisted.nodes.find((n) => n.nodeId === "assert")?.config?.assertions).toEqual(rules)
    await client.close()
  })
})

describe("McpHost — loopback bind, bearer auth, port fallback", () => {
  let host: McpHost | null = null
  const tokenPath = join(tmpdir(), `apiweave-mcp-token-${process.pid}.json`)

  afterEach(async () => {
    if (host) await host.stop()
    host = null
    try {
      rmSync(tokenPath)
    } catch {
      /* ignore */
    }
  })

  async function request(
    port: number,
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    const payload = body === undefined ? "" : JSON.stringify(body)
    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          path,
          method,
          // Streamable HTTP requires the client to accept both JSON and the SSE type.
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on("data", (c: Buffer) => chunks.push(c))
          res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }))
        },
      )
      req.on("error", reject)
      req.end(payload)
    })
  }

  function post(port: number, headers: Record<string, string>, body: unknown): Promise<{ status: number; text: string }> {
    return request(port, "POST", "/mcp", headers, body)
  }

  const listBody = { jsonrpc: "2.0", method: "tools/list", id: 1 }

  it("rejects missing and wrong tokens, accepts the correct one", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const { token, port } = await host.start()

    expect((await post(port, {}, listBody)).status).toBe(401)
    expect((await post(port, { authorization: "Bearer wrong" }, listBody)).status).toBe(401)

    const ok = await post(port, { authorization: `Bearer ${token}` }, listBody)
    expect(ok.status).toBe(200)
    expect(ok.text).toContain("workflows_search")
  })

  it("rejects hostile browser origins and accepts native or loopback callers", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const { token, port } = await host.start()
    const authorization = `Bearer ${token}`

    expect((await post(port, { authorization, origin: "https://attacker.example" }, listBody)).status).toBe(403)
    expect((await post(port, { authorization, origin: "null" }, listBody)).status).toBe(403)
    expect((await post(port, { authorization, origin: "app://local" }, listBody)).status).toBe(200)
    expect((await post(port, { authorization, origin: `http://127.0.0.1:${port}` }, listBody)).status).toBe(200)
    expect((await post(port, { authorization }, listBody)).status).toBe(200)
  })

  it("regenerates the token: the old one stops working, the new one is persisted", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const { token: oldToken, port } = await host.start()
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }
    expect((await post(port, { authorization: `Bearer ${oldToken}` }, init)).status).toBe(200)
    expect(host.getSessionCount()).toBe(1)

    const { token: newToken } = await host.regenerateToken()

    expect(newToken).not.toBe(oldToken)
    expect(host.getConfig()?.token).toBe(newToken)
    expect(JSON.parse(readFileSync(tokenPath, "utf8"))).toEqual({ token: newToken, port })
    // Sessions opened with the old token are closed, not left streaming.
    expect(host.getSessionCount()).toBe(0)
    expect((await post(port, { authorization: `Bearer ${oldToken}` }, listBody)).status).toBe(401)
    expect((await post(port, { authorization: `Bearer ${newToken}` }, listBody)).status).toBe(200)
  })

  it("rejects a Host that is not this loopback listener (DNS rebinding)", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const { token, port } = await host.start()
    const authorization = `Bearer ${token}`

    expect((await post(port, { authorization, host: `attacker.example:${port}` }, listBody)).status).toBe(403)
    expect((await post(port, { authorization, host: "127.0.0.1" }, listBody)).status).toBe(403)
    expect((await post(port, { authorization, host: `127.0.0.1:${port + 1}` }, listBody)).status).toBe(403)
    expect((await post(port, { authorization, host: `localhost:${port}` }, listBody)).status).toBe(200)
    expect((await post(port, { authorization, host: `127.0.0.1:${port}` }, listBody)).status).toBe(200)
  })

  it("returns bounded errors for wrong paths, methods and declared oversized bodies", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, maxBodyBytes: 32 })
    const { token, port } = await host.start()
    const authorization = `Bearer ${token}`

    expect((await request(port, "POST", "/wrong", { authorization }, listBody)).status).toBe(404)
    expect((await request(port, "GET", "/mcp", {}, undefined)).status).toBe(401)
    // GET/DELETE without an established session are bad requests (no session to drive).
    expect((await request(port, "GET", "/mcp", { authorization }, undefined)).status).toBe(400)
    expect((await request(port, "DELETE", "/mcp", { authorization }, undefined)).status).toBe(400)
    // A truly unsupported method is still 405.
    expect((await request(port, "PUT", "/mcp", { authorization }, listBody)).status).toBe(405)
    expect((await post(port, { authorization }, { payload: "x".repeat(64) })).status).toBe(413)
  })

  it("binds 127.0.0.1 only and persists { token, port }", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const info = await host.start()
    const config = host.getConfig()
    expect(config?.url).toBe(`http://127.0.0.1:${info.port}/mcp`)
    const saved = JSON.parse(readFileSync(tokenPath, "utf8"))
    expect(saved).toMatchObject({ token: info.token, port: info.port })
  })

  it("falls back to an ephemeral port when the preferred port is taken", async () => {
    // Occupy a port, then ask the host to prefer it → it must bind elsewhere, not fail.
    const squatter = http.createServer()
    const squatterPort = await new Promise<number>((resolve) => {
      squatter.listen(0, "127.0.0.1", () => resolve((squatter.address() as { port: number }).port))
    })

    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: squatterPort })
    const info = await host.start()
    expect(info.port).not.toBe(squatterPort)
    expect(info.port).toBeGreaterThan(0)

    const ok = await post(info.port, { authorization: `Bearer ${info.token}` }, listBody)
    expect(ok.status).toBe(200)

    await new Promise<void>((resolve) => squatter.close(() => resolve()))
  })

  it("concurrent start() calls bind exactly one server and agree on the port", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const [a, b, c] = await Promise.all([host.start(), host.start(), host.start()])
    expect(a.port).toBe(b.port)
    expect(b.port).toBe(c.port)

    // Only one server is actually listening: stop() must close it, and a
    // post-stop request must fail to connect rather than reach an orphan.
    await host.stop()
    await expect(post(a.port, { authorization: `Bearer ${a.token}` }, listBody)).rejects.toThrow()
  })

  it("a stop() racing an in-flight start() leaves no orphaned listener", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0 })
    const [info] = await Promise.all([host.start(), host.stop()])

    expect(host.isRunning()).toBe(false)
    await expect(post(info.port, { authorization: `Bearer ${info.token}` }, listBody)).rejects.toThrow()
  })
})

describe("McpHost — stateful sessions and live run subscriptions over HTTP", () => {
  let host: McpHost | null = null
  let broker: RunEventBroker
  const tokenPath = join(tmpdir(), `apiweave-mcp-session-${process.pid}.json`)
  const clients: Client[] = []

  beforeEach(() => {
    broker = new RunEventBroker({ now: () => "2026-07-27T00:00:00.000Z" })
  })

  afterEach(async () => {
    for (const c of clients.splice(0)) {
      try {
        await c.close()
      } catch {
        /* ignore */
      }
    }
    if (host) await host.stop()
    host = null
    try {
      rmSync(tokenPath)
    } catch {
      /* ignore */
    }
  })

  async function connectHttp(port: number, token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    })
    const client = new Client({ name: "http-client", version: "1.0.0" })
    await client.connect(transport)
    clients.push(client)
    return client
  }

  async function seedRun(): Promise<{ workspaceId: string; runId: string }> {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const workflow = await dispatchOk<{ workflowId: string }>("workflows", "create", {
      workspaceId: workspace.workspaceId,
      name: "http-subscribed",
    })
    const run = runRepository.create({ workspaceId: workspace.workspaceId, workflowId: workflow.workflowId })
    return { workspaceId: workspace.workspaceId, runId: run.runId }
  }

  it("initializes a session and lists tools over the retained transport", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, broker })
    const { token, port } = await host.start()

    const client = await connectHttp(port, token)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toContain("workflows_search")
    expect(host.getSessionCount()).toBe(1)
  })

  it("gives two clients isolated sessions", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, broker })
    const { token, port } = await host.start()

    const a = await connectHttp(port, token)
    const b = await connectHttp(port, token)
    const idA = (a.transport as StreamableHTTPClientTransport).sessionId
    const idB = (b.transport as StreamableHTTPClientTransport).sessionId
    expect(idA).toBeDefined()
    expect(idB).toBeDefined()
    expect(idA).not.toBe(idB)
    expect(host.getSessionCount()).toBe(2)
  })

  it("delivers resource-updated notifications only to a subscribed session", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, broker })
    const { token, port } = await host.start()
    const { workspaceId, runId } = await seedRun()
    const uri = `apiweave://workspaces/${workspaceId}/runs/${runId}`

    const client = await connectHttp(port, token)
    const notified: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (note) => {
      notified.push(note.params.uri)
    })
    await client.subscribeResource({ uri })

    broker.publish(runId, { kind: "run.started", runId })
    broker.publish(runId, { kind: "run.finished", runId, status: "completed" })

    // The notification rides the GET SSE stream, which the client transport opens
    // without awaiting it, and the server silently drops what is published before
    // that stream is registered; McpHost has no event store, so nothing is replayed.
    // The first publish can therefore be lost for good, so the test waits for *an*
    // arrival and re-publishes run.started on each poll (never run.finished: the
    // broker dedupes terminal events, so a repeat would dispatch nothing). The loop
    // exits on arrival, so the budget only bounds a hang.
    for (let i = 0; i < 250 && notified.length < 1; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (notified.length < 1) broker.publish(runId, { kind: "run.started", runId })
    }
    expect(notified).toContain(uri)

    const read = await client.readResource({ uri })
    const snapshot = JSON.parse((read.contents[0] as { text: string }).text) as { latestSequence: number }
    expect(snapshot.latestSequence).toBe(broker.getLatestSequence(runId))
  }, POLL_TEST_TIMEOUT_MS)

  it("removes a session on DELETE (terminateSession) with no leaked listener", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, broker })
    const { token, port } = await host.start()
    const { workspaceId, runId } = await seedRun()

    const client = await connectHttp(port, token)
    await client.subscribeResource({ uri: `apiweave://workspaces/${workspaceId}/runs/${runId}` })
    expect(host.getSessionCount()).toBe(1)

    await (client.transport as StreamableHTTPClientTransport).terminateSession()
    for (let i = 0; i < 250 && host.getSessionCount() > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(host.getSessionCount()).toBe(0)
    // Broker fan-out stays clean after the subscribing session is gone (its
    // resource-subscription listener was detached on session close).
    expect(() => broker.publish(runId, { kind: "run.finished", runId, status: "completed" })).not.toThrow()
  }, POLL_TEST_TIMEOUT_MS)

  it("evicts an idle session after the idle timeout", async () => {
    host = new McpHost({
      router,
      tokenFilePath: tokenPath,
      version: "test",
      preferredPort: 0,
      broker,
      idleTimeoutMs: 80,
    })
    const { token, port } = await host.start()
    await connectHttp(port, token)
    expect(host.getSessionCount()).toBe(1)

    for (let i = 0; i < 250 && host.getSessionCount() > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(host.getSessionCount()).toBe(0)
  }, POLL_TEST_TIMEOUT_MS)

  it("rejects a new session past the max-sessions limit", async () => {
    host = new McpHost({ router, tokenFilePath: tokenPath, version: "test", preferredPort: 0, broker, maxSessions: 1 })
    const { token, port } = await host.start()

    await connectHttp(port, token)
    expect(host.getSessionCount()).toBe(1)
    await expect(connectHttp(port, token)).rejects.toThrow()
  })
})
describe("MCP writes announce themselves — the renderer's only notice", () => {
  it("publishes one event per write, with the workspace the call named", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    agentWrites = []

    await client.callTool({
      name: "environments_create",
      arguments: { workspaceId: workspace.workspaceId, name: "staging" },
    })
    await client.callTool({
      name: "nodePresets_create",
      arguments: {
        workspaceId: workspace.workspaceId,
        name: "auth header",
        nodeType: "http-request",
        config: {},
      },
    })

    expect(agentWrites).toEqual([
      { domain: "environments", action: "create", workspaceId: workspace.workspaceId },
      { domain: "nodePresets", action: "create", workspaceId: workspace.workspaceId },
    ])
    await client.close()
  })

  it("says nothing for reads, or for a write that failed", async () => {
    const workspace = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Acme" })
    const client = await connectClient()
    agentWrites = []

    await client.callTool({ name: "workflows_search", arguments: { workspaceId: workspace.workspaceId } })
    await client.callTool({ name: "environments_delete", arguments: { workspaceId: workspace.workspaceId, environmentId: "nope" } })

    expect(agentWrites).toEqual([])
    await client.close()
  })

  it("names the workspace an agent created, so the app can offer it a repository", async () => {
    const client = await connectClient()
    agentWrites = []

    const result = await client.callTool({ name: "workspaces_create", arguments: { name: "Fresh" } })
    const created = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}") as { workspaceId?: string }

    expect(agentWrites).toEqual([{ domain: "workspaces", action: "create", workspaceId: created.workspaceId }])
    expect(created.workspaceId).toEqual(expect.any(String))
    await client.close()
  })

  it("creates a new workspace beside the personal one, rather than handing the personal one back", async () => {
    const personal = await dispatchOk<{ workspaceId: string }>("workspaces", "create", { name: "Personal", slug: "personal", isPersonal: true })
    const client = await connectClient()

    const result = await client.callTool({ name: "workspaces_create", arguments: { name: "Browser checks" } })
    const created = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}") as { workspaceId?: string; isPersonal?: boolean; slug?: string }

    expect(created.workspaceId).toBeDefined()
    expect(created.workspaceId).not.toBe(personal.workspaceId)
    expect(created).toMatchObject({ slug: "browser-checks", isPersonal: false })
    await client.close()
  })
})
