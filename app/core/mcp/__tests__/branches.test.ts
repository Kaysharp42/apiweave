import fs from "node:fs"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { AgentBranchChange } from "@shared/types/AgentBranchChange"
import { passthrough } from "../../git/__tests__/git_sync_harness"
import { networkDown, openDevice, type Device } from "../../git/__tests__/git_sync_devices"
import { makeBareRemote, makeSandbox } from "../../git/__tests__/git_test_utils"
import { GitSyncService } from "../../git/git_sync_service"
import { registerAllHandlers } from "../../ipc/handlers"
import { IpcRouter } from "../../ipc/router"
import { AgentRepository } from "../../repositories"
import { AgentBranchGuard } from "../agent_branch_guard"
import { guardedCall } from "../guarded_call"
import { createMcpBenchmarkRuntime } from "../harness/services"
import type { McpBenchmarkRuntime } from "../harness/types"
import { McpHost } from "../host"
import { MCP_TOOLS, toolName } from "../tools"

let device: Device
let runtime: McpBenchmarkRuntime
let router: IpcRouter
let sync: GitSyncService
let guard: AgentBranchGuard
let host: McpHost | null = null
let url = ""
let token = ""
let workspaceId = ""
let notices: AgentBranchChange[]
/** What the window answers when asked to save its canvas edits. */
let windowSaved = true
/** What the user does while the window is being asked. */
let meanwhile: (() => Promise<unknown>) | undefined
const clients: Client[] = []
/** The remote says nothing: a fetch or a question waits until it is given up on. */
let silent = false
let held = false
/** Every call to the remote, marked when it was made while the window's saves were held. */
let network: string[] = []
/** What a push does instead of, or after, pushing. */
/** Set to make the next push of the open branch fail, after doing this. */
let branchPush: (() => void) | undefined
let pushing: ((push: () => Promise<void>, signal: AbortSignal | undefined) => Promise<void>) | undefined
const unheard = <T>(signal: AbortSignal | undefined): Promise<T> =>
  new Promise((_resolve, reject) => {
    if (signal === undefined) reject(networkDown())
    else signal.addEventListener("abort", () => reject(networkDown()))
  })

beforeEach(async () => {
  const sandbox = makeSandbox()
  // A device's repositories report their writes to its sync service, as the app's do.
  silent = false
  held = false
  network = []
  pushing = undefined
  branchPush = undefined
  const wrap: Parameters<typeof openDevice>[2] = (git) => ({
    ...passthrough(git),
    fetch: (directory, remote, options) => {
      network.push(held ? "fetch held" : "fetch")
      return silent ? unheard(options?.signal) : git.fetch(directory, remote, options)
    },
    push: (directory, remote, branch, options) => {
      if (branchPush === undefined) return git.push(directory, remote, branch, options)
      branchPush()
      return Promise.reject(networkDown())
    },
    pushRef: (directory, remote, branch, oid, options) => {
      network.push(held ? "push held" : "push")
      const push = (): Promise<void> => git.pushRef(directory, remote, branch, oid, options)
      return pushing === undefined ? push() : pushing(push, options?.signal)
    },
    listRemoteHeads: (remote, options) => (silent ? unheard(options?.signal) : git.listRemoteHeads(remote, options)),
  })
  device = openDevice(sandbox, "a", wrap, { busyWith: (id) => guard.busyWith(id) })
  sync = device.sync
  const { repositories } = device
  runtime = createMcpBenchmarkRuntime({ db: device.db, repositories: { ...repositories, nodePresets: repositories.presets } })
  guard = newGuard()
  notices = []
  windowSaved = true
  meanwhile = undefined
  router = new IpcRouter()
  registerAllHandlers(router, {
    ...runtime.deps,
    branches: {
      git: () => sync,
      withWindowEdits: async (_workspaceId, work) => {
        await meanwhile?.()
        held = true
        try {
          return await work(windowSaved)
        } finally {
          held = false
        }
      },
      onAgentBranch: (change) => void notices.push(change),
    },
  })
  workspaceId = device.repositories.workspaces.create({ name: "Acme", slug: "acme" }).workspaceId
  await sync.track(workspaceId)
})

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
  await host?.stop()
  host = null
})

/** What the app makes of its guard at each start. */
function newGuard(): AgentBranchGuard {
  const { repositories, db } = device
  return new AgentBranchGuard({
    openBranch: (id) => repositories.workspaceGit.get(id)?.branch ?? null,
    workflowName: (id) => repositories.workflows.getById(id)?.name ?? null,
    launches: new AgentRepository(db.kvStore),
  })
}

/** A launch the app made: its session row, briefed with `branch`. */
function launched(branch: string): string {
  const agents = new AgentRepository(device.db.kvStore)
  const { sessionId } = agents.createSession({ workspaceId, agentKey: "claude", launchMode: "external", status: "exited", cwd: "/" })
  guard.bind(sessionId, workspaceId, branch)
  return sessionId
}

async function restartApp(): Promise<void> {
  await host!.stop()
  guard = newGuard()
  await startHost()
}

async function startHost(idleTimeoutMs?: number): Promise<void> {
  host = new McpHost({
    router,
    guard,
    tokenFilePath: path.join(makeSandbox().root, "token.json"),
    version: "test",
    preferredPort: 0,
    ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }),
  })
  const info = await host.start()
  token = info.token
  url = host.getConfig()!.url
}

interface Agent {
  readonly call: (name: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; text: string; result: Record<string, unknown> }>
  /** The client's own DELETE. */
  readonly disconnect: () => Promise<void>
}

async function connect(id: string, name = "claude-code"): Promise<Agent> {
  const transport = new StreamableHTTPClientTransport(new URL(`${url}?client=${id}`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  const client = new Client({ name, version: "1" })
  await client.connect(transport as never)
  clients.push(client)
  return {
    call: async (tool, args = {}) => {
      const result = await client.callTool({ name: tool, arguments: { workspaceId, ...args } })
      const content = result.content as Array<{ text?: string }>
      const structured = result.structuredContent as { result?: Record<string, unknown> } | undefined
      return { ok: result.isError !== true, text: content[0]?.text ?? "", result: structured?.result ?? {} }
    },
    disconnect: async () => {
      await transport.terminateSession()
      await client.close()
    },
  }
}

const workflowCount = async (): Promise<number> => (await runtime.deps.workflows.list(workspaceId, true)).total

describe("agents and branches", () => {
  it("opens or creates a branch, and tells the window only when the branch changed", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")

    const created = await agent.call("branches_use", { branch: "feat" })
    expect(created.result, created.text).toEqual({ branch: "feat", mainBranch: "main", previousBranch: "main", created: true })
    await agent.call("branches_use", { branch: "feat" })
    expect(notices).toEqual([{ workspaceId, agent: "claude-code", branch: "feat", previousBranch: "main", created: true, merged: false }])

    windowSaved = false
    const unsaved = await agent.call("branches_use", { branch: "main" })
    expect(unsaved.ok).toBe(false)
    expect(unsaved.text).toContain("unsaved")
    windowSaved = true
    expect((await agent.call("branches_use", { branch: "main" })).result).toMatchObject({ branch: "main", created: false })

    const status = await agent.call("branches_status")
    expect(status.result).toMatchObject({ tracked: true, branch: "main", mainBranch: "main", changes: [], moreBranches: 0 })
    expect(status.result["branches"]).toEqual([expect.objectContaining({ name: "main", open: true }), expect.objectContaining({ name: "feat", open: false })])
  })

  it("refuses a write once the user moved the workspace, until the agent is told which branch", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("workflows_search")
    await sync.createBranch(workspaceId, "feat")
    // Seeing where the workspace is now does not move the agent there.
    await agent.call("branches_status")

    const refused = await agent.call("workflows_create", { name: "Login" })
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('working on \\"main\\"')
    expect(refused.text).toContain("Nothing was changed")
    expect(await workflowCount()).toBe(0)

    await agent.call("branches_use", { branch: "feat" })
    expect((await agent.call("workflows_create", { name: "Login" })).ok).toBe(true)
  })

  it("remembers a client across an evicted session, and forgets it when it disconnects", async () => {
    await startHost(50)
    await (await connect("agent-aaaaaaaa")).call("workflows_search")
    await expect.poll(() => host!.getSessionCount()).toBe(0)
    await sync.createBranch(workspaceId, "feat")

    const back = await connect("agent-aaaaaaaa")
    expect((await back.call("workflows_create", { name: "Login" })).ok).toBe(false)

    await back.disconnect()
    expect((await (await connect("agent-aaaaaaaa")).call("workflows_create", { name: "Login" })).ok).toBe(true)
  })

  it("shows who changed something lately, and lets another agent switch all the same", async () => {
    await startHost()
    const writer = await connect("agent-aaaaaaaa", "codex")
    const workflow = await writer.call("workflows_create", { name: "Login" })
    expect(workflow.ok, workflow.text).toBe(true)
    expect(guard.atWork(workspaceId)).toMatchObject({ agent: "codex", workflowName: "Login" })

    const other = await connect("agent-bbbbbbbb")
    expect((await other.call("branches_use", { branch: "feat" })).ok).toBe(true)
    expect((await writer.call("workflows_create", { name: "Logout" })).text).toContain("Call branches_use")

    // A client that disconnects is no longer shown.
    await other.disconnect()
    expect(guard.atWork(workspaceId)).toBeNull()
  })

  it("keeps the branch where it is while an agent's change is under way", async () => {
    let finish = (): void => undefined
    const writing = guardedCall(
      { guard, client: () => "agent-aaaaaaaa" },
      router,
      MCP_TOOLS.find((spec) => toolName(spec) === "workflows_create")!,
      { workspaceId },
      "codex",
      () => new Promise((resolve) => (finish = () => resolve({ ok: true, data: {} }))),
    )

    await expect(sync.createBranch(workspaceId, "feat")).rejects.toThrow("An agent is making a change here.")
    finish()
    await writing
    await expect(sync.createBranch(workspaceId, "feat")).resolves.toMatchObject({ branch: "feat" })
  })

  it("refuses the web interface, and says why an untracked workspace has no branches", async () => {
    const web = await router.dispatch({ domain: "branches", action: "status", payload: { workspaceId } })
    expect(web).toMatchObject({ ok: false, error: { code: "conflict" } })

    await sync.untrack(workspaceId)
    const asAgent = (action: string, payload: Record<string, unknown>) =>
      router.dispatch({ domain: "branches", action, payload }, { agent: "codex" })
    await expect(asAgent("status", { workspaceId })).resolves.toMatchObject({ ok: true, data: { tracked: false } })
    const use = await asAgent("use", { workspaceId, branch: "feat" })
    expect(use.ok ? "" : use.error.message).toContain("no version history")
  })

  it.each(["auto", "manual"] as const)("leaves uncommitted work on the branch it was made on when an agent creates one (%s)", async (mode) => {
    await sync.setMode(workspaceId, mode)
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    device.repositories.workflows.create({ workspaceId, name: "The user's" })
    await agent.call("workflows_create", { name: "The agent's" })

    await agent.call("branches_use", { branch: "feat" })
    expect(await workflowCount()).toBe(2)
    await sync.switchBranch(workspaceId, "main")
    expect(await workflowCount()).toBe(2)
  })

  it("creates a branch for an agent while the remote is silent, with the work on both", async () => {
    await sync.connectRemote(workspaceId, makeBareRemote(makeSandbox(), "silent.git").url)
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("workflows_create", { name: "The agent's" })
    silent = true

    const created = await agent.call("branches_use", { branch: "feat" })
    expect(created.result, created.text).toMatchObject({ branch: "feat", created: true })
    expect(await workflowCount()).toBe(1)
    await sync.switchBranch(workspaceId, "main")
    expect(await workflowCount()).toBe(1)
  })

  it("does nothing when the user moves the workspace while it is being asked", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("branches_use", { branch: "main" })
    meanwhile = () => sync.createBranch(workspaceId, "users")

    const switching = await agent.call("branches_use", { branch: "feat" })
    expect(switching.ok, switching.text).toBe(false)
    expect(device.repositories.workspaceGit.get(workspaceId)?.branch).toBe("users")

    meanwhile = () => sync.switchBranch(workspaceId, "main")
    const creating = await agent.call("branches_use", { branch: "another" })
    expect(creating.ok, creating.text).toBe(false)
    expect((await sync.listBranches(workspaceId)).map(({ name }) => name)).not.toContain("another")
  })

  const named = (id: string): string | undefined => device.repositories.workflows.getById(id)?.name

  it("merges the open branch into main, updating it first when main has moved on", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("workflows_create", { name: "On feat" })
    await sync.switchBranch(workspaceId, "main")
    device.repositories.workflows.create({ workspaceId, name: "On main" })
    await sync.switchBranch(workspaceId, "feat")

    const other = await agent.call("branches_merge", { branch: "main" })
    expect(other.ok).toBe(false)
    expect(other.text).toContain('\\"feat\\"')

    const merged = await agent.call("branches_merge", { deleteBranch: true })
    expect(merged.result, merged.text).toMatchObject({ merged: true, branch: "main", mergedBranch: "feat", deleted: true, upgradesBase: false })
    expect(await workflowCount()).toBe(2)
    expect(notices.at(-1)).toMatchObject({ branch: "main", previousBranch: "feat", merged: true })
    // The agent went to main with the merge.
    expect((await agent.call("workflows_create", { name: "After" })).ok).toBe(true)
  })

  it("returns the conflicts, and merges once they are picked", async () => {
    const { workflowId } = device.repositories.workflows.create({ workspaceId, name: "Shared" })
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    device.repositories.workflows.update(workflowId, { name: "Ours" })
    await sync.switchBranch(workspaceId, "main")
    device.repositories.workflows.update(workflowId, { name: "Theirs" })
    await sync.switchBranch(workspaceId, "feat")

    const stopped = await agent.call("branches_merge")
    expect(stopped.result, stopped.text).toMatchObject({ merged: false, branch: "feat", moreConflicts: 0 })
    const [conflict] = stopped.result["conflicts"] as Array<{ recordId: string; path: string; ours: unknown; theirs: unknown }>
    expect(conflict).toMatchObject({ ours: "Ours", theirs: "Theirs" })

    const cancelled = await agent.call("branches_merge", { cancel: true })
    expect(cancelled.result, cancelled.text).toMatchObject({ merged: false, branch: "feat" })
    await agent.call("branches_merge")

    const merged = await agent.call("branches_merge", { picks: [{ recordId: conflict!.recordId, path: conflict!.path, side: "ours" }] })
    expect(merged.result, merged.text).toMatchObject({ merged: true, branch: "main" })
    expect(named(workflowId)).toBe("Ours")
  })

  it("says a protected main needs a pull request, and leaves main as it was", async () => {
    const remote = makeBareRemote(makeSandbox(), "shared.git")
    await sync.connectRemote(workspaceId, remote.url)
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("workflows_create", { name: "On feat" })
    fs.writeFileSync(
      path.join(remote.dir, "hooks", "pre-receive"),
      '#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && { echo "protected branch" >&2; exit 1; }; done\nexit 0\n',
      { mode: 0o755 },
    )

    const refused = await agent.call("branches_merge")
    expect(refused.result, refused.text).toMatchObject({ merged: false, branch: "feat" })
    expect(refused.result["message"]).toContain("pull request")
  })

  it("refuses a merge once the workspace moved, and keeps a branch with unmerged work", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("workflows_create", { name: "On feat" })
    await sync.switchBranch(workspaceId, "main")

    const moved = await agent.call("branches_merge")
    expect(moved.ok).toBe(false)
    expect(moved.text).toContain("Nothing was changed")

    const unmerged = await agent.call("branches_delete", { branch: "feat" })
    expect(unmerged.ok).toBe(false)
    expect(unmerged.text).toContain("only the user")
    await sync.createBranch(workspaceId, "empty")
    await sync.switchBranch(workspaceId, "main")
    expect((await agent.call("branches_delete", { branch: "empty" })).result).toEqual({ deleted: true, branch: "empty" })
  })

  /** A branch "feat" with one workflow of its own, open, on a workspace with a remote. */
  async function featOnRemote(): Promise<Agent> {
    await sync.connectRemote(workspaceId, makeBareRemote(makeSandbox(), "shared.git").url)
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("workflows_create", { name: "On feat" })
    network = []
    return agent
  }

  it("starts a branch from the one it is told to, and says when it starts from another's work", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "wip" })
    device.repositories.workflows.create({ workspaceId, name: "Unfinished" })

    const fromMain = await agent.call("branches_use", { branch: "login", from: "main" })
    expect(fromMain.result, fromMain.text).not.toHaveProperty("startedFrom")
    expect(await workflowCount()).toBe(0)
    expect(notices.at(-1)).toMatchObject({ branch: "login", created: false })
    await agent.call("branches_use", { branch: "wip" })
    expect(await workflowCount()).toBe(1)

    const fromWip = await agent.call("branches_use", { branch: "other" })
    expect(fromWip.result, fromWip.text).toMatchObject({ created: true, startedFrom: "wip" })
    expect(fromWip.result["message"]).toContain('from: "main"')
  })

  it.each(["use", "merge"])("changes nothing for a %s call that was cancelled", async (action) => {
    await featOnRemote()
    const cancel = new AbortController()
    meanwhile = async () => cancel.abort()
    const payload = action === "use" ? { workspaceId, branch: "another" } : { workspaceId }
    await expect(router.dispatch({ domain: "branches", action, payload }, { agent: "codex", signal: cancel.signal })).rejects.toThrow()

    expect(device.repositories.workspaceGit.get(workspaceId)?.branch).toBe("feat")
    expect(network.filter((call) => call.startsWith("push"))).toEqual([])
    expect((await sync.listBranches(workspaceId)).map(({ name }) => name)).not.toContain("another")
  })

  it("holds the window's saves only to change records, and merges what is saved before that", async () => {
    const agent = await featOnRemote()
    await sync.switchBranch(workspaceId, "main")
    device.repositories.workflows.create({ workspaceId, name: "On main" })
    await sync.switchBranch(workspaceId, "feat")
    network = []
    let asked = 0
    // The window saves an edit each time it is asked, a few times over.
    meanwhile = async () => {
      if (++asked <= 3) device.repositories.workflows.create({ workspaceId, name: `Typed ${asked}` })
    }

    const merged = await agent.call("branches_merge")

    expect(merged.result, merged.text).toMatchObject({ merged: true })
    expect(network.filter((call) => call === "fetch held")).toEqual([])
    expect(await workflowCount()).toBe(2 + Math.min(asked, 3))
  })

  it("gives up on an unanswered push, and finishes the merge when asked again", async () => {
    const agent = await featOnRemote()
    // It reaches main, and no answer comes back.
    pushing = async (push, signal) => {
      await push()
      await unheard(signal)
    }

    const unknown = await agent.call("branches_merge")
    expect(unknown.ok).toBe(false)
    expect(unknown.text).toContain("may or may not")

    pushing = undefined
    const again = await agent.call("branches_merge")
    expect(again.result, again.text).toMatchObject({ merged: true, branch: "main" })
  }, 120_000)

  it("hides the credentials in the pieces a conflict holds", async () => {
    const nodes = (mark: string) => [
      { nodeId: "g", type: "grpc" as const, position: { x: 0, y: 0 }, config: { target: "h:1", message: JSON.stringify({ password: `Zq7hunter2Wx-${mark}` }) } },
      { nodeId: "b", type: "browser" as const, position: { x: 0, y: 0 }, config: { action: "fill" as const, locator: { kind: "label" as const, value: "Password" }, value: `Zq7hunter2Wx-${mark}` } },
    ]
    const variables = (mark: string) => ({ db_pass: `Zq7hunter2Wx-${mark}` })
    const { workflowId } = device.repositories.workflows.create({ workspaceId, name: "Shared", nodes: nodes("base"), variables: variables("base") })
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    device.repositories.workflows.update(workflowId, { nodes: nodes("ours"), variables: variables("ours") })
    await sync.switchBranch(workspaceId, "main")
    device.repositories.workflows.update(workflowId, { nodes: nodes("theirs"), variables: variables("theirs") })
    await sync.switchBranch(workspaceId, "feat")

    const stopped = await agent.call("branches_merge")
    expect(stopped.result["conflicts"], stopped.text).toHaveLength(3)
    expect(stopped.text).not.toContain("Zq7hunter2Wx")

    const [first] = stopped.result["conflicts"] as Array<{ recordId: string }>
    const saved = await agent.call("branches_merge", { picks: [{ recordId: first!.recordId, path: "variables.db_pass", value: "Zq7hunter2Wx-mine" }] })
    expect(saved.result["picks"], saved.text).toHaveLength(1)
    expect(saved.text).not.toContain("Zq7hunter2Wx")
  })

  /** `count` workflows renamed both on "feat" and on main, with "feat" open. */
  async function conflicts(count: number): Promise<Agent> {
    const ids = Array.from({ length: count }, (_, at) => device.repositories.workflows.create({ workspaceId, name: `Shared ${at}` }).workflowId)
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    for (const id of ids) device.repositories.workflows.update(id, { name: `Ours ${id}` })
    await sync.switchBranch(workspaceId, "main")
    for (const id of ids) device.repositories.workflows.update(id, { name: `Theirs ${id}` })
    await sync.switchBranch(workspaceId, "feat")
    return agent
  }

  type Listed = Array<{ recordId: string; path: string }>
  const ours = (listed: unknown) => (listed as Listed).map(({ recordId, path }) => ({ recordId, path, side: "ours" }))

  it("reaches the conflicts past the first fifty", async () => {
    const agent = await conflicts(51)
    const first = await agent.call("branches_merge")
    expect(first.result, first.text).toMatchObject({ moreConflicts: 1, pickedConflicts: 0 })

    const second = await agent.call("branches_merge", { picks: ours(first.result["conflicts"]) })
    expect(second.result, second.text).toMatchObject({ pickedConflicts: 50, moreConflicts: 0 })
    expect(second.result["conflicts"]).toHaveLength(1)

    const third = await agent.call("branches_merge", { picks: ours(second.result["conflicts"]) })
    expect(third.result, third.text).toMatchObject({ merged: true })
  }, 180_000)

  it("returns the picks the user saved, and says why a resolve failed", async () => {
    const agent = await conflicts(1)
    await sync.updateFromBase(workspaceId)
    const [conflict] = (await sync.mergeState(workspaceId)).conflicts
    await sync.saveMergePicks(workspaceId, [{ recordId: conflict!.recordId, path: conflict!.path, side: "theirs" }])

    const shown = await agent.call("branches_merge")
    expect(shown.result, shown.text).toMatchObject({ pickedConflicts: 1, picks: [{ side: "theirs" }] })
    const refusedUse = await agent.call("branches_use", { branch: "main" })
    expect(refusedUse.text).not.toContain("cancel: true")

    const refused = await agent.call("branches_merge", {
      picks: [{ recordId: conflict!.recordId, path: conflict!.path, value: "x".repeat(3_000_000) }],
    })
    expect(refused.ok, refused.text).toBe(false)
    expect(refused.text).toContain("bytes")
  })

  it("keeps a second process of one session from moving the first one's memory", async () => {
    await startHost()
    const parent = await connect("agent-aaaaaaaa")
    await parent.call("workflows_search")
    const nested = await connect("agent-aaaaaaaa")
    await nested.call("branches_use", { branch: "feat" })

    expect((await parent.call("workflows_create", { name: "Login" })).ok).toBe(false)
  })

  it("starts a launched agent's process on the branch of its launch", async () => {
    await startHost()
    const session = launched("main")
    await sync.createBranch(workspaceId, "feat")

    const agent = await connect(`agent-bbbbbbbb&session=${session}`)
    expect((await agent.call("workflows_create", { name: "Login" })).text).toContain("moved to another branch")
  })

  it("keeps a launched agent on the branch it opened when it reconnects as another client", async () => {
    await startHost()
    const session = launched("main")
    const agent = await connect(`agent-bbbbbbbb&session=${session}`)
    await agent.call("branches_use", { branch: "feat" })

    const again = await connect(`agent-cccccccc&session=${session}`)
    const written = await again.call("workflows_create", { name: "Login" })
    expect(written.ok, written.text).toBe(true)
  })

  it("holds a launched agent to the branch of its launch after the app restarts", async () => {
    await startHost()
    const session = launched("feat")
    await restartApp()

    // "main" is open.
    const agent = await connect(`agent-bbbbbbbb&session=${session}`)
    expect((await agent.call("workflows_create", { name: "Login" })).text).toContain('working on \\"feat\\"')
  })

  it("holds it to the branch it had moved to, after the app restarts", async () => {
    await startHost()
    const session = launched("main")
    await (await connect(`agent-bbbbbbbb&session=${session}`)).call("branches_use", { branch: "feat" })
    await restartApp()
    await sync.createBranch(workspaceId, "users", "main")

    const again = await connect(`agent-cccccccc&session=${session}`)
    expect((await again.call("workflows_create", { name: "Login" })).text).toContain('working on \\"feat\\"')
  })

  it("keeps a launch's branch to its own workspace", async () => {
    await startHost()
    const session = launched("feat")
    const other = device.repositories.workspaces.create({ name: "Other", slug: "other" }).workspaceId
    await sync.track(other)

    const agent = await connect(`agent-bbbbbbbb&session=${session}`)
    const there = await agent.call("workflows_create", { workspaceId: other, name: "There" })
    expect(there.ok, there.text).toBe(true)
    await agent.call("branches_use", { workspaceId: other, branch: "theirs" })

    await restartApp()
    const again = await connect(`agent-cccccccc&session=${session}`)
    expect((await again.call("workflows_create", { name: "Here" })).text).toContain('working on \\"feat\\"')
  })

  // A launcher names its session beside its own id; a custom agent given the address names only the session.
  it.each([
    ["through the launcher", (session: string) => `agent-bbbbbbbb&session=${session}`],
    ["by the address", (session: string) => session],
  ])("refuses the first write once, when a launch's session was removed from the list: %s", async (_, named) => {
    await startHost()
    const session = launched("feat")
    new AgentRepository(device.db.kvStore).deleteSession(session)
    await restartApp()

    // "main" is open.
    const agent = await connect(named(session))
    expect((await agent.call("workflows_search")).ok).toBe(true)
    expect((await agent.call("workflows_create", { name: "Login" })).text).toContain("Call branches_use")
    const again = await agent.call("workflows_create", { name: "Login" })
    expect(again.ok, again.text).toBe(true)
  })

  it("keeps the branch a launch moved to, also where its briefing named none", async () => {
    await startHost()
    const { sessionId } = new AgentRepository(device.db.kvStore).createSession({ workspaceId, agentKey: "claude", launchMode: "external", status: "exited", cwd: "/" })
    await (await connect(`agent-bbbbbbbb&session=${sessionId}`)).call("branches_use", { branch: "feat" })
    await restartApp()
    await sync.createBranch(workspaceId, "users", "main")

    const again = await connect(`agent-cccccccc&session=${sessionId}`)
    expect((await again.call("workflows_create", { name: "Login" })).text).toContain('working on \\"feat\\"')
  })

  it("merges and builds on the branch the agent works on, not one the user opened meanwhile", async () => {
    await startHost()
    const agent = await connect("agent-aaaaaaaa")
    await agent.call("branches_use", { branch: "feat" })
    await agent.call("workflows_create", { name: "On feat" })
    await sync.createBranch(workspaceId, "users", "main")

    // The user's switch landed after the guard's check: the handler is told the agent's branch.
    const merge = await router.dispatch({ domain: "branches", action: "merge", payload: { workspaceId } }, { agent: "codex", agentBranch: "feat" })
    expect(merge.ok ? "" : merge.error.message).toContain('working on "feat", and "users" is open now')

    const next = await agent.call("branches_use", { branch: "next" })
    expect(next.result, next.text).toMatchObject({ branch: "next", created: true, startedFrom: "feat" })
    expect(await workflowCount()).toBe(1)
  })

  it("puts the agent on the branch that was opened, not the spelling it asked for", async () => {
    await sync.createBranch(workspaceId, "Feature/b")
    const spec = MCP_TOOLS.find((tool) => toolName(tool) === "branches_use")!

    await guardedCall({ guard, client: () => "agent-aaaaaaaa" }, router, spec, { workspaceId, branch: "feature/b" }, "codex", async () => ({
      ok: true,
      data: { branch: "Feature/b" },
    }))

    expect(guard.movedRefusal("agent-aaaaaaaa", workspaceId)).toBeNull()
  })

  it.each(["use", "merge"])("does not move the agent with a cancelled %s call that finished all the same", async (action) => {
    await sync.createBranch(workspaceId, "feat")
    const spec = MCP_TOOLS.find((tool) => toolName(tool) === `branches_${action}`)!
    const session = { guard, client: () => "agent-aaaaaaaa" }
    guard.see("agent-aaaaaaaa", workspaceId)
    const cancel = new AbortController()

    await guardedCall(
      session,
      router,
      spec,
      { workspaceId, branch: "main" },
      "codex",
      async () => {
        await sync.switchBranch(workspaceId, "main")
        cancel.abort()
        return { ok: true, data: { branch: "main" } }
      },
      cancel.signal,
    )

    expect(guard.movedRefusal("agent-aaaaaaaa", workspaceId)).toContain("moved to another branch")
  })

  it("keeps showing a conflict whose stored pick does not fit, with the reason", async () => {
    const agent = await conflicts(1)
    const first = await agent.call("branches_merge")
    const [conflict] = first.result["conflicts"] as Listed

    const bad = await agent.call("branches_merge", { picks: [{ ...ours([conflict])[0]!, side: undefined, value: 123 }] })
    const listed = bad.result["conflicts"] as Array<Listed[number] & { invalid?: string }>
    expect(listed, bad.text).toHaveLength(1)
    expect(listed[0]!.invalid).toBeDefined()

    const fixed = await agent.call("branches_merge", { picks: ours([listed[0]!, conflict]) })
    expect(fixed.result, fixed.text).toMatchObject({ merged: true })
  })

  it("starts a reconnecting client's second session on the branch its first one is on", async () => {
    await startHost()
    const first = await connect("agent-aaaaaaaa")
    await first.call("branches_use", { branch: "feat" })
    const again = await connect("agent-aaaaaaaa")
    await sync.switchBranch(workspaceId, "main")

    expect((await again.call("workflows_create", { name: "Login" })).ok).toBe(false)
    await sync.switchBranch(workspaceId, "feat")
    expect((await again.call("workflows_create", { name: "Login" })).ok).toBe(true)
  })

  it("records a write that was given up on, as it may have happened", async () => {
    const abandoned = guardedCall(
      { guard, client: () => "agent-aaaaaaaa" },
      router,
      MCP_TOOLS.find((spec) => toolName(spec) === "workflows_create")!,
      { workspaceId },
      "codex",
      () => Promise.reject(new DOMException("gave up", "AbortError")),
    )
    await expect(abandoned).rejects.toThrow("gave up")
    expect(guard.atWork(workspaceId)).toMatchObject({ agent: "codex" })
  })

  it("has every guarded write tool name the workspace it writes", () => {
    // Each of these may run without one: see UNGUARDED_WRITES.
    const unnamed = MCP_TOOLS.filter((spec) => {
      const input = router.getRegistration(spec.domain, spec.action)!.input
      return spec.intent === "write" && !("shape" in input && "workspaceId" in (input.shape as object))
    }).map(toolName)
    expect(unnamed).toEqual(["workspaces_create"])
  })
})
