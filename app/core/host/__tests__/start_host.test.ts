import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { PrivilegedCalls } from "../privileged_calls"
import { startHost, type Host, type HostOptions } from "../start_host"
import { send, signIn } from "./browser"

let dir: string
const hosts: Host[] = []

beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-host-")))
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html>")
})
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

async function start(name: string, options: Partial<HostOptions> = {}): Promise<Host> {
  const host = await startHost({
    dataDir: path.join(dir, name),
    interfaceDir: dir,
    gitWorkerFile: path.join(dir, "git-worker.cjs"),
    version: "0.0.0-test",
    name,
    signedOutText: "Run <the program> again.",
    openExternal: async () => undefined,
    openFolder: async () => undefined,
    ...options,
  })
  hosts.push(host)
  return host
}

/**
 * Everything a host without the desktop app answers. A call added here is one
 * every host has, with no coding agent, update or git account behind it.
 */
const ROUTER: Readonly<Record<string, string>> = {
  app: "info revealDataFolder",
  assertions: "apply suggest validate",
  browser: "inspect",
  canvasSettings: "get set",
  environments: "create delete deleteVariable duplicate get list moveToWorkspace setDefault setVariable update",
  grpc: "discover",
  nodePresets: "create delete list update",
  onboarding: "clearSavedSetting dismissReleaseNotice finishSetup saveSettingForLater state",
  projects: "addWorkflow cancelRun create delete dryRun export get getRun import importPostman list listRuns listWorkflows moveToWorkspace previewPostman reorder reorderWorkflows run runFilm runReport update",
  runs: "acceptSnapshot cancel checkInputs clearHistory create createIterations createLoad delete film get getArtifact getLatest getLatestFailed getNodeResult getSnapshot history listByWorkflow listByWorkspace loadReport loadResult operations overview report wait workflowDetail",
  secrets: "delete duplicate list moveToScope publicKey resolve set",
  workflows: "attachToCollection create debugContext delete diagnose dryRun duplicate export get getRevision import importCurl importHar importOpenapi importOpenapiUrl importWsdl layout list listItems listRevisions moveToWorkspace nodeSchema patch reorder restoreRevision saveTemplates search searchNodes setEnvironment update",
  workspaces: "create delete get list map update",
}

const CALLS = [
  "browser:ackRecording", "browser:discardRecording", "browser:getSettings", "browser:listInstalled", "browser:recordAfter",
  "browser:recordingStatus", "browser:repickElement", "browser:rerecordFrom", "browser:setSettings", "browser:startRecording", "browser:stopRecording",
  "git:abandonMerge", "git:branchReview", "git:connectRemote", "git:createBranch", "git:deleteBranch", "git:discardLocalChanges",
  "git:disconnectRemote", "git:listBranches", "git:listRemoteBranches", "git:mergeIntoBase", "git:mergeRecordCommits", "git:mergeState",
  "git:openFromGit", "git:pendingChanges", "git:pullRequestPage", "git:resolveMerge", "git:saveMergePicks", "git:setMode", "git:status",
  "git:statusAll", "git:switchBranch", "git:syncNow", "git:track", "git:untrack", "git:untrackLoss", "git:updateFromBase",
  "network:get", "network:save",
  "oauth:authorize", "oauth:clear", "oauth:status",
  "storage:compact", "storage:getSettings", "storage:preview", "storage:purge", "storage:saveSettings", "storage:usage",
]

describe("a host of the web interface", () => {
  it("registers the calls of this list and refuses any other", async () => {
    const registered = vi.spyOn(PrivilegedCalls.prototype, "handleFrom")
    const host = await start("list")
    const calls = registered.mock.calls.map(([channel]) => channel).sort()
    registered.mockRestore()
    const expected = Object.entries(ROUTER).flatMap(([domain, actions]) => actions.split(" ").map((action) => `${domain}.${action}`))
    expect([...host.router.keys()].sort()).toEqual(expected.sort())
    expect(calls).toEqual(CALLS)

    const browser = await signIn(host.signInUrl())
    for (const channel of ["updates:check", "agents:launchEmbedded", "mcp:enable", "git:listAccounts", "git:signIn", "web:setEnabled"]) {
      await expect(browser.call(channel), channel).rejects.toThrow("only available in the desktop app")
    }
    await expect(browser.invoke("branches", "status", { workspaceId: "any" })).rejects.toThrow("branches.status")
    // No account signs in, so no `gh` or `glab` is asked for a token.
    await expect(browser.call("git:listRemoteBranches", "https://github.com/a/b.git", { provider: "github", host: "github.com", login: "a" })).rejects.toThrow(
      "no account service",
    )
  })

  it("keeps its browsers signed in while another host runs on this computer, and answers to its own name only", async () => {
    const first = await start("first")
    const one = await signIn(first.signInUrl())
    const second = await start("second")
    const two = await signIn(second.signInUrl())
    expect([one.origin, two.origin]).toEqual([expect.stringMatching(/^http:\/\/first\.localhost:\d+$/), expect.stringMatching(/^http:\/\/second\.localhost:\d+$/)])
    expect([await one.session(), await two.session()]).toEqual([204, 204])

    const asked = (origin: string, host: string) => send(origin, "/api/session", { headers: { Host: `${host}:${new URL(origin).port}`, Authorization: `Bearer ${one.token}` } })
    expect((await asked(one.origin, "second.localhost")).status).toBe(421)
    expect((await asked(one.origin, "apiweave.localhost")).status).toBe(421)
    expect((await asked(two.origin, "second.localhost")).status).toBe(401)

    // The same port again, so the browser finds its sign-in where it left it.
    await first.stop()
    const again = await start("first")
    expect(new URL(again.signInUrl()).origin).toBe(one.origin)
    expect(await one.session()).toBe(204)
  })

  it("tells a browser that is not signed in what the host says, as text", async () => {
    const host = await start("words")
    const page = await send(new URL(host.signInUrl()).origin, "/signed-out")
    expect(page.body).toContain("Run &#60;the program&#62; again.")
    expect(page.body).not.toContain("desktop app")
  })

  it("refuses a name that is not one label of a host name, before it writes anything", async () => {
    for (const name of ["", "a.b", "-a", "a-", "a b", "evil.example/", "xn--a", "a".repeat(64)]) {
      await expect(start("refused", { name, dataDir: path.join(dir, "refused") }), name).rejects.toThrow("cannot be a host name")
    }
    expect(fs.existsSync(path.join(dir, "refused"))).toBe(false)
  })

  it("does not wait for an answer about files when it is stopped", async () => {
    const asked: AbortSignal[] = []
    const host = await start("stopped", {
      runFiles: { folder: () => undefined, ask: (_request, signal) => new Promise(() => void asked.push(signal)) },
    })
    const browser = await signIn(host.signInUrl())
    const file = path.join(dir, "private.txt")
    fs.writeFileSync(file, "private")
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    const { workflowId } = await browser.invoke<{ workflowId: string }>("workflows", "create", {
      workspaceId,
      name: "Sends",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "send", type: "http-request", position: { x: 0, y: 0 }, config: { method: "POST", url: "http://127.0.0.1:9/", bodyType: "binary", fileUploads: [{ name: "f", type: "path", value: file, fieldName: "f" }] } },
      ],
      edges: [{ edgeId: "e", source: "start", target: "send" }],
    })
    const { runId } = await browser.invoke<{ runId: string }>("runs", "create", { workspaceId, workflowId })
    await vi.waitFor(() => expect(asked).toHaveLength(1))

    const stopping = Date.now()
    await host.stop()
    expect(Date.now() - stopping).toBeLessThan(1_500)
    expect(asked[0]!.aborted).toBe(true)
    // The word the desktop app has for a run it was quit under.
    const again = await signIn((await start("stopped")).signInUrl())
    expect(await again.invoke("runs", "get", { workspaceId, runId })).toMatchObject({ status: "interrupted" })
  })
})
