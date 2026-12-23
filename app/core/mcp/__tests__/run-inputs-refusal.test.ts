import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ScopeResolver } from "../../services/scope_resolver"
import { WorkspaceService } from "../../services/workspace_service"
import { CollectionService } from "../../services/collection_service"
import { WorkflowService } from "../../services/workflow_service"
import { WorkflowAnalysisService } from "../../services/workflow_analysis_service"
import { AssertionAuthoringService } from "../../services/assertion_authoring_service"
import { EnvironmentService } from "../../services/environment_service"
import { NodePresetService } from "../../services/node_preset_service"
import { SecretService, type SecretUpsert, type SecretWriteStore } from "../../services/secret_service"
import { ProjectExportService } from "../../services/project_export_service"
import { ImportService } from "../../services/import_service"
import type { SecretMetadata } from "../../secrets/scoped_secret_resolver"
import { RunService, type RunInputGate, type RunTrigger } from "../../services/run_service"
import { RunInputChecker, secretStateOf } from "../../services/run_input_check"
import { IpcRouter } from "../../ipc/router"
import { registerAllHandlers, type HandlerDeps } from "../../ipc/handlers"
import { RunEventBroker } from "../../runner/run_event_broker"
import { createMcpServer } from "../server"

/**
 * A run refused for missing values, as an agent receives it over MCP: through
 * the router with redaction on and the MCP error projection, which keeps the
 * message and drops the refusal's details. The message must name what is
 * missing and must never carry a value — not of a secret that is set, not of
 * an environment variable.
 */

const SECRET_VALUE = "sup3r-s3cret-PRESENT-value"
const BASE_URL_VALUE = "https://base-url-value.example.invalid"
const WHITESPACE_VALUE = " \t  "

let db: InitializedDatabase
let router: IpcRouter
let broker: RunEventBroker
let workspaceId: string
let environmentId: string
let workflowId: string
let refused: ReturnType<typeof vi.fn<RunInputGate["refused"]>>
let enqueue: ReturnType<typeof vi.fn<RunTrigger["enqueue"]>>

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  const workspaces = new WorkspaceRepository(db.kvStore)
  const workflows = new WorkflowRepository(db.kvStore)
  const environments = new EnvironmentRepository(db.kvStore)
  workspaceId = workspaces.create({ name: "w", slug: "w" }).workspaceId
  environmentId = environments.create({
    workspaceId,
    name: "Dev",
    variables: { BASE_URL: BASE_URL_VALUE, PADDED: WHITESPACE_VALUE, NULLED: null },
  }).environmentId
  workflowId = workflows.create({
    workspaceId,
    name: "Login",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      {
        nodeId: "a",
        type: "http-request",
        position: { x: 0, y: 0 },
        config: {
          url: "{{env.BASE_URL}}/{{env.PADDED}}/{{env.NULLED}}/{{env.ABSENT}}",
          headers: { a: "{{secrets.PRESENT}}", b: "{{secrets.BLANK_SECRET}}", c: "{{secrets.MISSING_SECRET}}" },
        },
      },
    ] as never,
    edges: [],
    selectedEnvironmentId: environmentId,
  }).workflowId

  // Plaintext by `name@scopeId`, opened the way main opens it and turned into a state by the same function.
  const plaintext = new Map([[`PRESENT@${workspaceId}`, SECRET_VALUE], [`BLANK_SECRET@${environmentId}`, "   "]])
  const checker = new RunInputChecker({
    workflows,
    environments,
    secretState: async (name, chain) => {
      const scopes = [["environment", chain.environmentId], ["workspace", chain.workspaceId]] as const
      for (const [scopeType, id] of scopes) {
        const value = id === undefined ? undefined : plaintext.get(`${name}@${id}`)
        if (value !== undefined) return secretStateOf({ plaintext: value, scopeType })
      }
      return secretStateOf({ plaintext: null, scopeType: null })
    },
  })
  refused = vi.fn<RunInputGate["refused"]>()
  enqueue = vi.fn<RunTrigger["enqueue"]>(() => "run-1")
  const gate: RunInputGate = { check: (ws, wf, env) => checker.check(ws, wf, env), refused }
  const trigger = { enqueue, cancel: () => false } as unknown as RunTrigger
  broker = new RunEventBroker({ now: () => new Date().toISOString() })
  const scope = new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true })
  const collections = new CollectionRepository(db.kvStore)
  const workflowService = new WorkflowService(workflows, scope, collections, environments)
  const runService = new RunService(new RunRepository(db.kvStore), scope, trigger, broker, gate)
  const secretStore = new NoSecretStore()
  // Every handler, because the MCP server publishes the whole whitelist; only `runs` is exercised.
  const deps: HandlerDeps = {
    workspaces: new WorkspaceService(workspaces, workflows, scope),
    collections: new CollectionService(collections, workflows, scope),
    workflows: workflowService,
    workflowAnalysis: new WorkflowAnalysisService(workflowService, runService),
    assertionAuthoring: new AssertionAuthoringService(workflowService, runService),
    environments: new EnvironmentService(environments, scope),
    nodePresets: new NodePresetService(new NodePresetRepository(db.kvStore), scope),
    runs: runService,
    secrets: new SecretService(secretStore, scope, environments, new Uint8Array(32)),
    projects: new ProjectExportService(collections, workflows, environments, scope, secretStore, () => "2026-01-01T00:00:00.000Z"),
    imports: new ImportService(workflows, environments, collections, scope),
  }
  router = new IpcRouter()
  registerAllHandlers(router, deps)
})

/** No secret is stored where the handlers look: the check reads its own map above. */
class NoSecretStore implements SecretWriteStore {
  put(input: SecretUpsert): SecretMetadata {
    return { secretId: "s", name: input.name, scopeType: input.scopeType, scopeId: input.scopeId, keyId: input.keyId, createdAt: "", updatedAt: "" }
  }
  remove(): boolean {
    return false
  }
  listByScope(): SecretMetadata[] {
    return []
  }
  getByScopeAndName(): SecretMetadata | null {
    return null
  }
}

afterEach(() => db.close())

async function callTool(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const server = createMcpServer(router, "test", broker)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport as never)
  const client = new Client({ name: "test-agent", version: "1.0.0" })
  await client.connect(clientTransport as never)
  try {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }> }
    return { isError: result.isError === true, text: result.content.map((part) => part.text ?? "").join("") }
  } finally {
    await client.close()
  }
}

describe("an agent's refused run over MCP", () => {
  it("names each missing variable and secret, and carries no value", async () => {
    const { isError, text } = await callTool("runs_create", { workspaceId, workflowId })

    expect(isError).toBe(true)
    expect(text).toContain("validation")
    expect(text).toContain("Nothing was sent")
    for (const name of ["{{env.NULLED}}", "{{env.ABSENT}}", "{{secrets.BLANK_SECRET}} (empty)", "{{secrets.MISSING_SECRET}}"]) {
      expect(text).toContain(name)
    }
    // Set values are not named: an empty-but-set string is sent as written.
    for (const name of ["{{env.BASE_URL}}", "{{env.PADDED}}", "{{secrets.PRESENT}}"]) {
      expect(text).not.toContain(name)
    }
    for (const value of [SECRET_VALUE, BASE_URL_VALUE, JSON.stringify(WHITESPACE_VALUE).slice(1, -1)]) {
      expect(text).not.toContain(value)
    }
    // The refusal's details (the renderer's copy) stay off the wire.
    expect(text).not.toContain("usedBy")
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ target: { kind: "workflow", name: "Login" } }), expect.any(String))
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("names the environment a run asked for that does not exist", async () => {
    const { isError, text } = await callTool("runs_create", { workspaceId, workflowId, selectedEnvironmentId: "env-gone" })

    expect(isError).toBe(true)
    expect(text).toContain("not_found")
    expect(text).toContain("environment env-gone not found")
    expect(refused).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })
})
