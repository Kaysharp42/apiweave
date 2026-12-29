import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentDefinition } from "@shared/types/AgentDefinition"
import type { PtyLauncher } from "../../agents/pty_launcher"
import type { PtySpawnRequest } from "../../agents/pty_protocol"
import { initDatabase, type InitializedDatabase } from "../../db"
import { AgentRepository, CollectionRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { mcpEntries, type AgentRun, type McpEntries } from "../../agents/mcp_ask"
import type { LauncherLookup, OwnEntry } from "../../agents/mcp_wiring"
import { launchInExternalTerminal } from "../../agents/external_terminal"
import { AgentService, type AgentEnvironment } from "../agent_service"
import { ScopeResolver } from "../scope_resolver"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let collections: CollectionRepository
let agentRepository: AgentRepository
let service: AgentService
let pickDirectory: ReturnType<typeof vi.fn>
let pty: FakePtyLauncher
let tempDir: string
let agentFilesDir: string

// No terminal is opened by a test; what it would have been given is read instead.
vi.mock("../../agents/external_terminal", async (original) => ({
  ...(await original<typeof import("../../agents/external_terminal")>()),
  launchInExternalTerminal: vi.fn(async () => undefined),
}))

/**
 * Stands in for `AgentProcessManager`. Records what it was asked to spawn,
 * because the argv and cwd handed to a PTY are the whole contract between the
 * service and a real process — everything else about an embedded launch is the
 * host's business.
 */
class FakePtyLauncher implements PtyLauncher {
  public readonly spawned: PtySpawnRequest[] = []
  public readonly writes: { readonly sessionId: string; readonly data: string }[] = []
  public readonly resizes: { readonly sessionId: string; readonly cols: number; readonly rows: number }[] = []
  public readonly killed: string[] = []
  public readonly paused: { readonly sessionId: string; readonly paused: boolean }[] = []
  public nextPid = 4242
  public failWith: string | null = null
  public live = true

  start = (request: PtySpawnRequest): Promise<number> => {
    this.spawned.push(request)
    return this.failWith === null ? Promise.resolve(this.nextPid) : Promise.reject(new Error(this.failWith))
  }
  write = (sessionId: string, data: string): void => void this.writes.push({ sessionId, data })
  resize = (sessionId: string, cols: number, rows: number): void => void this.resizes.push({ sessionId, cols, rows })
  setPaused = (sessionId: string, paused: boolean): void => void this.paused.push({ sessionId, paused })
  kill = (sessionId: string): void => void this.killed.push(sessionId)
  canAttach = (): boolean => this.live
}

/**
 * An agent definition whose `detectCmd` is guaranteed to resolve on every
 * platform CI runs on: the Node binary already running the test. What is being
 * exercised is the service's composition, not PATH lookup — that has its own
 * tests against a purpose-built stub in `core/agents/__tests__`.
 */
function realExecutableAgent(): AgentDefinition {
  return {
    ...CUSTOM_AGENT,
    agentKey: "stub-runner",
    name: "Stub Runner",
    detectCmd: process.execPath,
    argv: ["--version"],
  }
}

const CUSTOM_AGENT: AgentDefinition = {
  agentKey: "my-agent",
  name: "My Agent",
  detectCmd: "my-agent",
  argv: ["chat"],
  expectedProcess: "my-agent",
  env: {},
  promptMode: "flag",
  promptFlag: "--prompt",
  mcpConfigArgs: ["--mcp-config", "{path}"],
  unsupportedPlatforms: [],
  installUrl: null,
}

/** The bridge URL a launched agent is given: the session is its id to the branch guard. */
const SESSION_URL = expect.stringMatching(/^http:\/\/127\.0\.0\.1:47271\/mcp\?client=[0-9A-Z]{26}$/)

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  agentRepository = new AgentRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: () => false,
  })
  seedCounter = 0
  pickDirectory = vi.fn()
  pty = new FakePtyLauncher()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-agent-cwd-"))
  agentFilesDir = path.join(tempDir, "agent-files")
  const environment: AgentEnvironment = {
    pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
    getMcpConfig: () => null,
    codeFolder: (workspaceId) => workspaces.getCodeFolder(workspaceId),
    agentFilesDir,
    pty,
  }
  service = new AgentService(
    agentRepository,
    workflows,
    collections,
    scopeResolver,
    environment,
  )
})

afterEach(() => {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

let seedCounter = 0

function seed() {
  seedCounter += 1
  const workspaceId = workspaces.create({ name: `Local ${seedCounter}`, slug: `local-${seedCounter}` }).workspaceId
  const collection = collections.create({ workspaceId, name: "Shop API" })
  const workflow = workflows.create({
    workspaceId,
    name: "Checkout",
    collectionId: collection.collectionId,
  })
  return { workspaceId, projectId: collection.collectionId, workflowId: workflow.workflowId }
}

describe("AgentService — roster", () => {
  it("returns the built-in roster with the default marked", async () => {
    const { workspaceId } = seed()
    const roster = await service.listRoster(workspaceId)

    expect(roster.map((entry) => entry.definition.agentKey)).toContain("claude")
    expect(roster.filter((entry) => entry.isDefault)).toHaveLength(1)
    expect(roster.find((entry) => entry.isDefault)?.definition.agentKey).toBe("claude")
    // Every row carries a resolved state, never an unanswered "maybe".
    for (const entry of roster) {
      expect(["not-found", "ready", "broken", "unsupported"]).toContain(entry.availability.state)
    }
  })

  it("adds a custom agent and reports it as deletable", async () => {
    const { workspaceId } = seed()
    const saved = await service.saveCustomAgent(workspaceId, CUSTOM_AGENT)

    expect(saved.isCustom).toBe(true)
    expect(saved.definition.promptFlag).toBe("--prompt")

    const roster = await service.listRoster(workspaceId)
    const entry = roster.find((row) => row.definition.agentKey === "my-agent")
    // The behavioural half survives the round trip through `options_json`.
    expect(entry?.definition.promptMode).toBe("flag")
    expect(entry?.definition.mcpConfigArgs).toEqual(["--mcp-config", "{path}"])
  })

  /**
   * The override path, reachable at last. `saveCustomAgent` is the only writer
   * of a stored row, so an earlier guard that refused a built-in key whose row
   * did not already exist refused every built-in key there could ever be — and
   * with it the `is_custom` flag, migration 015's stated purpose, and any way
   * for a user whose `claude` lives behind a wrapper script to say so.
   */
  it("saves a built-in key as an override of the shipped definition", async () => {
    const { workspaceId } = seed()
    const saved = await service.saveCustomAgent(workspaceId, {
      ...CUSTOM_AGENT,
      agentKey: "claude",
      name: "Claude (wrapper)",
      detectCmd: "claude-wrapper",
    })

    // Not user-created: removing it reverts rather than deletes, and the roster
    // shows a different control for each.
    expect(saved.isCustom).toBe(false)
    expect(saved.isOverridden).toBe(true)

    const roster = await service.listRoster(workspaceId)
    const claude = roster.find((entry) => entry.definition.agentKey === "claude")
    expect(claude?.definition.detectCmd).toBe("claude-wrapper")
    // Overriding must not duplicate the row it replaced.
    expect(roster.filter((entry) => entry.definition.agentKey === "claude")).toHaveLength(1)
  })

  /** A built-in nobody has edited has no stored row, and nothing to reset. */
  it("does not call an untouched built-in overridden", async () => {
    const { workspaceId } = seed()
    const roster = await service.listRoster(workspaceId)
    const claude = roster.find((entry) => entry.definition.agentKey === "claude")

    expect(claude?.isOverridden).toBe(false)
    expect(claude?.isCustom).toBe(false)
  })

  /** A custom agent's stored row *is* its definition — there is nothing under it. */
  it("does not call a custom agent overridden", async () => {
    const { workspaceId } = seed()
    const saved = await service.saveCustomAgent(workspaceId, CUSTOM_AGENT)

    expect(saved.isCustom).toBe(true)
    expect(saved.isOverridden).toBe(false)
  })

  it("rejects a default agent that is not in the roster", async () => {
    const { workspaceId } = seed()
    await expect(service.setDefaultAgentKey(workspaceId, "nope")).rejects.toThrow(/not found/)
  })

  /**
   * The default lives in `app_settings` with no FK to the definition it names,
   * so deleting the agent it points at used to leave the roster with no default
   * marked at all — and `getDefaultAgentKey` reporting a key nothing can launch.
   */
  it("clears the stored default when the agent it named is deleted", async () => {
    const { workspaceId } = seed()
    await service.saveCustomAgent(workspaceId, CUSTOM_AGENT)
    await service.setDefaultAgentKey(workspaceId, "my-agent")

    await service.deleteCustomAgent(workspaceId, "my-agent")

    await expect(service.getDefaultAgentKey(workspaceId)).resolves.toBe("claude")
    const roster = await service.listRoster(workspaceId)
    expect(roster.filter((entry) => entry.isDefault)).toHaveLength(1)
  })

  it("leaves another agent's default alone when a custom agent is deleted", async () => {
    const { workspaceId } = seed()
    await service.saveCustomAgent(workspaceId, CUSTOM_AGENT)
    await service.setDefaultAgentKey(workspaceId, "codex")

    await service.deleteCustomAgent(workspaceId, "my-agent")

    await expect(service.getDefaultAgentKey(workspaceId)).resolves.toBe("codex")
  })

  /**
   * The other half of the override: an edit the user can make and never undo is
   * how a wrong `detectCmd` becomes permanent. Removing the stored row uncovers
   * the definition APIWeave ships rather than taking the agent off the roster.
   */
  it("resets a built-in to the shipped definition instead of removing it", async () => {
    const { workspaceId } = seed()
    const shipped = (await service.listRoster(workspaceId)).find(
      (entry) => entry.definition.agentKey === "claude",
    )?.definition.detectCmd
    await service.saveCustomAgent(workspaceId, {
      ...CUSTOM_AGENT,
      agentKey: "claude",
      detectCmd: "claude-wrapper",
    })

    await service.deleteCustomAgent(workspaceId, "claude")

    const roster = await service.listRoster(workspaceId)
    const claude = roster.find((entry) => entry.definition.agentKey === "claude")
    expect(claude?.definition.detectCmd).toBe(shipped)
    expect(claude?.isOverridden).toBe(false)
    // `listRoster` probes installed CLIs; the spawn sits near the 5s default and
    // tips over it under the full-suite load.
  }, 15_000)

  /**
   * The default is cleared when the key it names leaves the roster — which a
   * reset does not do. Clearing it there would silently move the user's chosen
   * agent back to `claude` because they undid an edit.
   */
  it("keeps a built-in as the default after its override is reset", async () => {
    const { workspaceId } = seed()
    await service.saveCustomAgent(workspaceId, {
      ...CUSTOM_AGENT,
      agentKey: "codex",
      detectCmd: "codex-wrapper",
    })
    await service.setDefaultAgentKey(workspaceId, "codex")

    await service.deleteCustomAgent(workspaceId, "codex")

    await expect(service.getDefaultAgentKey(workspaceId)).resolves.toBe("codex")
  })

  /**
   * The cache is invalidated on save and delete, but those are not the only
   * ways the definition list changes — a row written straight through the
   * repository, or a built-in added by an app update, lands inside a warm TTL.
   * The miss used to fall through to a hardcoded `not-found`, telling the user
   * an agent they have installed is not installed.
   */
  it("probes an agent the warm cache never saw instead of calling it not-found", async () => {
    const { workspaceId } = seed()
    // Warm the cache with the built-in roster only.
    await service.listRoster(workspaceId)

    agentRepository.upsertDefinition(workspaceId, {
      ...realExecutableAgent(),
      agentKey: "late-arrival",
      name: "Late Arrival",
    })

    const roster = await service.listRoster(workspaceId)
    const entry = roster.find((row) => row.definition.agentKey === "late-arrival")
    expect(entry?.availability.state).toBe("ready")
    expect(entry?.availability.resolvedPath).not.toBeNull()
  })

  /**
   * The availability cache is per workspace. A single global slot would hand
   * the second workspace the first one's probe results, and every custom agent
   * only the second workspace knows would surface as "not-found" — a confident
   * answer for a probe that never ran.
   */
  it("probes each workspace's own roster instead of reusing another workspace's cache", async () => {
    const first = seed()
    const second = seed()
    await service.saveCustomAgent(first.workspaceId, {
      ...realExecutableAgent(),
      agentKey: "agent-a",
      name: "Agent A",
    })
    await service.saveCustomAgent(second.workspaceId, {
      ...realExecutableAgent(),
      agentKey: "agent-b",
      name: "Agent B",
    })

    const firstRoster = await service.listRoster(first.workspaceId)
    const secondRoster = await service.listRoster(second.workspaceId)

    expect(firstRoster.find((row) => row.definition.agentKey === "agent-a")?.availability.state).toBe("ready")
    expect(secondRoster.find((row) => row.definition.agentKey === "agent-b")?.availability.state).toBe("ready")
  })
})

describe("AgentService — local paths", () => {
  it("resolves nothing when no path has been set", async () => {
    const { workspaceId, projectId } = seed()
    await expect(service.resolveLocalPath(workspaceId, { kind: "project", id: projectId })).resolves.toEqual({
      localPath: null,
      source: "none",
    })
  })

  it("inherits the project path for a workflow that has none of its own", async () => {
    const { workspaceId, projectId, workflowId } = seed()
    pickDirectory.mockResolvedValue("/src/shop-api")
    await service.chooseLocalPath(workspaceId, { kind: "project", id: projectId })

    await expect(service.resolveLocalPath(workspaceId, { kind: "workflow", id: workflowId })).resolves.toEqual({
      localPath: "/src/shop-api",
      source: "project",
    })
  })

  it("falls back to the workspace's code folder for a workflow or project with none", async () => {
    const { workspaceId, projectId, workflowId } = seed()
    workspaces.setCodeFolder(workspaceId, "/src/code")

    for (const scope of [{ kind: "project", id: projectId }, { kind: "workflow", id: workflowId }] as const) {
      await expect(service.resolveLocalPath(workspaceId, scope)).resolves.toEqual({ localPath: "/src/code", source: "workspace" })
    }
    expect(agentRepository.anyLocalPath(workspaceId)).toBeUndefined()
    agentRepository.setLocalPath({ kind: "workflow", id: workflowId }, "/src/agent")
    expect(agentRepository.anyLocalPath(workspaceId)).toBe("/src/agent")
  })

  it("prefers a workflow override over the project path", async () => {
    const { workspaceId, projectId, workflowId } = seed()
    pickDirectory.mockResolvedValueOnce("/src/shop-api")
    await service.chooseLocalPath(workspaceId, { kind: "project", id: projectId })
    pickDirectory.mockResolvedValueOnce("/src/shop-api/packages/checkout")
    await service.chooseLocalPath(workspaceId, { kind: "workflow", id: workflowId })

    await expect(service.resolveLocalPath(workspaceId, { kind: "workflow", id: workflowId })).resolves.toEqual({
      localPath: "/src/shop-api/packages/checkout",
      source: "workflow",
    })
  })

  it("stores nothing when the picker is cancelled", async () => {
    const { workspaceId, projectId } = seed()
    pickDirectory.mockResolvedValue(null)

    await expect(service.chooseLocalPath(workspaceId, { kind: "project", id: projectId })).resolves.toBeNull()
    await expect(service.resolveLocalPath(workspaceId, { kind: "project", id: projectId })).resolves.toMatchObject({
      localPath: null,
    })
  })

  /**
   * The scope id is renderer-controlled. Without the workspace check it would be
   * a read — and, through the picker, a write — of a path belonging to a
   * workspace the caller was never authorized against.
   */
  it("refuses a scope from another workspace", async () => {
    const first = seed()
    const second = seed()

    await expect(
      service.resolveLocalPath(first.workspaceId, { kind: "project", id: second.projectId }),
    ).rejects.toThrow(/not found/)
    await expect(
      service.chooseLocalPath(first.workspaceId, { kind: "workflow", id: second.workflowId }),
    ).rejects.toThrow(/not found/)
    expect(pickDirectory).not.toHaveBeenCalled()
  })

  it("clears a stored path", async () => {
    const { workspaceId, projectId } = seed()
    pickDirectory.mockResolvedValue("/src/shop-api")
    await service.chooseLocalPath(workspaceId, { kind: "project", id: projectId })

    await service.clearLocalPath(workspaceId, { kind: "project", id: projectId })
    await expect(service.resolveLocalPath(workspaceId, { kind: "project", id: projectId })).resolves.toMatchObject({
      localPath: null,
    })
  })
})

describe("AgentService — launching", () => {
  it("refuses to launch without a local folder rather than guessing one", async () => {
    const { workspaceId, projectId } = seed()
    await expect(
      service.launchExternal({
        workspaceId,
        agentKey: "claude",
        scope: { kind: "project", id: projectId },
      }),
    ).rejects.toThrow(/No local folder is set/)
  })

  it("refuses to launch into a folder that no longer exists", async () => {
    const { workspaceId, projectId } = seed()
    pickDirectory.mockResolvedValue("/definitely/not/here")
    await service.chooseLocalPath(workspaceId, { kind: "project", id: projectId })

    await expect(
      service.launchExternal({
        workspaceId,
        agentKey: "claude",
        scope: { kind: "project", id: projectId },
      }),
    ).rejects.toThrow(/no longer exists/)
  })
})

describe("AgentService — embedded sessions", () => {
  /** A workspace with a real folder set and an agent that actually resolves. */
  async function seedLaunchable() {
    const seeded = seed()
    await service.saveCustomAgent(seeded.workspaceId, realExecutableAgent())
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return seeded
  }

  function launchRequest(seeded: Awaited<ReturnType<typeof seedLaunchable>>, cols = 100, rows = 30) {
    return {
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project" as const, id: seeded.projectId },
      cols,
      rows,
    }
  }

  it("spawns in the resolved folder and records a running session with its pid", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))

    expect(session.launchMode).toBe("embedded")
    expect(session.status).toBe("running")
    expect(session.pid).toBe(4242)
    expect(session.cwd).toBe(tempDir)

    const spawned = pty.spawned[0]
    expect(spawned?.cwd).toBe(tempDir)
    expect(spawned?.sessionId).toBe(session.sessionId)
    // The registry's argv, not the renderer's: the request carried no argv at all.
    expect(spawned?.args).toEqual(["--version"])
    expect(spawned?.env["APIWEAVE_WORKSPACE_ID"]).toBe(seeded.workspaceId)
  })

  /**
   * A terminal that has not been laid out reports zero columns, and ConPTY
   * throws on a zero dimension — so the clamp is what keeps a mount race from
   * looking like a broken agent.
   */
  it("clamps a geometry the renderer cannot yet know", async () => {
    const seeded = await seedLaunchable()
    await service.launchEmbedded(launchRequest(seeded, 0, 0))

    expect(pty.spawned[0]?.cols).toBeGreaterThanOrEqual(2)
    expect(pty.spawned[0]?.rows).toBeGreaterThanOrEqual(1)
  })

  /**
   * The MCP wiring a custom agent gets is its own flag template, not a
   * Claude-shaped assumption: `{path}` is replaced with the written config
   * file's location, and the token travels inside that file rather than in
   * argv, where any process listing on the machine could read it.
   */
  it("renders the agent's own MCP flag template with the written config path", async () => {
    const seeded = await seedLaunchable()
    const wired = new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () => ({ url: "http://127.0.0.1:47271", token: "secret-token", port: 47271 }),
        agentFilesDir,
        pty,
      },
    )
    await wired.saveCustomAgent(seeded.workspaceId, {
      ...realExecutableAgent(),
      agentKey: "wired-runner",
      mcpConfigArgs: ["--mcp-config={path}", "--project-local"],
    })

    const session = await wired.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "wired-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })

    const spawned = pty.spawned[0]
    expect(spawned?.args).toContain("--project-local")
    const flag = spawned?.args.find((arg) => arg.startsWith("--mcp-config="))
    expect(flag).toBeDefined()
    expect(flag).not.toContain("secret-token")
    const config = JSON.parse(fs.readFileSync(String(flag).slice("--mcp-config=".length), "utf8")) as {
      mcpServers: { apiweave: { url: string; headers: { Authorization: string } } }
    }
    // The session is the agent's id to the branch guard.
    expect(config.mcpServers.apiweave.url).toBe(`http://127.0.0.1:47271?client=${session.sessionId}`)
    expect(config.mcpServers.apiweave.headers.Authorization).toBe("Bearer secret-token")
  })

  it("records the failure on the session when the spawn never starts", async () => {
    const seeded = await seedLaunchable()
    pty.failWith = "the terminal backend did not start"

    await expect(service.launchEmbedded(launchRequest(seeded))).rejects.toThrow(/did not start/)

    const sessions = await service.listSessions(seeded.workspaceId)
    expect(sessions[0]?.status).toBe("failed")
    expect(sessions[0]?.error).toMatch(/did not start/)
  })

  it("refuses the whole feature honestly when there is no PTY backend", async () => {
    const seeded = await seedLaunchable()
    const withoutPty = new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () => null,
        agentFilesDir,
      },
    )

    await expect(withoutPty.launchEmbedded(launchRequest(seeded))).rejects.toThrow(/not available/)
    // And nothing was recorded: a session row for a launch that could not even
    // be attempted is a row the user has to wonder about.
    await expect(withoutPty.listSessions(seeded.workspaceId)).resolves.toHaveLength(0)
  })

  it("forwards keystrokes and geometry to the session's PTY", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))

    await service.writeToSession(session.sessionId, "npm test\r")
    await service.resizeSession(session.sessionId, 120, 40)
    await service.setSessionPaused(session.sessionId, true)

    expect(pty.writes).toEqual([{ sessionId: session.sessionId, data: "npm test\r" }])
    expect(pty.resizes).toEqual([{ sessionId: session.sessionId, cols: 120, rows: 40 }])
    expect(pty.paused).toEqual([{ sessionId: session.sessionId, paused: true }])
  })

  /**
   * `definition.env` is user configuration, not decoration: the schema carries
   * it, the repository persists it, and the launch must actually hand it to the
   * child. The APIWEAVE_* variables go in after it so a custom agent cannot
   * spoof the session's identity by reusing those keys.
   */
  it("merges the definition's env into the launch environment", async () => {
    const seeded = await seedLaunchable()
    agentRepository.upsertDefinition(seeded.workspaceId, {
      ...realExecutableAgent(),
      env: { MY_TOKEN: "secret-value", APIWEAVE_WORKSPACE_ID: "spoofed" },
    })

    await service.launchEmbedded(launchRequest(seeded))

    const spawned = pty.spawned[0]
    expect(spawned?.env["MY_TOKEN"]).toBe("secret-value")
    expect(spawned?.env["APIWEAVE_WORKSPACE_ID"]).toBe(seeded.workspaceId)
  })

  /**
   * A session id is as renderer-controlled as a scope id was. Resolving it to a
   * row *before* authorizing is what stops one workspace's terminal being typed
   * into from another — and an unknown id is missing rather than denied, which
   * is the existence-hiding the scope resolver already established.
   */
  it("refuses an unknown session rather than writing into the host", async () => {
    await expect(service.writeToSession("no-such-session", "rm -rf /\r")).rejects.toThrow(/not found/)
    await expect(service.resizeSession("no-such-session", 80, 24)).rejects.toThrow(/not found/)
    await expect(service.killSession("no-such-session")).rejects.toThrow(/not found/)
    await expect(service.authorizeSessionRead("no-such-session")).rejects.toThrow(/not found/)
    expect(pty.writes).toHaveLength(0)
    expect(pty.killed).toHaveLength(0)
  })

  /**
   * The kill deliberately leaves the row alone. The PTY host reports a real exit
   * for it, and `recordProcessEvent` is the only writer of that transition —
   * two writers for one event is how a session ends up with an exit code it
   * never had.
   */
  it("kills without pre-empting the exit the host will report", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))

    await service.killSession(session.sessionId)
    expect(pty.killed).toEqual([session.sessionId])
    const stillRunning = await service.listSessions(seeded.workspaceId)
    expect(stillRunning[0]?.status).toBe("running")

    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 130 })
    const settled = await service.listSessions(seeded.workspaceId)
    expect(settled[0]?.status).toBe("exited")
    expect(settled[0]?.exitCode).toBe(130)
    expect(settled[0]?.endedAt).not.toBeNull()
  })

  it("reports whether the host can still serve a session's output", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))

    await expect(service.authorizeSessionRead(session.sessionId)).resolves.toMatchObject({ attachable: true })
    pty.live = false
    await expect(service.authorizeSessionRead(session.sessionId)).resolves.toMatchObject({ attachable: false })
  })

  it("records a host failure against the session that was stranded by it", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))

    service.recordProcessEvent({
      kind: "agent.failed",
      sessionId: session.sessionId,
      message: "The terminal backend stopped unexpectedly (exit 1)",
    })

    const sessions = await service.listSessions(seeded.workspaceId)
    expect(sessions[0]?.status).toBe("failed")
    expect(sessions[0]?.error).toMatch(/stopped unexpectedly/)
  })

  /**
   * The host emits after a child is already gone: a teardown `agent.failed`
   * arrives behind each child's own exit, and a respawned host re-announces ids
   * it remembers. Either would overwrite the real exit code with a generic
   * message, or move a dead session back to running.
   */
  it("ignores an event that would move a finished session backwards", async () => {
    const seeded = await seedLaunchable()
    const session = await service.launchEmbedded(launchRequest(seeded))
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    service.recordProcessEvent({
      kind: "agent.failed",
      sessionId: session.sessionId,
      message: "The terminal backend stopped unexpectedly",
    })
    service.recordProcessEvent({ kind: "agent.started", sessionId: session.sessionId, pid: 777 })

    const sessions = await service.listSessions(seeded.workspaceId)
    expect(sessions[0]?.status).toBe("exited")
    expect(sessions[0]?.exitCode).toBe(0)
    expect(sessions[0]?.error).toBeNull()
    expect(sessions[0]?.endedAt).not.toBeNull()
  })

  it("shrugs at an event for a session that no longer exists", () => {
    expect(() =>
      service.recordProcessEvent({ kind: "agent.exited", sessionId: "no-such-session", exitCode: 0 }),
    ).not.toThrow()
  })
})

describe("AgentService — per-session MCP config", () => {
  /** A service whose MCP bridge is up, so the config file is actually written. */
  function wiredService(): AgentService {
    return new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () => ({ url: "http://127.0.0.1:47271", token: "secret-token", port: 47271 }),
        agentFilesDir,
        pty,
      },
    )
  }

  async function seedWired() {
    const seeded = seed()
    const wired = wiredService()
    await wired.saveCustomAgent(seeded.workspaceId, {
      ...realExecutableAgent(),
      mcpConfigArgs: ["--mcp-config", "{path}"],
    })
    pickDirectory.mockResolvedValue(tempDir)
    await wired.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return { seeded, wired }
  }

  function launchRequest(projectId: string, workspaceId: string) {
    return {
      workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project" as const, id: projectId },
      cols: 100,
      rows: 30,
    }
  }

  function configFiles(): readonly string[] {
    return fs.existsSync(agentFilesDir)
      ? fs.readdirSync(agentFilesDir).filter((name) => name.startsWith("apiweave-mcp-"))
      : []
  }

  /**
   * The critical half of the fix. One fixed `apiweave.json` meant the second of
   * two concurrent launches rewrote the token the first agent had already been
   * handed — and the bridge mints a fresh token per run, so the first agent's
   * config could stop authenticating mid-session.
   */
  it("writes a distinct config per session so concurrent launches cannot collide", async () => {
    const { seeded, wired } = await seedWired()

    const first = await wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))
    const second = await wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))

    const paths = pty.spawned.map((request) => request.args[request.args.indexOf("--mcp-config") + 1])
    expect(paths[0]).not.toBe(paths[1])
    expect(paths[0]).toContain(first.sessionId)
    expect(paths[1]).toContain(second.sessionId)
    expect(configFiles()).toHaveLength(2)
  })

  /** A live bearer token must not outlive the session that was handed it. */
  it("deletes the config when an embedded session reaches a terminal state", async () => {
    const { seeded, wired } = await seedWired()
    const session = await wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))
    expect(configFiles()).toHaveLength(1)

    wired.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    expect(configFiles()).toHaveLength(0)
  })

  it("deletes the config when the spawn never starts", async () => {
    const { seeded, wired } = await seedWired()
    pty.failWith = "the terminal backend did not start"

    await expect(wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))).rejects.toThrow()

    expect(configFiles()).toHaveLength(0)
  })

  /**
   * A crash leaves the token in userData with nothing tracking it. The sweep is
   * the only thing that reclaims those — and it must run before this process
   * writes one of its own, or it would delete a live session's config.
   */
  it("sweeps a previous run's leftovers on the first launch of this one", async () => {
    const { seeded, wired } = await seedWired()
    fs.mkdirSync(agentFilesDir, { recursive: true })
    fs.writeFileSync(path.join(agentFilesDir, "apiweave-mcp-crashed-run.json"), "{}")
    fs.writeFileSync(path.join(agentFilesDir, "launch-crashed-run.command"), "#!/bin/sh\n")

    const session = await wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))

    const remaining = fs.readdirSync(agentFilesDir)
    expect(remaining).not.toContain("apiweave-mcp-crashed-run.json")
    expect(remaining).not.toContain("launch-crashed-run.command")
    // The launch's own config survived the sweep it triggered.
    expect(remaining.some((name) => name.includes(session.sessionId))).toBe(true)
  })

  it("sweeps on demand for the composition root, and only once", async () => {
    const { seeded, wired } = await seedWired()
    fs.mkdirSync(agentFilesDir, { recursive: true })
    fs.writeFileSync(path.join(agentFilesDir, "apiweave-mcp-crashed-run.json"), "{}")

    expect(wired.sweepScratchFiles()).toBe(1)

    const session = await wired.launchEmbedded(launchRequest(seeded.projectId, seeded.workspaceId))
    expect(fs.readdirSync(agentFilesDir).some((name) => name.includes(session.sessionId))).toBe(true)
  })
})

describe("AgentService — stdin prompts", () => {
  async function seedStdinAgent() {
    const seeded = seed()
    await service.saveCustomAgent(seeded.workspaceId, {
      ...realExecutableAgent(),
      promptMode: "stdin",
      promptFlag: null,
    })
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return seeded
  }

  /**
   * `stdin` used to be accepted by the schema, stored by the repository, and
   * then silently discarded: the prompt reached neither argv nor the terminal,
   * so the agent came up having never been asked anything.
   */
  it("types the prompt into the PTY after the spawn, with the newline that submits it", async () => {
    const seeded = await seedStdinAgent()

    const session = await service.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project", id: seeded.projectId },
      prompt: "why did the checkout workflow fail?",
      cols: 100,
      rows: 30,
    })

    expect(pty.writes).toEqual([
      { sessionId: session.sessionId, data: "why did the checkout workflow fail?\n" },
    ])
    // And it stays out of argv, where `stdin` mode says it does not belong.
    expect(pty.spawned[0]?.args).toEqual(["--version"])
  })

  it("writes nothing when a stdin agent is launched without a prompt", async () => {
    const seeded = await seedStdinAgent()
    await service.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })

    expect(pty.writes).toHaveLength(0)
  })

  /**
   * There is no stdin to write to once the process has been handed to an
   * emulator. Launching anyway would open an agent that never received the
   * question, which reads as the agent ignoring the user.
   */
  it("refuses an external launch that would drop the prompt", async () => {
    const seeded = await seedStdinAgent()

    await expect(
      service.launchExternal({
        workspaceId: seeded.workspaceId,
        agentKey: "stub-runner",
        scope: { kind: "project", id: seeded.projectId },
        prompt: "why did the checkout workflow fail?",
      }),
    ).rejects.toThrow(/embedded terminal/)
    // Refused before anything was recorded — a session row for a launch that
    // never happened is a row the user has to wonder about.
    await expect(service.listSessions(seeded.workspaceId)).resolves.toHaveLength(0)
  })
})

describe("AgentService — external sessions and deletion", () => {
  async function seedExternal() {
    const seeded = seed()
    await service.saveCustomAgent(seeded.workspaceId, realExecutableAgent())
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return seeded
  }

  /** A session recorded by hand, because launching a real emulator in a test is not on. */
  function recordExternalSession(workspaceId: string, status: "running" | "exited") {
    return agentRepository.createSession({
      workspaceId,
      agentKey: "stub-runner",
      launchMode: "external",
      status,
      cwd: tempDir,
    })
  }

  /**
   * `pty.kill` matched nothing for an external session — the PTY host never
   * started it and the pid APIWeave spawned was the emulator's — so the caller
   * was told the agent had been stopped while it carried on running.
   */
  it("refuses to pretend it can kill a session running in the user's own terminal", async () => {
    const seeded = await seedExternal()
    const session = recordExternalSession(seeded.workspaceId, "running")

    await expect(service.killSession(session.sessionId)).rejects.toThrow(/your own terminal/)
    expect(pty.killed).toHaveLength(0)
  })

  it("still kills an embedded session", async () => {
    const seeded = await seedExternal()
    const session = await service.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 80,
      rows: 24,
    })

    await service.killSession(session.sessionId)
    expect(pty.killed).toEqual([session.sessionId])
  })

  /**
   * Deleting the row of a running process orphans that process: nothing is left
   * to attach to it, stop it, or record its exit. Stopping stays the user's
   * explicit second decision.
   */
  it("refuses to remove a session that is still live", async () => {
    const seeded = await seedExternal()
    const session = await service.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 80,
      rows: 24,
    })

    await expect(service.deleteSession(session.sessionId)).rejects.toThrow(/stop the session before removing it/)
    await expect(service.listSessions(seeded.workspaceId)).resolves.toHaveLength(1)
  })

  it("removes a finished embedded session and its scratch files", async () => {
    const seeded = await seedExternal()
    const session = agentRepository.createSession({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      launchMode: "embedded",
      status: "exited",
      cwd: tempDir,
    })
    fs.mkdirSync(agentFilesDir, { recursive: true })
    const config = path.join(agentFilesDir, `apiweave-mcp-${session.sessionId}.json`)
    const script = path.join(agentFilesDir, `launch-${session.sessionId}.command`)
    fs.writeFileSync(config, "{}")
    fs.writeFileSync(script, "#!/bin/sh\n")

    await service.deleteSession(session.sessionId)

    await expect(service.listSessions(seeded.workspaceId)).resolves.toHaveLength(0)
    expect(fs.existsSync(config)).toBe(false)
    expect(fs.existsSync(script)).toBe(false)
  })

  /**
   * An external row reads `exited` from the instant the emulator is spawned, so
   * it is removable while the agent it handed off is still running in the user's
   * terminal — still reading the MCP config that unlinking would take away.
   * Removing the row is a request to tidy a list, and it must not reach into a
   * live process to honour it; the startup sweep reclaims the file, which is
   * what `launchExternal` already relies on for the same reason.
   */
  it("leaves an external session's scratch files for the sweep", async () => {
    const seeded = await seedExternal()
    const session = recordExternalSession(seeded.workspaceId, "exited")
    fs.mkdirSync(agentFilesDir, { recursive: true })
    const config = path.join(agentFilesDir, `apiweave-mcp-${session.sessionId}.json`)
    fs.writeFileSync(config, "{}")

    await service.deleteSession(session.sessionId)

    await expect(service.listSessions(seeded.workspaceId)).resolves.toHaveLength(0)
    expect(fs.existsSync(config)).toBe(true)
  })

  it("refuses to remove a session it cannot find", async () => {
    await expect(service.deleteSession("no-such-session")).rejects.toThrow(/not found/)
  })
})

/**
 * Resuming: handing a finished conversation back to the CLI that owns it.
 *
 * The unit under test is the composition — which id is minted, when it is
 * stored, what argv it ends up in — because that is the part APIWeave decides.
 * Whether `--resume` is the right flag for a given CLI is a claim made by the
 * roster and checked in `shared/agents/__tests__`.
 */
describe("AgentService — resuming a session", () => {
  /** An agent APIWeave names the session for, the way `claude` and `gemini` do. */
  const ASSIGNING_AGENT: AgentDefinition = {
    ...CUSTOM_AGENT,
    agentKey: "assigner",
    name: "Assigning Agent",
    detectCmd: process.execPath,
    argv: ["--version"],
    promptMode: "none",
    promptFlag: null,
    mcpConfigArgs: [],
    sessionIdMode: "assign",
    newSessionArgs: ["--session-id", "{id}"],
    resumeArgs: ["--resume", "{id}"],
    sessionIdPattern: null,
  }

  /** An agent that mints its own and prints it, the way `opencode` and `codex` do. */
  const SCANNING_AGENT: AgentDefinition = {
    ...ASSIGNING_AGENT,
    agentKey: "scanner",
    name: "Scanning Agent",
    sessionIdMode: "scan",
    newSessionArgs: [],
    resumeArgs: ["--session", "{id}"],
    sessionIdPattern: "ses_[A-Za-z0-9]+",
  }

  async function seedWith(definition: AgentDefinition) {
    const seeded = seed()
    await service.saveCustomAgent(seeded.workspaceId, definition)
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return seeded
  }

  function request(seeded: ReturnType<typeof seed>, agentKey: string) {
    return {
      workspaceId: seeded.workspaceId,
      agentKey,
      scope: { kind: "project" as const, id: seeded.projectId },
      cols: 100,
      rows: 30,
    }
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

  /**
   * The point of `assign`: the row is resumable before the process has printed
   * anything, so even a session that dies during startup can be picked up.
   */
  it("mints an id, tells the agent, and stores it on the row", async () => {
    const seeded = await seedWith(ASSIGNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "assigner"))

    expect(session.agentSessionRef).toMatch(UUID)
    expect(pty.spawned[0]?.args).toContain("--session-id")
    expect(pty.spawned[0]?.args).toContain(session.agentSessionRef)
    // Nothing to watch for: the answer is already known.
    expect(pty.spawned[0]?.sessionIdPattern).toBeNull()
  })

  it("watches the output of an agent that mints its own id instead", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))

    expect(session.agentSessionRef ?? null).toBeNull()
    expect(pty.spawned[0]?.sessionIdPattern).toBe("ses_[A-Za-z0-9]+")
    expect(pty.spawned[0]?.args).not.toContain("--session-id")
  })

  /**
   * The row is the conversation, not the process that hosted it. Resuming the
   * same agent three times must not leave three near-identical rows in a list
   * that cannot show which is which.
   */
  it("runs the conversation again in the same row", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))

    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    const resumed = await service.resumeSession(session.sessionId, 120, 40)

    expect(resumed.sessionId).toBe(session.sessionId)
    expect(resumed.agentSessionRef).toBe("ses_abc123")
    expect(pty.spawned[1]?.args).toEqual(expect.arrayContaining(["--session", "ses_abc123"]))
    await expect(service.listSessions(seeded.workspaceId)).resolves.toHaveLength(1)
  })

  /**
   * The previous run's outcome has to go with it. A row showing `exit 1` and a
   * dead pid while a new process runs underneath describes neither of them.
   */
  it("clears the previous run's outcome and reports the new one", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 1 })

    pty.nextPid = 5150
    const resumed = await service.resumeSession(session.sessionId, 120, 40)

    expect(resumed.status).toBe("running")
    expect(resumed.exitCode).toBeNull()
    expect(resumed.error).toBeNull()
    expect(resumed.endedAt).toBeNull()
    expect(resumed.pid).toBe(5150)
  })

  /** The identity of the conversation is exactly what a resume must not lose. */
  it("keeps the conversation id, title and folder across a resume", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })
    service.recordProcessEvent({ kind: "agent.title", sessionId: session.sessionId, title: "Fix the auth test" })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    const resumed = await service.resumeSession(session.sessionId, 120, 40)

    expect(resumed.agentSessionRef).toBe("ses_abc123")
    expect(resumed.title).toBe("Fix the auth test")
    expect(resumed.cwd).toBe(session.cwd)
  })

  it("refuses to resume a session that is still running", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })

    await expect(service.resumeSession(session.sessionId, 100, 30)).rejects.toThrow(/still running/)
  })

  /**
   * Nothing else here catches an external row. It is `exited` from the instant
   * the emulator is spawned, and an `assign` agent minted its ref before the
   * process started — so every other guard passes and the resume would spawn a
   * real PTY under a row that still says `external`. `killSession` would then
   * refuse to stop a process it is looking straight at, the badge would read
   * "detached", and `deleteSession` would skip the scratch cleanup for a session
   * that really did own its files.
   */
  it("refuses to resume a session that ran in the user's own terminal", async () => {
    const seeded = await seedWith(ASSIGNING_AGENT)
    // Recorded by hand rather than launched: opening a real emulator in a test
    // is not on, and this is exactly the row `launchExternal` writes for an
    // `assign` agent — terminal from the start, and carrying a ref it minted
    // before the process existed.
    const session = agentRepository.createSession({
      workspaceId: seeded.workspaceId,
      agentKey: "assigner",
      launchMode: "external",
      status: "exited",
      cwd: tempDir,
      scopeKind: "project",
      scopeId: seeded.projectId,
      agentSessionRef: "11111111-2222-3333-4444-555555555555",
    })

    await expect(service.resumeSession(session.sessionId, 100, 30)).rejects.toThrow(/own terminal/)
    // And nothing was spawned under it.
    expect(pty.spawned).toHaveLength(0)
  })

  /**
   * A resume re-resolves the folder from the row's scope, and the folder a scope
   * maps to is a setting the user can change between two runs. The row used to
   * go on naming the first run's folder while the new process ran somewhere else
   * — and for a cwd-scoped `--resume`, that is also why the conversation would
   * not be found.
   */
  it("re-records the folder when the scope has been repointed since the last run", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    const moved = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-moved-"))
    try {
      pickDirectory.mockResolvedValue(moved)
      await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })

      const resumed = await service.resumeSession(session.sessionId, 120, 40)

      expect(pty.spawned[1]?.cwd).toBe(moved)
      expect(resumed.cwd).toBe(moved)
    } finally {
      fs.rmSync(moved, { recursive: true, force: true })
    }
  })

  /**
   * The row was cleared before the spawn precisely so this can be recorded: a
   * row left at `exited` could not be moved to `failed`, because
   * `updateSession` pins terminal statuses against late events.
   */
  it("records a failed resume on the row it was clearing", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_abc123" })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    pty.failWith = "the terminal backend did not start"
    await expect(service.resumeSession(session.sessionId, 100, 30)).rejects.toThrow(/did not start/)

    const rows = await service.listSessions(seeded.workspaceId)
    expect(rows[0]?.status).toBe("failed")
    expect(rows[0]?.error).toMatch(/did not start/)
    // Still resumable: the conversation is not what failed.
    expect(rows[0]?.agentSessionRef).toBe("ses_abc123")
  })

  /**
   * The ref routinely arrives *after* the exit — agents that mint their own id
   * print it in the banner they write on the way out. A guard that refused to
   * write to a terminal row would discard exactly the sessions worth resuming.
   */
  it("still records an id that arrives after the session has ended", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))

    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_late" })

    const rows = await service.listSessions(seeded.workspaceId)
    expect(rows[0]?.agentSessionRef).toBe("ses_late")
    // And the exit it arrived behind is untouched.
    expect(rows[0]?.status).toBe("exited")
    expect(rows[0]?.exitCode).toBe(0)
  })

  /**
   * An agent asked about its own history prints other sessions' ids, and nothing
   * tells those apart from its own after the fact. First one wins.
   */
  it("keeps the first id it was given", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))

    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_first" })
    service.recordProcessEvent({ kind: "agent.sessionRef", sessionId: session.sessionId, ref: "ses_second" })

    const rows = await service.listSessions(seeded.workspaceId)
    expect(rows[0]?.agentSessionRef).toBe("ses_first")
  })

  it("stores the title the agent set, without disturbing the status", async () => {
    const seeded = await seedWith(ASSIGNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "assigner"))

    service.recordProcessEvent({ kind: "agent.title", sessionId: session.sessionId, title: "Fix the auth test" })

    const rows = await service.listSessions(seeded.workspaceId)
    expect(rows[0]?.title).toBe("Fix the auth test")
    expect(rows[0]?.status).toBe("running")
  })

  it("refuses to resume a session that never recorded an id", async () => {
    const seeded = await seedWith(SCANNING_AGENT)
    const session = await service.launchEmbedded(request(seeded, "scanner"))
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    await expect(service.resumeSession(session.sessionId, 100, 30)).rejects.toThrow(/no conversation id/)
  })

  it("refuses to resume an agent that cannot resume", async () => {
    const seeded = seed()
    await service.saveCustomAgent(seeded.workspaceId, {
      ...ASSIGNING_AGENT,
      agentKey: "no-resume",
      sessionIdMode: "none",
      newSessionArgs: [],
      resumeArgs: [],
    })
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    const session = agentRepository.createSession({
      workspaceId: seeded.workspaceId,
      agentKey: "no-resume",
      launchMode: "embedded",
      status: "exited",
      cwd: tempDir,
      scopeKind: "project",
      scopeId: seeded.projectId,
      agentSessionRef: "ses_orphan",
    })

    await expect(service.resumeSession(session.sessionId, 100, 30)).rejects.toThrow(/does not support resuming/)
  })

  it("refuses to resume a session it cannot find", async () => {
    await expect(service.resumeSession("no-such-session", 100, 30)).rejects.toThrow(/not found/)
  })

  /**
   * An agent that assigns its own ids is handed the *stored* one on a resume,
   * not a fresh one — otherwise every resume would silently start a new
   * conversation while claiming to continue the old.
   */
  it("reuses the stored id rather than minting another when resuming", async () => {
    const seeded = await seedWith(ASSIGNING_AGENT)
    const first = await service.launchEmbedded(request(seeded, "assigner"))
    service.recordProcessEvent({ kind: "agent.exited", sessionId: first.sessionId, exitCode: 0 })

    const resumed = await service.resumeSession(first.sessionId, 100, 30)

    expect(resumed.agentSessionRef).toBe(first.agentSessionRef)
    expect(pty.spawned[1]?.args).toEqual(expect.arrayContaining(["--resume", first.agentSessionRef ?? ""]))
    expect(pty.spawned[1]?.args).not.toContain("--session-id")
  })

  /**
   * Resuming twice is ordinary — an agent worked, stopped, was picked up, worked
   * again. Each one has to land in the same row, or the second resume
   * reintroduces exactly the duplication the first was fixed to avoid.
   */
  it("stays in one row across repeated resumes", async () => {
    const seeded = await seedWith(ASSIGNING_AGENT)
    const first = await service.launchEmbedded(request(seeded, "assigner"))

    for (let round = 0; round < 3; round++) {
      service.recordProcessEvent({ kind: "agent.exited", sessionId: first.sessionId, exitCode: 0 })
      await service.resumeSession(first.sessionId, 100, 30)
    }

    const rows = await service.listSessions(seeded.workspaceId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.sessionId).toBe(first.sessionId)
    expect(rows[0]?.agentSessionRef).toBe(first.agentSessionRef)
    expect(pty.spawned).toHaveLength(4)
  })
})

/**
 * The briefing: what an agent is told about the session before the user types a
 * word. Everything here is a fact APIWeave already knows at launch and the agent
 * cannot discover — which is the whole argument for sending it automatically.
 */
describe("AgentService — session briefings", () => {
  const BRIEFED_AGENT: AgentDefinition = {
    ...realExecutableAgent(),
    agentKey: "briefed-runner",
    briefingArgs: ["--brief-file", "{path}"],
  }

  function briefedService(mcpOn: boolean, more: Partial<AgentEnvironment> = {}): AgentService {
    return new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () =>
          mcpOn ? { url: "http://127.0.0.1:47271", token: "secret-token", port: 47271 } : null,
        agentFilesDir,
        pty,
        ...more,
      },
    )
  }

  async function seedBriefed(definition: AgentDefinition = BRIEFED_AGENT, mcpOn = true, more: Partial<AgentEnvironment> = {}) {
    const seeded = seed()
    const briefed = briefedService(mcpOn, more)
    await briefed.saveCustomAgent(seeded.workspaceId, definition)
    pickDirectory.mockResolvedValue(tempDir)
    await briefed.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return { seeded, briefed }
  }

  /** The path the agent was handed, and what was in the file at that path. */
  function briefingHandedOver(): { readonly path: string; readonly text: string } | null {
    const args = pty.spawned[0]?.args ?? []
    const index = args.indexOf("--brief-file")
    if (index === -1) return null
    const filePath = String(args[index + 1])
    return { path: filePath, text: fs.readFileSync(filePath, "utf8") }
  }

  function briefingFiles(): readonly string[] {
    return fs.existsSync(agentFilesDir)
      ? fs.readdirSync(agentFilesDir).filter((name) => name.startsWith("briefing-"))
      : []
  }

  /**
   * The point of the feature. Without this the user retypes "you are in
   * APIWeave, the workflow is not in this folder, here is its id" every session.
   */
  it("hands the agent a briefing naming the workflow it was launched from", async () => {
    const { seeded, briefed } = await seedBriefed()

    await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "workflow", id: seeded.workflowId },
      cols: 100,
      rows: 30,
    })

    const handed = briefingHandedOver()
    expect(handed).not.toBeNull()
    expect(handed?.text).toContain(seeded.workflowId)
    // The workflow's own name, read back out of the row the scope check just
    // proved belongs to this workspace.
    expect(handed?.text).toContain("Checkout")
    expect(handed?.text).toContain(tempDir)
  })

  /**
   * A briefing is named for its session for the same reason the MCP config is:
   * two launches at once would otherwise share a path, and the second would
   * rewrite the first's briefing under an agent already told to trust it.
   */
  it("ties the agent to the branch its briefing names", async () => {
    const bindAgentBranch = vi.fn()
    const { seeded, briefed } = await seedBriefed(BRIEFED_AGENT, true, {
      openBranches: () => ({ open: "feat", main: "main" }),
      bindAgentBranch,
    })

    const session = await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "workflow", id: seeded.workflowId },
      cols: 100,
      rows: 30,
    })

    expect(bindAgentBranch).toHaveBeenCalledWith(session.sessionId, seeded.workspaceId, "feat")
  })

  it("binds the branch it briefed, though another is opened while the code folder is read", async () => {
    const bindAgentBranch = vi.fn()
    const openBranches = vi.fn(() => ({ open: "other", main: "main" })).mockReturnValueOnce({ open: "feat", main: "main" })
    const { seeded, briefed } = await seedBriefed(BRIEFED_AGENT, true, { openBranches, bindAgentBranch })

    const session = await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "workflow", id: seeded.workflowId },
      cols: 100,
      rows: 30,
    })

    expect(briefingHandedOver()?.text).toContain('open branch: "feat"')
    expect(bindAgentBranch).toHaveBeenCalledWith(session.sessionId, seeded.workspaceId, "feat")
  })

  it("writes one briefing per session", async () => {
    const { seeded, briefed } = await seedBriefed()
    const request = {
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "project" as const, id: seeded.projectId },
      cols: 100,
      rows: 30,
    }

    const first = await briefed.launchEmbedded(request)
    const second = await briefed.launchEmbedded(request)

    expect(briefingFiles()).toHaveLength(2)
    expect(briefingFiles().some((name) => name.includes(first.sessionId))).toBe(true)
    expect(briefingFiles().some((name) => name.includes(second.sessionId))).toBe(true)
  })

  /** An agent with no flag to carry one is launched exactly as it was before. */
  it("writes nothing for an agent that names no briefing flag", async () => {
    const { seeded, briefed } = await seedBriefed({ ...realExecutableAgent(), briefingArgs: [] })

    await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "stub-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })

    expect(briefingFiles()).toHaveLength(0)
    expect(pty.spawned[0]?.args).not.toContain("--brief-file")
  })

  /**
   * Telling an agent to reach for MCP tools it was never given sends it hunting
   * for them. The briefing only claims the bridge when the agent takes the flags
   * *and* the bridge is running.
   */
  it("does not promise MCP tools the session was not given", async () => {
    const { seeded, briefed } = await seedBriefed(BRIEFED_AGENT, false)

    await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })

    expect(briefingHandedOver()?.text).toContain("without APIWeave's MCP server")
  })

  describe("code map detection", () => {
    const originalPath = process.env["PATH"]
    const originalWinPath = process.env["Path"]
    let binDir: string

    beforeEach(() => {
      // An empty PATH directory: no real graphify on the machine can leak in.
      binDir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-graphify-bin-"))
      process.env["PATH"] = binDir
      if (originalWinPath !== undefined) process.env["Path"] = binDir
    })

    afterEach(() => {
      const restore = (key: string, value: string | undefined): void => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      restore("PATH", originalPath)
      restore("Path", originalWinPath)
      fs.rmSync(binDir, { recursive: true, force: true })
    })

    function installGraphify(): void {
      const file = path.join(binDir, process.platform === "win32" ? "graphify.cmd" : "graphify")
      fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 })
    }

    function installGraph(): void {
      fs.mkdirSync(path.join(tempDir, "graphify-out"))
      fs.writeFileSync(path.join(tempDir, "graphify-out", "graph.json"), "{}")
    }

    async function launchAndRead(): Promise<string> {
      const { seeded, briefed } = await seedBriefed()
      await briefed.launchEmbedded({
        workspaceId: seeded.workspaceId,
        agentKey: "briefed-runner",
        scope: { kind: "workflow", id: seeded.workflowId },
        cols: 100,
        rows: 30,
      })
      return briefingHandedOver()?.text ?? ""
    }

    it("tells the agent to query the graph when graphify-out/graph.json exists", async () => {
      installGraph()

      const text = await launchAndRead()

      expect(text).toContain("A code map exists for this folder")
      expect(text).toContain("graphify query")
    })

    it("prefers the graph over the executable when both are present", async () => {
      installGraph()
      installGraphify()

      const text = await launchAndRead()

      expect(text).toContain("graphify query")
      expect(text).not.toContain("is installed")
    })

    it("suggests building a map when only the executable exists", async () => {
      installGraphify()

      const text = await launchAndRead()

      expect(text).toContain("A code map could be built")
      expect(text).toContain("/graphify .")
      expect(text).not.toContain("graphify query")
    })

    it("says nothing about a code map when neither exists", async () => {
      const text = await launchAndRead()

      expect(text).not.toContain("graphify")
    })
  })

  /** Scratch is scratch: it goes when the session that owned it is over. */
  it("deletes the briefing when the session reaches a terminal state", async () => {
    const { seeded, briefed } = await seedBriefed()
    const session = await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })
    expect(briefingFiles()).toHaveLength(1)

    briefed.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    expect(briefingFiles()).toHaveLength(0)
  })

  /**
   * A resumed conversation is a fresh process with a fresh system prompt, and it
   * needs the briefing as much as the first one did — the exited session's copy
   * was deleted when it ended.
   */
  it("briefs a resumed session again", async () => {
    const { seeded, briefed } = await seedBriefed({
      ...BRIEFED_AGENT,
      sessionIdMode: "assign",
      newSessionArgs: ["--session-id", "{id}"],
      resumeArgs: ["--resume", "{id}"],
    })
    const session = await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })
    briefed.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })
    expect(briefingFiles()).toHaveLength(0)

    await briefed.resumeSession(session.sessionId, 100, 30)

    expect(briefingFiles()).toHaveLength(1)
    const resumed = pty.spawned[1]?.args ?? []
    expect(resumed).toContain("--brief-file")
  })

  /** A crash leaves one per session with nothing tracking it. */
  it("sweeps briefings left by a previous run", async () => {
    const { seeded, briefed } = await seedBriefed()
    fs.mkdirSync(agentFilesDir, { recursive: true })
    fs.writeFileSync(path.join(agentFilesDir, "briefing-crashed-run.md"), "# stale\n")

    const session = await briefed.launchEmbedded({
      workspaceId: seeded.workspaceId,
      agentKey: "briefed-runner",
      scope: { kind: "project", id: seeded.projectId },
      cols: 100,
      rows: 30,
    })

    const remaining = fs.readdirSync(agentFilesDir)
    expect(remaining).not.toContain("briefing-crashed-run.md")
    expect(remaining.some((name) => name.startsWith("briefing-") && name.includes(session.sessionId))).toBe(true)
  })
})

/**
 * The launcher-config carrier: how an agent with no flags for MCP config or
 * standing instructions — OpenCode — is handed both anyway, through a config
 * file named by an environment variable. Everything asserted here is the
 * contract `opencode_config.ts` documents, exercised through a real launch.
 */
describe("AgentService — launcher config carrier", () => {
  const OPENCODE_AGENT: AgentDefinition = {
    ...realExecutableAgent(),
    agentKey: "opencode-runner",
    mcpConfigArgs: [],
    briefingArgs: [],
    configEnv: { OPENCODE_CONFIG: "{path}" },
    sessionIdMode: "scan",
    resumeArgs: ["--session", "{id}"],
    sessionIdPattern: "ses_[A-Za-z0-9]{16,}",
  }

  function carrierService(mcpOn: boolean): AgentService {
    return new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () =>
          mcpOn ? { url: "http://127.0.0.1:47271/mcp", token: "secret-token", port: 47271 } : null,
        getMcpLauncher: async () => ({ command: "node", args: ["/data/apiweave-mcp.cjs"] }),
        agentFilesDir,
        pty,
      },
    )
  }

  async function seedCarrier(definition: AgentDefinition = OPENCODE_AGENT, mcpOn = true) {
    const seeded = seed()
    const service = carrierService(mcpOn)
    await service.saveCustomAgent(seeded.workspaceId, definition)
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    return { seeded, service }
  }

  async function launch(service: AgentService, workspaceId: string, workflowId: string) {
    return service.launchEmbedded({
      workspaceId,
      agentKey: "opencode-runner",
      scope: { kind: "workflow", id: workflowId },
      cols: 100,
      rows: 30,
    })
  }

  /** The config the environment variable named, parsed — or null if none was. */
  function handedConfig(spawn = 0): Record<string, unknown> | null {
    const named = pty.spawned[spawn]?.env["OPENCODE_CONFIG"]
    if (named === undefined) return null
    return JSON.parse(fs.readFileSync(named, "utf8")) as Record<string, unknown>
  }

  function configFiles(): readonly string[] {
    return fs.existsSync(agentFilesDir)
      ? fs.readdirSync(agentFilesDir).filter((name) => name.startsWith("opencode-config-"))
      : []
  }

  /**
   * The point of the carrier: the launch hands the agent one file carrying the
   * bridge server and the briefing by path — and the path names a file that is
   * really there and really the briefing, which is the pairing between the
   * argv half of the launch and the environment half.
   */
  it("hands the agent a config naming the bridge and a briefing that exists", async () => {
    const { seeded, service } = await seedCarrier()

    await launch(service, seeded.workspaceId, seeded.workflowId)

    const config = handedConfig()
    expect(config).not.toBeNull()
    expect(config?.["mcp"]).toEqual({
      apiweave: {
        enabled: true,
        type: "local",
        command: ["node", "/data/apiweave-mcp.cjs"],
        environment: { APIWEAVE_SESSION_ID: pty.spawned[0]?.sessionId },
      },
    })
    const briefingPath = (config?.["instructions"] as readonly string[] | undefined)?.[0]
    expect(briefingPath).toBeDefined()
    expect(fs.existsSync(briefingPath as string)).toBe(true)
    expect(fs.readFileSync(briefingPath as string, "utf8")).toContain(seeded.workflowId)
    // No flags for any of it: the carrier is the environment, and argv stays
    // exactly what the definition named.
    expect(pty.spawned[0]?.args).toEqual(["--version"])
  })

  /**
   * The briefing claims the bridge only when this launch really wires it; the
   * config drops the server rather than pointing at a dead URL, and the
   * briefing says the tools are absent instead.
   */
  it("writes no server into the config when the bridge is off", async () => {
    const { seeded, service } = await seedCarrier(OPENCODE_AGENT, false)

    await launch(service, seeded.workspaceId, seeded.workflowId)

    const config = handedConfig()
    expect(config).not.toBeNull()
    expect("mcp" in (config as object)).toBe(false)
    const briefingPath = (config?.["instructions"] as readonly string[] | undefined)?.[0]
    expect(fs.readFileSync(briefingPath as string, "utf8")).toContain("without APIWeave's MCP server")
  })

  /**
   * `configEnv` values are user-editable templates, and `launchEnvFor` puts
   * the APIWEAVE_* identity keys after the definition's own variables so
   * app-owned names cannot be spoofed. The rendered carrier must not reopen
   * that hole, which is why it is merged *under* the prepared environment.
   */
  it("does not let a template override the APIWEAVE identity variables", async () => {
    const { seeded, service } = await seedCarrier({
      ...OPENCODE_AGENT,
      configEnv: { OPENCODE_CONFIG: "{path}", APIWEAVE_WORKSPACE_ID: "{path}" },
    })

    await launch(service, seeded.workspaceId, seeded.workflowId)

    expect(pty.spawned[0]?.env["APIWEAVE_WORKSPACE_ID"]).toBe(seeded.workspaceId)
    expect(pty.spawned[0]?.env["OPENCODE_CONFIG"]).toBeDefined()
  })

  /** Scratch is scratch. */
  it("deletes the config when the session reaches a terminal state", async () => {
    const { seeded, service } = await seedCarrier()
    const session = await launch(service, seeded.workspaceId, seeded.workflowId)
    expect(configFiles()).toHaveLength(1)

    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    expect(configFiles()).toHaveLength(0)
  })

  /**
   * A resumed conversation is a fresh process with a fresh config — the
   * exited session's copy was deleted when it ended.
   */
  it("re-writes the config for a resumed session", async () => {
    const { seeded, service } = await seedCarrier()
    const session = await launch(service, seeded.workspaceId, seeded.workflowId)
    service.recordProcessEvent({
      kind: "agent.sessionRef",
      sessionId: session.sessionId,
      ref: "ses_abcdefghabcdefgh",
    })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })
    expect(configFiles()).toHaveLength(0)

    await service.resumeSession(session.sessionId, 100, 30)

    expect(configFiles()).toHaveLength(1)
    expect(handedConfig(1)).not.toBeNull()
  })

  /** A crash leaves one per session with nothing tracking it. */
  it("sweeps configs left by a previous run", async () => {
    const { seeded, service } = await seedCarrier()
    fs.mkdirSync(agentFilesDir, { recursive: true })
    fs.writeFileSync(path.join(agentFilesDir, "opencode-config-crashed.json"), "{}\n")

    const session = await launch(service, seeded.workspaceId, seeded.workflowId)

    const remaining = fs.readdirSync(agentFilesDir)
    expect(remaining).not.toContain("opencode-config-crashed.json")
    expect(remaining.some((name) => name.startsWith("opencode-config-") && name.includes(session.sessionId))).toBe(
      true,
    )
  })
})

/**
 * The MCP wiring's other two flavours. Claude's file-by-flag and OpenCode's
 * config-by-variable are covered above; these exercise an agent that takes the
 * URL in argv and the token by variable name (Codex), one that takes the whole
 * config from a settings file named by a variable (Gemini), and one whose file
 * must be written in its own shape (Qwen).
 */
describe("AgentService — MCP wiring carriers", () => {
  /** What Codex says it holds, and whether the user's OpenCode config has a command entry. */
  let codexEntry: OwnEntry = null
  let openCodeCommand = false
  /** The launcher the environment offers. */
  let launcher: LauncherLookup | null = null
  let asked: string[] = []
  let codexRuns: AgentRun[] = []
  let entries: McpEntries | undefined

  afterEach(() => {
    codexEntry = null
    openCodeCommand = false
    launcher = null
    asked = []
    codexRuns = []
    entries = undefined
  })

  const told: McpEntries = {
    codex: async (run) => {
      codexRuns.push(run)
      return codexEntry
    },
    openCodeUserCommand: () => openCodeCommand,
  }

  function carrierService(mcpOn: boolean): AgentService {
    return new AgentService(
      agentRepository,
      workflows,
      collections,
      new ScopeResolver({
        workspaceExists: (id) => workspaces.getById(id) !== undefined,
        environmentExists: () => false,
      }),
      {
        pickDirectory: pickDirectory as unknown as AgentEnvironment["pickDirectory"],
        getMcpConfig: () =>
          mcpOn ? { url: "http://127.0.0.1:47271/mcp", token: "secret-token", port: 47271 } : null,
        mcpEntries: entries ?? told,
        getMcpLauncher: async (cwd) => {
          asked.push(cwd)
          return launcher
        },
        agentFilesDir,
        pty,
      },
    )
  }

  async function seedAndLaunch(definition: AgentDefinition, mcpOn = true, mode: "embedded" | "external" = "embedded") {
    const seeded = seed()
    const service = carrierService(mcpOn)
    await service.saveCustomAgent(seeded.workspaceId, definition)
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    const request = { workspaceId: seeded.workspaceId, agentKey: definition.agentKey, scope: { kind: "project" as const, id: seeded.projectId } }
    const session = await (mode === "external" ? service.launchExternal(request) : service.launchEmbedded({ ...request, cols: 100, rows: 30 }))
    return { spawned: pty.spawned.at(-1), notice: session.notice }
  }

  function mcpConfigFiles(): readonly string[] {
    return fs.existsSync(agentFilesDir)
      ? fs.readdirSync(agentFilesDir).filter((name) => name.startsWith("apiweave-mcp-"))
      : []
  }

  /**
   * Codex's shape: the URL rides in argv unquoted — the one form that survives
   * cmd.exe — the token never appears there, and no config file is written at
   * all because nothing in either half names one.
   */
  it("carries the url in argv and the token in the environment, with no file", async () => {
    const { spawned } = await seedAndLaunch({
      ...realExecutableAgent(),
      agentKey: "codex-runner",
      mcpConfigArgs: [
        "-c",
        "mcp_servers.apiweave.url={url}",
        "-c",
        "mcp_servers.apiweave.bearer_token_env_var=APIWEAVE_MCP_TOKEN",
      ],
      mcpConfigEnv: { APIWEAVE_MCP_TOKEN: "{token}" },
    })

    expect(spawned?.args).toEqual([
      "--version",
      "-c",
      expect.stringMatching(/^mcp_servers\.apiweave\.url=http:\/\/127\.0\.0\.1:47271\/mcp\?client=[0-9A-Z]{26}$/),
      "-c",
      "mcp_servers.apiweave.bearer_token_env_var=APIWEAVE_MCP_TOKEN",
    ])
    expect(spawned?.args.join(" ")).not.toContain("secret-token")
    expect(spawned?.env["APIWEAVE_MCP_TOKEN"]).toBe("secret-token")
    expect(mcpConfigFiles()).toHaveLength(0)
  })

  const SCRIPT = "/data dir/apiweave-mcp.cjs"
  const NODE = "/opt/node/bin/node"
  const CODEX_WIRING = {
    mcpConfigArgs: ["-c", "mcp_servers.apiweave.url={url}", "-c", "mcp_servers.apiweave.bearer_token_env_var=APIWEAVE_MCP_TOKEN"],
    mcpConfigEnv: { APIWEAVE_MCP_TOKEN: "{token}" },
  }

  /** Every byte the launched process was given, files included. */
  function given(): string {
    const [spawned] = pty.spawned
    const files = fs.existsSync(agentFilesDir)
      ? fs.readdirSync(agentFilesDir).map((name) => fs.readFileSync(path.join(agentFilesDir, name), "utf8"))
      : []
    return JSON.stringify([spawned?.args, spawned?.env, files])
  }

  function written(prefix: string): unknown {
    const name = fs.readdirSync(agentFilesDir).find((candidate) => candidate.startsWith(prefix))!
    return JSON.parse(fs.readFileSync(path.join(agentFilesDir, name), "utf8"))
  }

  it.each<[string, Partial<AgentDefinition>]>([
    ["a config file named in argv", { mcpConfigArgs: ["--mcp-config", "{path}"] }],
    ["a config file named by a variable", { mcpConfigArgs: [], mcpConfigEnv: { SETTINGS: "{path}" } }],
    ["a file in qwen's shape", { mcpConfigArgs: ["--mcp-config", "{path}"], mcpConfigFormat: "qwen" }],
  ])("gives the launcher, and no token or address, in %s", async (_, wiring) => {
    launcher = { command: NODE, args: [SCRIPT] }
    const { spawned } = await seedAndLaunch({ ...realExecutableAgent(), agentKey: "runner", ...wiring })

    expect(written("apiweave-mcp-")).toEqual({
      mcpServers: { apiweave: { command: NODE, args: [SCRIPT], env: { APIWEAVE_SESSION_ID: spawned?.sessionId } } },
    })
    expect(given()).not.toContain("secret-token")
    expect(given()).not.toContain("127.0.0.1")
    // Where the Node.js version is asked for.
    expect(asked).toEqual([tempDir])
  })

  it("gives OpenCode's config the launcher as a local server", async () => {
    launcher = { command: NODE, args: [SCRIPT] }
    const { spawned } = await seedAndLaunch({
      ...realExecutableAgent(),
      agentKey: "opencode-runner",
      mcpConfigArgs: [],
      configEnv: { OPENCODE_CONFIG: "{path}" },
    })

    expect((written("opencode-config-") as { mcp: unknown }).mcp).toEqual({
      apiweave: { enabled: true, type: "local", command: [NODE, SCRIPT], environment: { APIWEAVE_SESSION_ID: spawned?.sessionId } },
    })
    expect(given()).not.toContain("secret-token")
  })

  it("rewrites Codex's address settings into the launcher's, and sets no token variable", async () => {
    launcher = { command: NODE, args: [SCRIPT] }
    // A stored copy of the built-in row carries these same templates.
    const { spawned } = await seedAndLaunch({ ...realExecutableAgent(), agentKey: "codex-runner", ...CODEX_WIRING })

    expect(spawned?.args).toEqual([
      "--version",
      "-c",
      `mcp_servers.apiweave.command=${NODE}`,
      "-c",
      `mcp_servers.apiweave.args=['''${SCRIPT}''']`,
      "-c",
      `mcp_servers.apiweave.env.APIWEAVE_SESSION_ID=${spawned?.sessionId}`,
    ])
    expect(spawned?.env["APIWEAVE_MCP_TOKEN"]).toBeUndefined()
    expect(given()).not.toContain("secret-token")
  })

  const OPENCODE_WIRING = { mcpConfigArgs: [], configEnv: { OPENCODE_CONFIG: "{path}" }, briefingArgs: [] }
  const codexAgent = { ...realExecutableAgent(), agentKey: "codex-runner", ...CODEX_WIRING }
  const openCodeAgent = { ...realExecutableAgent(), agentKey: "opencode-runner", ...OPENCODE_WIRING }

  function briefing(): string {
    const name = fs.readdirSync(agentFilesDir).find((candidate) => candidate.startsWith("briefing-"))!
    return fs.readFileSync(path.join(agentFilesDir, name), "utf8")
  }

  /** An address override would be merged into the user's command entry, and Codex loads neither then. */
  it("lays no address over a command entry in the agent's own settings", async () => {
    codexEntry = "stdio"
    const { spawned, notice } = await seedAndLaunch(codexAgent)

    expect(spawned?.args).toEqual(["--version"])
    expect(spawned?.env["APIWEAVE_MCP_TOKEN"]).toBeUndefined()
    expect(notice).toBeUndefined()
  })

  it("follows the kind of entry the agent's own settings have, and says when that costs the launcher", async () => {
    launcher = { command: NODE, args: [SCRIPT] }
    codexEntry = "stdio"
    const command = await seedAndLaunch(codexAgent)
    expect(command.spawned?.args.join(" ")).toContain("mcp_servers.apiweave.command=")
    expect(command.notice).toBeUndefined()

    codexEntry = "url"
    const address = await seedAndLaunch(codexAgent)
    expect(address.spawned?.args.join(" ")).toContain("mcp_servers.apiweave.url=http://127.0.0.1:47271/mcp")
    expect(address.notice).toContain("apiweave entry with an address")
    expect(address.spawned?.env["APIWEAVE_MCP_TOKEN"]).toBe("secret-token")
  })

  it("gives no entry, and says why, when Codex does not say what it holds", async () => {
    launcher = { command: NODE, args: [SCRIPT] }
    codexEntry = "unanswered"
    const { spawned, notice } = await seedAndLaunch(codexAgent)

    expect(spawned?.args).toEqual(["--version"])
    expect(spawned?.env["APIWEAVE_MCP_TOKEN"]).toBeUndefined()
    expect(notice).toContain("did not say what its settings hold")
  })

  /** The three places an entry can stand that reading ~/.codex by the agent's key would miss. */
  it.skipIf(process.platform === "win32").each<[string, string, Record<string, string>]>([
    ["the folder's own settings, not yet trusted", ".codex", {}],
    ["another CODEX_HOME, set by the agent's own variables", "elsewhere", { CODEX_HOME: "{dir}/elsewhere" }],
    ["a custom copy of the agent", ".codex", {}],
  ])("asks Codex itself, in the launch's folder and environment: %s", async (_, holds, env) => {
    // Stands in for `codex mcp get`: it reads CODEX_HOME, and the folder's file only when that folder is trusted.
    const codex = path.join(tempDir, "fake-codex")
    fs.writeFileSync(codex, `#!/bin/sh
case "$*" in *"mcp get apiweave --json"*) ;; *) exit 0 ;; esac
for file in "$CODEX_HOME/entry" "$PWD/.codex/entry"; do
  [ "$file" = "$PWD/.codex/entry" ] && case "$*" in *"\\"$PWD\\"={trust_level"*) ;; *) continue ;; esac
  [ -f "$file" ] && { printf '{"transport":{"type":"%s"}}' "$(cat "$file")"; exit 0; }
done
echo "Error: No MCP server named 'apiweave' found." >&2
exit 1
`, { mode: 0o755 })
    fs.mkdirSync(path.join(tempDir, holds))
    fs.writeFileSync(path.join(tempDir, holds, "entry"), "streamable_http")
    entries = mcpEntries
    launcher = { command: NODE, args: [SCRIPT] }

    const { spawned, notice } = await seedAndLaunch({
      ...codexAgent,
      agentKey: "my-own-codex",
      detectCmd: codex,
      env: Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value.replace("{dir}", tempDir)])),
    })

    expect(spawned?.args.join(" ")).toContain("mcp_servers.apiweave.url=")
    expect(notice).toContain("apiweave entry with an address")
  })

  /** The launcher's path as an argument: cmd.exe reads `&` even inside quotes. */
  it.each<[NodeJS.Platform, "embedded" | "external", boolean]>([
    ["win32", "external", false],
    ["win32", "embedded", true],
    ["linux", "external", true],
  ])("keeps the address for a path cmd.exe would read only where it goes through it: %s, %s", async (os, mode, launched) => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!
    Object.defineProperty(process, "platform", { ...platform, value: os })
    let notice: string | undefined
    try {
      launcher = { command: NODE, args: ["C:\\Users\\R&D\\apiweave-mcp.cjs"] }
      notice = (await seedAndLaunch(codexAgent, true, mode)).notice
    } finally {
      Object.defineProperty(process, "platform", platform)
    }

    const args = mode === "external" ? vi.mocked(launchInExternalTerminal).mock.lastCall![0].args : pty.spawned[0]!.args
    expect(args.join(" ")).toContain(launched ? "mcp_servers.apiweave.command=" : "mcp_servers.apiweave.url=")
    expect(notice === undefined).toBe(launched)
  })

  it.skipIf(process.platform === "win32").each<[string, LauncherLookup | null, Partial<AgentDefinition>, string | undefined]>([
    ["Node.js is missing", { missing: "node" }, {}, "Node.js 20 or newer"],
    ["the launcher is not installed", { missing: "launcher" }, {}, "could not be installed"],
    ["there is no launcher at all", null, {}, undefined],
    ["its variables name the token", { command: NODE, args: [SCRIPT] }, { mcpConfigEnv: { TOKEN: "{token}" } }, "name {url} or {token}"],
    ["its arguments name the token, run by `opencode` without a config of its own", null, { detectCmd: "opencode", configEnv: {}, mcpConfigArgs: ["--token={token}"] }, "name {url} or {token}"],
  ])("gives OpenCode no token and no address when %s", async (_, lookup, definition, said) => {
    launcher = lookup
    const detectCmd = path.join(tempDir, "opencode")
    fs.writeFileSync(detectCmd, "#!/bin/sh\n", { mode: 0o755 })

    const { notice } = await seedAndLaunch({ ...openCodeAgent, ...definition, ...(definition.detectCmd === undefined ? {} : { detectCmd }) })

    expect(given()).not.toContain("secret-token")
    expect(given()).not.toContain("127.0.0.1")
    if (said === undefined) expect(notice).toBeUndefined()
    else expect(notice).toMatch(/did not give this agent its MCP server/)
    if (said !== undefined) expect(notice).toContain(said)
  })

  it("says it again when the conversation is resumed", async () => {
    launcher = { missing: "node" }
    const seeded = seed()
    const service = carrierService(true)
    await service.saveCustomAgent(seeded.workspaceId, { ...openCodeAgent, sessionIdMode: "assign", newSessionArgs: ["--new", "{id}"], resumeArgs: ["--resume", "{id}"] })
    pickDirectory.mockResolvedValue(tempDir)
    await service.chooseLocalPath(seeded.workspaceId, { kind: "project", id: seeded.projectId })
    const session = await service.launchEmbedded({ workspaceId: seeded.workspaceId, agentKey: "opencode-runner", scope: { kind: "project", id: seeded.projectId }, cols: 100, rows: 30 })
    service.recordProcessEvent({ kind: "agent.exited", sessionId: session.sessionId, exitCode: 0 })

    const resumed = await service.resumeSession(session.sessionId, 100, 30)

    expect(resumed.notice).toContain("Node.js 20 or newer")
  })

  it("briefs an agent as connected when its own entry is what serves", async () => {
    launcher = { missing: "node" }
    openCodeCommand = true
    await seedAndLaunch(openCodeAgent)

    expect(written("opencode-config-")).not.toHaveProperty("mcp")
    expect(briefing()).not.toContain("without APIWeave's MCP server")
  })

  it("briefs an agent that was given no server as one without it", async () => {
    launcher = { missing: "node" }
    await seedAndLaunch(openCodeAgent)

    expect(briefing()).toContain("without APIWeave's MCP server")
  })

  it("does not look for Node.js when there is nothing to wire it to", async () => {
    await seedAndLaunch({ ...realExecutableAgent(), agentKey: "bare-runner", mcpConfigArgs: [] })
    await seedAndLaunch({ ...realExecutableAgent(), agentKey: "codex-runner", ...CODEX_WIRING }, false)

    expect(asked).toEqual([])
  })

  /**
   * Gemini's shape: no flag exists, so the standard config file travels by
   * variable — the same file Claude gets, because gemini's settings schema
   * reads the mcpServers shape as-is.
   */
  it("carries the config file by environment variable for an agent with no flag", async () => {
    const { spawned } = await seedAndLaunch({
      ...realExecutableAgent(),
      agentKey: "gemini-runner",
      mcpConfigArgs: [],
      mcpConfigEnv: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: "{path}" },
    })

    const named = spawned?.env["GEMINI_CLI_SYSTEM_SETTINGS_PATH"]
    expect(named).toBeDefined()
    expect(JSON.parse(fs.readFileSync(named as string, "utf8"))).toEqual({
      mcpServers: {
        apiweave: {
          type: "http",
          url: SESSION_URL,
          headers: { Authorization: "Bearer secret-token" },
        },
      },
    })
    expect(spawned?.args).toEqual(["--version"])
  })

  /** Qwen's shape: its own file grammar, selected by the definition. */
  it("writes the qwen file shape when the definition names it", async () => {
    const { spawned } = await seedAndLaunch({
      ...realExecutableAgent(),
      agentKey: "qwen-runner",
      mcpConfigArgs: ["--mcp-config", "{path}"],
      mcpConfigFormat: "qwen",
    })

    const flagIndex = spawned?.args.indexOf("--mcp-config") ?? -1
    expect(flagIndex).toBeGreaterThan(-1)
    const named = String(spawned?.args[flagIndex + 1])
    expect(JSON.parse(fs.readFileSync(named, "utf8"))).toEqual({
      mcpServers: {
        apiweave: {
          httpUrl: SESSION_URL,
          headers: { Authorization: "Bearer secret-token" },
        },
      },
    })
  })

  /**
   * The briefing's promise follows the wiring, not the flavour: an agent wired
   * by variable alone is as wired as one wired by flag.
   */
  it("tells an env-wired agent the bridge is connected", async () => {
    await seedAndLaunch({
      ...realExecutableAgent(),
      agentKey: "gemini-runner",
      mcpConfigArgs: [],
      mcpConfigEnv: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: "{path}" },
      briefingArgs: ["--brief-file", "{path}"],
    })

    const briefIndex = pty.spawned[0]?.args.indexOf("--brief-file") ?? -1
    const briefing = fs.readFileSync(String(pty.spawned[0]?.args[briefIndex + 1]), "utf8")
    expect(briefing).not.toContain("without APIWeave's MCP server")
  })

  /** No bridge, no token on the environment — nothing half-wired survives. */
  it("sets no token variable when the bridge is off", async () => {
    const { spawned } = await seedAndLaunch(
      {
        ...realExecutableAgent(),
        agentKey: "codex-runner",
        mcpConfigArgs: ["-c", "mcp_servers.apiweave.url={url}"],
        mcpConfigEnv: { APIWEAVE_MCP_TOKEN: "{token}" },
      },
      false,
    )

    expect(spawned?.env["APIWEAVE_MCP_TOKEN"]).toBeUndefined()
    expect(spawned?.args).toEqual(["--version"])
    expect(mcpConfigFiles()).toHaveLength(0)
  })
})
