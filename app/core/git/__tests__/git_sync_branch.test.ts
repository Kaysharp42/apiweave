import { execFileSync } from "node:child_process"
import { readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { createServer, type AddressInfo, type Socket } from "node:net"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { environmentDocument, fileText, presetDocument, WORKSPACE_FILE } from "@shared/workspace-repo/format"
import { PendingLayouts } from "../../mcp/pendingLayouts"
import { RunRepository } from "../../repositories"
import { readWorkspaceTree, writeWorkspaceTree } from "../workspace_tree"
import { renameConflict, sharedPair } from "./git_sync_devices"
import { openHarness, passthrough, type Harness } from "./git_sync_harness"
import { makeBareRemote, rawGit } from "./git_test_utils"

async function trackedHarness(): Promise<Harness> {
  const harness = openHarness()
  await harness.sync.track(harness.workspaceId)
  return harness
}

function binding(harness: Harness) {
  const row = harness.repositories.workspaceGit.get(harness.workspaceId)
  if (row === undefined) throw new Error("the workspace is not tracked")
  return row
}

/** A bare repository holding the workspace's `main`, connected and synced. */
async function connectedHarness(): Promise<{ readonly harness: Harness; readonly remote: { readonly dir: string; readonly url: string } }> {
  const harness = await trackedHarness()
  const remote = makeBareRemote(harness.sandbox, "branches.git")
  await harness.sync.connectRemote(harness.workspaceId, remote.url)
  return { harness, remote }
}

/**
 * Add a branch to the connected remote, from a clone of its `from`, with
 * `edit` applied to the workspace tree. The app's own clone is not touched.
 */
async function addBranch(harness: Harness, name: string, edit: (files: Map<string, string>) => void, from = "main"): Promise<void> {
  const remoteUrl = binding(harness).remoteUrl
  if (remoteUrl === null) throw new Error("the workspace has no remote")
  const work = path.join(harness.sandbox.root, `branch-work-${name}`)
  await harness.git.clone(remoteUrl, work)
  await harness.git.checkout(work, name, `origin/${from}`)
  const files = await readWorkspaceTree(work)
  edit(files)
  await writeWorkspaceTree(work, files)
  await harness.git.add(work, ["."])
  await harness.git.commit(work, `Add branch ${name}`)
  await harness.git.push(work, "origin", name)
}

function editWorkspace(files: Map<string, string>, edit: (workspace: Record<string, unknown>) => void): void {
  const text = files.get(WORKSPACE_FILE)
  if (text === undefined) throw new Error("the tree holds no workspace.json")
  const workspace = JSON.parse(text) as Record<string, unknown>
  edit(workspace)
  files.set(WORKSPACE_FILE, fileText(workspace))
}

/** A connected workspace with a workflow and its run, deleted on main while only a branch of the remote still has it. */
async function remoteOnlyHarness() {
  const { harness, remote } = await connectedHarness()
  const { workspaceId, sync, repositories, db } = harness
  const workflow = repositories.workflows.create({ workspaceId, name: "Login" }).workflowId
  const run = new RunRepository(db.kvStore).create({ workspaceId, workflowId: workflow, status: "completed" }).runId
  await sync.syncNow(workspaceId)
  await addBranch(harness, "theirs", (files) => editWorkspace(files, (workspace) => (workspace["description"] = "Theirs")))
  await sync.listBranches(workspaceId, true)
  repositories.workflows.delete(workflow)
  await sync.syncNow(workspaceId)
  const runs = () => db.kvStore.query("SELECT id FROM runs WHERE workflow_id = ?", [workflow])
  return { harness, remote, workflow, run, runs }
}

describe("GitSyncService branches", () => {
  it("lists a remote's branches and its default before any clone", async () => {
    const { harness, remote } = await connectedHarness()
    await addBranch(harness, "feature", (files) => {
      editWorkspace(files, (workspace) => {
        workspace["description"] = "Feature branch"
      })
    })

    const list = await harness.sync.listRemoteBranches(remote.url)

    expect(list).toEqual({ branches: ["feature", "main"], defaultBranch: "main" })
  })

  it("fetches the remote's branches only with refresh, and marks one this device lacks", async () => {
    const { harness } = await connectedHarness()
    await addBranch(harness, "feature", () => undefined)
    const branch = (name: string, local: boolean) => ({
      name,
      local,
      lastAuthor: expect.stringMatching(/\S/),
      lastCommitAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    })

    expect(await harness.sync.listBranches(harness.workspaceId)).toEqual([branch("main", true)])
    expect(await harness.sync.listBranches(harness.workspaceId, true)).toEqual([branch("feature", false), branch("main", true)])
  })

  it("lists what it knows when the remote cannot be reached", async () => {
    const { harness, remote } = await connectedHarness()
    await harness.sync.createBranch(harness.workspaceId, "feature")
    rmSync(remote.dir, { recursive: true })

    expect(await harness.sync.listBranches(harness.workspaceId, true)).toMatchObject([{ name: "feature" }, { name: "main" }])
  })

  it("switches without waiting for a refresh stuck on the network", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories } = harness
    await harness.sync.createBranch(workspaceId, "feature")
    // A host that takes the connection and never answers.
    const sockets: Socket[] = []
    const host = createServer((socket) => {
      // Killing git resets the connection.
      socket.on("error", () => undefined)
      sockets.push(socket)
    })
    await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve))
    repositories.workspaceGit.setRemote(workspaceId, `https://127.0.0.1:${(host.address() as AddressInfo).port}/tests.git`, "feature", null)
    try {
      const refresh = harness.sync.listBranches(workspaceId, true)
      await vi.waitFor(() => expect(sockets).not.toHaveLength(0), { timeout: 10_000 })

      expect(await harness.sync.switchBranch(workspaceId, "main")).toMatchObject({ branch: "main" })
      expect(await refresh).toMatchObject([{ name: "feature" }, { name: "main" }])
    } finally {
      for (const socket of sockets) socket.destroy()
      host.close()
    }
  }, 30_000)

  it("keeps each branch's own order of the sidebar", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories } = harness
    const project = (name: string): string => repositories.collections.create({ workspaceId, name }).collectionId
    const [shop, billing] = [project("Shop"), project("Billing")]
    const listed = (): string[] => repositories.collections.listByWorkspace(workspaceId).items.map((item) => item.collectionId)
    const unordered = listed()
    const reversed = [...unordered].reverse()
    expect([...unordered].sort()).toEqual([shop, billing].sort())
    await sync.commitLocal(workspaceId, { message: "Add projects" })
    await sync.createBranch(workspaceId, "feature")

    repositories.workspaces.setListOrder(workspaceId, { projectOrder: reversed })
    await sync.switchBranch(workspaceId, "main")
    expect(listed()).toEqual(unordered)

    await sync.switchBranch(workspaceId, "feature")
    expect(listed()).toEqual(reversed)
  })

  it("switches to another branch, imports its tree, and switching back restores the first", async () => {
    const { harness } = await connectedHarness()
    expect(harness.repositories.workspaces.getById(harness.workspaceId)?.description).toBeNull()
    await addBranch(harness, "feature", (files) => {
      files.set("environments/feature-env--env-feature.json", fileText(environmentDocument({
        environmentId: "env-feature",
        name: "Feature env",
        description: null,
        swaggerDocUrl: null,
        baseEnvironmentId: null,
        variables: { region: "us" },
      }, { isDefault: true })))
      files.set("presets/feature-delay--preset-feature.json", fileText(presetDocument({
        presetId: "preset-feature",
        name: "Feature delay",
        nodeType: "delay",
        config: { duration: 123 },
      })))
      editWorkspace(files, (workspace) => {
        workspace["description"] = "Feature branch"
      })
    })

    const status = await harness.sync.switchBranch(harness.workspaceId, "feature")

    expect(status).toMatchObject({ branch: "feature", state: "idle", lastError: null })
    expect(binding(harness).branch).toBe("feature")
    expect((await harness.git.status(harness.dir)).branch).toBe("feature")
    expect(harness.repositories.workspaces.getById(harness.workspaceId)?.description).toBe("Feature branch")
    expect(harness.repositories.environments.getById("env-feature")?.variables).toEqual({ region: "us" })
    expect(harness.repositories.presets.getById("preset-feature")?.config).toEqual({ duration: 123 })
    expect(binding(harness).lastSyncedCommit).toBe((await harness.git.revParse(harness.dir, "origin/feature")))

    const back = await harness.sync.switchBranch(harness.workspaceId, "main")

    expect(back).toMatchObject({ branch: "main", state: "idle" })
    expect(harness.repositories.workspaces.getById(harness.workspaceId)?.description).toBeNull()
    expect(harness.repositories.environments.getById("env-feature")).toBeUndefined()
    expect(harness.repositories.presets.getById("preset-feature")).toBeUndefined()
  })

  it("keeps what a branch alone has, with its runs, versions and secrets, while another is open", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories, db } = harness
    const { workflows, environments, collections, presets } = repositories
    await harness.sync.createBranch(workspaceId, "feature")
    const project = collections.create({ workspaceId, name: "Payments" }).collectionId
    const workflow = workflows.create({ workspaceId, name: "Checkout", collectionId: project }).workflowId
    workflows.update(workflow, { name: "Checkout v2" })
    const environment = environments.create({ workspaceId, name: "Staging" }).environmentId
    const preset = presets.create({ workspaceId, name: "Wait", nodeType: "delay", config: { duration: 5 } }).presetId
    const runs = new RunRepository(db.kvStore)
    const run = runs.create({ workspaceId, workflowId: workflow, status: "completed" }).runId
    db.kvStore.set("INSERT INTO secrets_metadata (id, workspace_id, scopeType, scopeId, key, label) VALUES ('s1', ?, 'environment', ?, 'TOKEN', 'TOKEN')", [workspaceId, environment])
    const before = workflows.getById(workflow)

    await harness.sync.switchBranch(workspaceId, "main")

    expect(workflows.getById(workflow)).toBeUndefined()
    expect(workflows.listItems(workspaceId, true).items).toEqual([])
    expect(workflows.listSummaries(workspaceId, { query: "checkout" }, undefined, 10).items).toEqual([])
    expect(environments.listByWorkspace(workspaceId).items).toEqual([])
    expect(collections.listByWorkspace(workspaceId).items).toEqual([])
    expect(presets.listByWorkspace(workspaceId).items).toEqual([])
    expect(runs.listByWorkspace(workspaceId).items).toEqual([])

    await harness.sync.switchBranch(workspaceId, "feature")

    expect(workflows.getById(workflow)).toEqual(before)
    expect(workflows.revisions.list(workflow)).toHaveLength(1)
    expect(environments.getById(environment)?.name).toBe("Staging")
    expect(collections.getById(project)?.name).toBe("Payments")
    expect(presets.getById(preset)?.config).toEqual({ duration: 5 })
    expect(db.kvStore.query("SELECT id, branch FROM runs")).toEqual([{ id: run, branch: "feature" }])
    expect(db.kvStore.query("SELECT key FROM secrets_metadata WHERE scopeId = ?", [environment])).toEqual([{ key: "TOKEN" }])
  })

  it("does not stop tracking over records only another branch holds until those there are now are confirmed", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories, db } = harness
    const { workflows, environments, presets } = repositories
    const scratch = workflows.create({ workspaceId, name: "Scratch" }).workflowId
    await sync.commitLocal(workspaceId)
    workflows.delete(scratch)
    // Set aside by the user's own deletion: no other branch holds it, so there is nothing to confirm.
    expect(await sync.untrackLoss(workspaceId)).toBeNull()
    await sync.commitLocal(workspaceId)
    await sync.createBranch(workspaceId, "feature")
    workflows.create({ workspaceId, name: "Checkout" })
    const environment = environments.create({ workspaceId, name: "Staging" }).environmentId
    db.kvStore.set("INSERT INTO secrets_metadata (id, workspace_id, scopeType, scopeId, key, label) VALUES ('s1', ?, 'environment', ?, 'TOKEN', 'TOKEN')", [workspaceId, environment])
    await sync.switchBranch(workspaceId, "main")

    const seen = await sync.untrackLoss(workspaceId)
    expect(seen).toMatchObject({ branch: "main", workflows: 1, projects: 0, environments: 1, presets: 0 })
    await expect(sync.untrack(workspaceId)).rejects.toThrow("was not confirmed")

    // Another record set aside after the user was asked.
    await sync.switchBranch(workspaceId, "feature")
    presets.create({ workspaceId, name: "Wait", nodeType: "delay", config: { duration: 5 } })
    await sync.switchBranch(workspaceId, "main")
    await expect(sync.untrack(workspaceId, seen?.confirm)).rejects.toThrow("was not confirmed")
    expect(db.kvStore.query("SELECT key FROM secrets_metadata")).toEqual([{ key: "TOKEN" }])
    expect(binding(harness).branch).toBe("main")

    const now = await sync.untrackLoss(workspaceId)
    expect(now).toMatchObject({ workflows: 1, environments: 1, presets: 1 })
    expect(await sync.untrack(workspaceId, now?.confirm)).toMatchObject({ tracked: false })
    expect(db.kvStore.query("SELECT key FROM secrets_metadata")).toEqual([])
  })

  it("counts a record only the open branch's remote copy holds before stopping tracking, and keeps it through a disconnect", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, sync, repositories } = harness
    await sync.setMode(workspaceId, "manual")
    await sync.createBranch(workspaceId, "feature")
    const environment = repositories.environments.create({ workspaceId, name: "Staging" }).environmentId
    await sync.syncNow(workspaceId)
    // The pull request is merged on the host, which deletes the branch. Main here has not pulled.
    execFileSync("git", ["update-ref", "refs/heads/main", "refs/heads/feature"], { cwd: remote.dir })
    execFileSync("git", ["branch", "-D", "feature"], { cwd: remote.dir })
    await sync.switchBranch(workspaceId, "main")
    await sync.deleteBranch(workspaceId, "feature")

    expect(await sync.untrackLoss(workspaceId)).toMatchObject({ branch: "main", environments: 1 })
    await sync.disconnectRemote(workspaceId)
    expect(repositories.workspaceGit.listKept(workspaceId)).toEqual([environment])
  })

  it("commits under a record folder the repository spells in another case, and keeps what a branch holds there", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories, sandbox, dir, db, git } = harness
    const workflow = repositories.workflows.create({ workspaceId, name: "Login" }).workflowId
    await sync.commitLocal(workspaceId)
    // As a teammate renamed it; in two moves, for a disk that does not tell the names apart.
    rawGit(dir, sandbox.env, "mv", "workflows", "renaming")
    rawGit(dir, sandbox.env, "mv", "renaming", "Workflows")
    await git.commit(dir, "Case")
    repositories.workflows.update(workflow, { name: "Login v2" })
    await sync.commitLocal(workspaceId)
    await sync.createBranch(workspaceId, "feature")
    await sync.switchBranch(workspaceId, "main")

    repositories.workflows.delete(workflow)
    await sync.commitLocal(workspaceId)

    expect(db.kvStore.query("SELECT id FROM workflows WHERE id = ?", [workflow])).toEqual([{ id: workflow }])
  })

  it("names the branch whose .gitignore stops a merge, since undoing the merge takes the file away", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories, dir, git } = harness
    await sync.createBranch(workspaceId, "feature")
    await sync.switchBranch(workspaceId, "main")
    repositories.environments.create({ workspaceId, name: "Theirs" })
    await sync.commitLocal(workspaceId)
    writeFileSync(path.join(dir, ".gitignore"), "environments/\n")
    await git.add(dir, [".gitignore"])
    await git.commit(dir, "Ignore")
    await sync.switchBranch(workspaceId, "feature")
    // A commit of its own, so that the update is a merge and not a fast-forward.
    repositories.workflows.create({ workspaceId, name: "Mine" })
    await sync.commitLocal(workspaceId)

    await expect(sync.updateFromBase(workspaceId)).rejects.toThrow('Remove the rule "environments/" from .gitignore on main, then try again.')
  })

  it("does not switch away from an edit git ignores, which only the database holds", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories } = harness
    const { environments } = repositories
    const id = environments.create({ workspaceId, name: "Staging", variables: { host: "old" } }).environmentId
    await sync.commitLocal(workspaceId)
    await sync.createBranch(workspaceId, "feature")
    environments.update(id, { name: "QA" })
    await sync.commitLocal(workspaceId)
    const head = await harness.git.revParse(harness.dir, "HEAD")
    writeFileSync(path.join(harness.dir, ".git", "info", "exclude"), "environments/staging--*.json\n")
    environments.update(id, { name: "Staging", variables: { host: "new" } })

    await expect(sync.switchBranch(workspaceId, "main")).rejects.toThrow(
      `Git ignores environments/staging--${id}.json, so nothing was committed. Your edits are still in APIWeave. Remove the rule "environments/staging--*.json" on line 1 of `,
    )

    expect(environments.getById(id)?.variables).toEqual({ host: "new" })
    expect(binding(harness).branch).toBe("feature")
    expect(await harness.git.revParse(harness.dir, "HEAD")).toBe(head)
    expect((await sync.status(workspaceId)).uncommitted).toBe(true)
  })

  it("does not commit a merge that leaves out an ignored record of the main branch", async () => {
    const harness = await trackedHarness()
    const { workspaceId, sync, repositories } = harness
    await sync.createBranch(workspaceId, "feature")
    await sync.switchBranch(workspaceId, "main")
    const id = repositories.environments.create({ workspaceId, name: "Staging" }).environmentId
    await sync.commitLocal(workspaceId)
    await sync.switchBranch(workspaceId, "feature")
    repositories.workflows.create({ workspaceId, name: "Login" })
    await sync.commitLocal(workspaceId)
    const head = await harness.git.revParse(harness.dir, "HEAD")
    writeFileSync(path.join(harness.dir, ".git", "info", "exclude"), "environments/\n")

    await expect(sync.updateFromBase(workspaceId)).rejects.toThrow(`Git ignores environments/staging--${id}.json`)

    expect(await harness.git.revParse(harness.dir, "HEAD")).toBe(head)
  })

  it("does not take a record deleted on a branch from main, and deletes it once no branch holds it", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories, db } = harness
    const { workflows } = repositories
    const kept = workflows.create({ workspaceId, name: "Login" }).workflowId
    await harness.sync.commitLocal(workspaceId)
    await harness.sync.createBranch(workspaceId, "feature")
    const temporary = workflows.create({ workspaceId, name: "Scratch" }).workflowId

    workflows.delete(kept)
    workflows.delete(temporary)
    await harness.sync.switchBranch(workspaceId, "main")

    expect(workflows.getById(kept)?.name).toBe("Login")
    expect(db.kvStore.query("SELECT id FROM workflows WHERE id = ?", [temporary])).toEqual([])
    workflows.delete(kept)
    await harness.sync.commitLocal(workspaceId)
    expect(db.kvStore.query("SELECT id FROM workflows WHERE id = ?", [kept])).toEqual([])
  })

  it("keeps a record deleted on main, with its runs, for the branch that still holds it", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories, db } = harness
    const { workflows } = repositories
    const workflow = workflows.create({ workspaceId, name: "Login" }).workflowId
    const run = new RunRepository(db.kvStore).create({ workspaceId, workflowId: workflow, status: "completed" }).runId
    await harness.sync.commitLocal(workspaceId)
    await harness.sync.createBranch(workspaceId, "feature")
    await harness.sync.switchBranch(workspaceId, "main")

    workflows.delete(workflow)
    await harness.sync.commitLocal(workspaceId)

    expect(workflows.getById(workflow)).toBeUndefined()
    await harness.sync.switchBranch(workspaceId, "feature")
    expect(workflows.getById(workflow)?.name).toBe("Login")
    expect(db.kvStore.query("SELECT id FROM runs WHERE workflow_id = ?", [workflow])).toEqual([{ id: run }])
  })

  it("returns to a branch as it was left: apart from its remote copy, or refused by the host", async () => {
    const pair = await sharedPair()
    const { b, opened } = pair
    await renameConflict(pair)
    expect(await b.sync.abandonMerge(opened)).toMatchObject({ state: "diverged" })
    b.repositories.workspaceGit.setReadOnly(opened, true)

    expect(await b.sync.createBranch(opened, "feature")).toMatchObject({ branch: "feature", state: "idle", readOnly: false, lastError: null })
    const back = await b.sync.switchBranch(opened, "main")

    expect(back).toMatchObject({ branch: "main", state: "diverged", readOnly: true })
    expect(back.lastError?.message).toMatch(/the merge was abandoned/)
    expect(b.repositories.workspaceGit.getMerge(opened)).toBeUndefined()
  })

  it("asks the remote which branch is main for a workspace tracked before branches, and treats none as main until it answers", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, db } = harness
    await harness.sync.createBranch(workspaceId, "side")
    await harness.sync.syncNow(workspaceId)
    // As the upgrade leaves a workspace that had a side branch open.
    db.kvStore.set("UPDATE workspace_git SET base_branch = NULL WHERE workspace_id = ?", [workspaceId])
    const moved = `${remote.dir}-away`
    renameSync(remote.dir, moved)
    // A tag of the short name of the remote's main, on a commit that holds no workspace.
    const clone = path.join(harness.cloneRoot, workspaceId)
    const empty = rawGit(clone, harness.sandbox.env, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit-tree", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "-m", "empty")
    rawGit(clone, harness.sandbox.env, "tag", "origin/main", empty.trim())

    expect(await harness.sync.deleteBranch(workspaceId, "main")).toMatchObject({ ok: false, code: "offline" })
    expect(await harness.sync.updateFromBase(workspaceId)).toMatchObject({ ok: false, code: "offline" })
    expect(binding(harness).baseBranchKnown).toBe(false)

    renameSync(moved, remote.dir)
    expect(await harness.sync.branchReview(workspaceId)).toMatchObject({ ok: true })
    expect(binding(harness)).toMatchObject({ branch: "side", baseBranch: "main", baseBranchKnown: true })
    expect(await harness.sync.deleteBranch(workspaceId, "main")).toMatchObject({ ok: false, code: "is_base" })
  })

  it("starts a branch from the open one with its uncommitted edits, and from main without them", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories } = harness
    repositories.workspaces.update(workspaceId, { description: "Edit in progress" })

    expect(await harness.sync.createBranch(workspaceId, "feature")).toMatchObject({ branch: "feature", baseBranch: "main", uncommitted: true })
    await harness.sync.createBranch(workspaceId, "fix", "main")

    expect(repositories.workspaces.getById(workspaceId)?.description).toBeNull()
    await harness.sync.switchBranch(workspaceId, "feature")
    expect(repositories.workspaces.getById(workspaceId)?.description).toBe("Edit in progress")
    await expect(harness.sync.createBranch(workspaceId, "fix")).rejects.toThrow("A branch called fix already exists.")
    await expect(harness.sync.createBranch(workspaceId, "fix/vat")).rejects.toThrow("There is already a branch called fix")
    await expect(harness.sync.createBranch(workspaceId, ".hidden")).rejects.toThrow(".hidden is not a name git accepts")
  })

  it("switches with unpushed commits and no network, and pushes them when the branch is open again", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, repositories, dir, git } = harness
    await harness.sync.createBranch(workspaceId, "feature")
    repositories.workspaces.update(workspaceId, { description: "Unpushed work" })
    const moved = `${remote.dir}-away`
    renameSync(remote.dir, moved)

    expect(await harness.sync.switchBranch(workspaceId, "main")).toMatchObject({ branch: "main", state: "idle", lastError: null })
    expect(repositories.workspaces.getById(workspaceId)?.description).toBeNull()
    expect(await harness.sync.switchBranch(workspaceId, "feature")).toMatchObject({ branch: "feature", outgoing: 1 })
    expect(repositories.workspaces.getById(workspaceId)?.description).toBe("Unpushed work")

    renameSync(moved, remote.dir)
    expect(await harness.sync.syncNow(workspaceId)).toMatchObject({ state: "idle", outgoing: 0 })
    expect((await git.listRemoteHeads(remote.url)).branches).toEqual(["feature", "main"])
    expect(await git.revParse(dir, "origin/feature")).toBe(await git.revParse(dir, "HEAD"))
  })

  it("puts a clone the app quit on in the middle of a switch back on its own branch, and keeps the other's commits", async () => {
    let crash = false
    let stopped = false
    const harness = openHarness({
      wrap: (git) => ({
        ...passthrough(git),
        checkout: async (dir, branch, rev) => {
          await git.checkout(dir, branch, rev)
          if (!crash) return
          stopped = true
          await new Promise(() => undefined)
        },
      }),
      disposeWaitMs: 10,
    })
    const { workspaceId, repositories, dir, git } = harness
    await harness.sync.track(workspaceId)
    await harness.sync.createBranch(workspaceId, "feature")
    repositories.workspaces.update(workspaceId, { description: "Only on feature" })
    await harness.sync.switchBranch(workspaceId, "main")
    const [main, feature] = [await git.revParse(dir, "refs/heads/main"), await git.revParse(dir, "refs/heads/feature")]
    crash = true
    void harness.sync.switchBranch(workspaceId, "feature")
    await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 10_000 })
    expect((await git.status(dir)).branch).toBe("feature")
    crash = false

    await harness.restart()
    await harness.sync.reconcile()

    expect((await git.status(dir)).branch).toBe("main")
    expect(await git.revParse(dir, "refs/heads/main")).toBe(main)
    expect(await git.revParse(dir, "refs/heads/feature")).toBe(feature)
    expect(repositories.workspaces.getById(workspaceId)?.description).toBeNull()
  })

  it("does not replace the records of a workspace that is busy", async () => {
    let busy: string | null = null
    const harness = openHarness({ busyWith: () => busy })
    await harness.sync.track(harness.workspaceId)
    await harness.sync.createBranch(harness.workspaceId, "feature")
    busy = "A run is in progress."

    await expect(harness.sync.switchBranch(harness.workspaceId, "main")).rejects.toThrow("A run is in progress.")
    expect(binding(harness).branch).toBe("feature")
  })

  it("applies an agent's pending layout to the branch it edited, never to the one opened next or after a discard", async () => {
    const pending = new PendingLayouts((id) => harness.repositories.workflows.update(id, { canvasLayout: "rows" }))
    const harness = openHarness({ settleEdits: () => pending.flush() })
    const { workspaceId, repositories, sync } = harness
    const { workflowId } = repositories.workflows.create({ workspaceId, name: "Checkout" })
    const layout = () => repositories.workflows.getById(workflowId)?.canvasLayout ?? null
    await sync.track(workspaceId)
    await sync.connectRemote(workspaceId, makeBareRemote(harness.sandbox, "layouts.git").url)
    await sync.createBranch(workspaceId, "feature")
    pending.mark(workflowId, 1, "agent")

    await sync.switchBranch(workspaceId, "main")
    pending.flush()
    expect(layout()).toBeNull()

    pending.mark(workflowId, 1, "agent")
    await sync.discardLocalChanges(workspaceId)
    pending.flush()
    expect(layout()).toBeNull()

    await sync.switchBranch(workspaceId, "feature")
    expect(layout()).toBe("rows")
  })

  it("switches between branches whose images differ, under the attributes line older versions wrote", async () => {
    const { harness } = await connectedHarness()
    const { workspaceId, sync, dir } = harness
    // Every PNG holds CRLF bytes, which the old line made git take for an edit.
    const logo = (last: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, last])
    const push = async (branch: string, last: number) => {
      const work = path.join(harness.sandbox.root, `logo-${branch}`)
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sara", "-c", "user.email=sara@example.invalid", ...args], { cwd: work })
      await harness.git.clone(binding(harness).remoteUrl ?? "", work)
      git("checkout", "-q", "-B", branch)
      writeFileSync(path.join(work, ".gitattributes"), "* -text\n")
      writeFileSync(path.join(work, "logo.png"), logo(last))
      git("add", "logo.png")
      writeFileSync(path.join(work, ".gitattributes"), "* text eol=lf\n")
      git("add", ".gitattributes")
      git("commit", "-q", "-m", `Logo for ${branch}`)
      git("push", "-q", "origin", branch)
    }
    await push("other", 1)
    await push("main", 2)
    await sync.syncNow(workspaceId)
    await sync.listBranches(workspaceId, true)

    for (const [branch, last] of [["other", 1], ["main", 2], ["other", 1], ["main", 2]] as const) {
      // Read again, as git does for a file written in the same moment as its index.
      utimesSync(path.join(dir, "logo.png"), new Date(), new Date(Date.now() + 5000 * last))
      expect(await sync.switchBranch(workspaceId, branch)).toMatchObject({ branch })
      expect(readFileSync(path.join(dir, "logo.png"))).toEqual(logo(last))
    }
  })

  it("refuses names that differ only in letter case, and keeps main's records when one is there anyway", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories, db, dir } = harness
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir })
    const workflow = repositories.workflows.create({ workspaceId, name: "Only on main" }).workflowId
    await harness.sync.commitLocal(workspaceId)
    await harness.sync.createBranch(workspaceId, "feat/y")
    repositories.workflows.delete(workflow)
    await harness.sync.commitLocal(workspaceId)
    await harness.sync.createBranch(workspaceId, "other")
    git("pack-refs", "--all")

    await expect(harness.sync.createBranch(workspaceId, "Main")).rejects.toThrow("There is already a branch called main")
    await expect(harness.sync.createBranch(workspaceId, "Feat/x")).rejects.toThrow("There is already a branch called feat/y")

    // Made behind the app's back: where case does not count, the name `main` now reads this branch's commit.
    git("branch", "Main", "other")
    await harness.sync.switchBranch(workspaceId, "feat/y")
    expect(db.kvStore.query("SELECT id FROM workflows")).toEqual([{ id: workflow }])
  })

  it("does not take a name the remote already has but this device has not fetched", async () => {
    const { harness } = await connectedHarness()
    await addBranch(harness, "feature", () => undefined)

    await expect(harness.sync.createBranch(harness.workspaceId, "feature")).rejects.toThrow("already exists on the remote")
    expect(await harness.git.revParse(harness.dir, "refs/heads/feature")).toBeUndefined()

    await harness.sync.createBranch(harness.workspaceId, "fix")
    await addBranch(harness, "Fix", () => undefined)
    await harness.sync.listBranches(harness.workspaceId, true)
    await harness.sync.switchBranch(harness.workspaceId, "main")
    await expect(harness.sync.switchBranch(harness.workspaceId, "Fix")).rejects.toThrow("There is already a branch called fix")
  })

  it("stops a switch, and takes away the branch it made, when a run starts while it is under way", async () => {
    let busy: string | null = null
    const harness = openHarness({
      busyWith: () => busy,
      wrap: (git) => ({
        ...passthrough(git),
        checkout: async (dir, branch, rev) => {
          await git.checkout(dir, branch, rev)
          if (branch === "fix") busy = "A run is in progress."
        },
      }),
    })
    const { workspaceId, repositories, dir, git } = harness
    await harness.sync.track(workspaceId)
    await harness.sync.createBranch(workspaceId, "feature")
    repositories.workspaces.update(workspaceId, { description: "Only on feature" })

    await expect(harness.sync.createBranch(workspaceId, "fix", "main")).rejects.toThrow("A run is in progress.")

    expect(binding(harness).branch).toBe("feature")
    expect((await git.status(dir)).branch).toBe("feature")
    expect(repositories.workspaces.getById(workspaceId)?.description).toBe("Only on feature")
    expect(await git.revParse(dir, "refs/heads/fix")).toBeUndefined()
  })

  it("takes away a branch the app quit in the middle of creating, so that it can be created again", async () => {
    let crash = false
    const harness = openHarness({
      wrap: (git) => ({
        ...passthrough(git),
        checkout: async (dir, branch, rev) => {
          await git.checkout(dir, branch, rev)
          if (crash) await new Promise(() => undefined)
        },
      }),
      disposeWaitMs: 10,
    })
    const { workspaceId, dir, git } = harness
    await harness.sync.track(workspaceId)
    crash = true
    void harness.sync.createBranch(workspaceId, "feature")
    await vi.waitFor(async () => expect((await git.status(dir)).branch).toBe("feature"), { timeout: 10_000 })
    crash = false

    await harness.restart()
    await harness.sync.reconcile()

    expect((await git.status(dir)).branch).toBe("main")
    expect(await git.revParse(dir, "refs/heads/feature")).toBeUndefined()
    expect(await harness.sync.createBranch(workspaceId, "feature")).toMatchObject({ branch: "feature" })
  })

  /** A workflow with one run, then deleted on the open branch, which sets it aside. */
  function parkedRun(harness: Harness, commit: () => Promise<unknown>) {
    const { workspaceId, repositories, db } = harness
    const workflow = repositories.workflows.create({ workspaceId, name: "Kept elsewhere" }).workflowId
    const run = new RunRepository(db.kvStore).create({ workspaceId, workflowId: workflow, status: "completed" }).runId
    return async (leave: () => Promise<unknown>) => {
      await commit()
      await leave()
      repositories.workflows.delete(workflow)
      await commit()
      return () => expect(db.kvStore.query("SELECT id FROM runs WHERE id = ?", [run])).toEqual([{ id: run }])
    }
  }

  it.each([
    { branch: "main", damage: "" },
    { branch: "side", damage: `${"0".repeat(40)}\n` },
  ])("deletes no set-aside record while $branch, which holds it, is a damaged ref", async ({ branch, damage }) => {
    const harness = await trackedHarness()
    const { workspaceId, dir } = harness
    if (branch !== "main") await harness.sync.createBranch(workspaceId, branch)
    const park = parkedRun(harness, () => harness.sync.commitLocal(workspaceId))
    const runSurvives = await park(() => harness.sync.createBranch(workspaceId, "feature"))
    await harness.sync.createBranch(workspaceId, "other")
    writeFileSync(path.join(dir, ".git", "refs", "heads", branch), damage)

    await harness.sync.switchBranch(workspaceId, "feature")

    runSurvives()
  })

  it("keeps a record only the remote's main still holds when the clone was lost and recreated", async () => {
    const { harness } = await connectedHarness()
    const { workspaceId, dir } = harness
    const park = parkedRun(harness, () => harness.sync.syncNow(workspaceId))
    const runSurvives = await park(() => harness.sync.createBranch(workspaceId, "feature"))

    rmSync(dir, { recursive: true, force: true })
    await harness.restart()
    await harness.sync.reconcile()
    await harness.sync.discardLocalChanges(workspaceId)

    runSurvives()
  })

  it("keeps what only a disconnected repository's branch has, through a replacement, and brings it back with that repository", async () => {
    const { harness, remote, workflow, run, runs } = await remoteOnlyHarness()
    const { workspaceId, sync, repositories, db } = harness
    const { workflows, workspaceGit } = repositories
    // Set aside too, but a branch here holds it: that is protection enough, so it is not listed.
    await sync.createBranch(workspaceId, "mine")
    workflows.create({ workspaceId, name: "Local" })
    await sync.commitLocal(workspaceId)
    await sync.switchBranch(workspaceId, "main")

    await sync.disconnectRemote(workspaceId)
    expect(workspaceGit.listKept(workspaceId)).toEqual([workflow])
    // The user's own delete after disconnecting still goes for good.
    const gone = workflows.create({ workspaceId, name: "Gone" }).workflowId
    await sync.commitLocal(workspaceId)
    workflows.delete(gone)
    await sync.commitLocal(workspaceId)
    expect(db.kvStore.query("SELECT id FROM workflows WHERE id = ?", [gone])).toEqual([])
    expect(runs()).toEqual([{ id: run }])

    await sync.connectRemote(workspaceId, makeBareRemote(harness.sandbox, "another.git").url)
    repositories.workspaces.update(workspaceId, { description: "Moved" })
    await sync.syncNow(workspaceId)
    expect(runs()).toEqual([{ id: run }])

    await sync.disconnectRemote(workspaceId)
    await sync.connectRemote(workspaceId, remote.url)
    await sync.switchBranch(workspaceId, "theirs")

    expect(workflows.getById(workflow)?.name).toBe("Login")
    expect(runs()).toEqual([{ id: run }])
  }, 60_000)

  it("keeps what a disconnected repository's branch has when the last branch here that has it too is deleted", async () => {
    const { harness } = await connectedHarness()
    const { workspaceId, sync, repositories, db } = harness
    const workflow = repositories.workflows.create({ workspaceId, name: "Login" }).workflowId
    const run = new RunRepository(db.kvStore).create({ workspaceId, workflowId: workflow, status: "completed" }).runId
    await sync.syncNow(workspaceId)
    await addBranch(harness, "theirs", (files) => editWorkspace(files, (workspace) => (workspace["description"] = "Theirs")))
    await sync.listBranches(workspaceId, true)
    await sync.createBranch(workspaceId, "feature")
    await sync.switchBranch(workspaceId, "main")
    repositories.workflows.delete(workflow)
    await sync.syncNow(workspaceId)

    await sync.disconnectRemote(workspaceId)
    await sync.deleteBranch(workspaceId, "feature")
    repositories.workspaces.update(workspaceId, { description: "After" })
    await sync.commitLocal(workspaceId)

    expect(db.kvStore.query("SELECT id FROM runs WHERE id = ?", [run])).toEqual([{ id: run }])
  })

  it("deletes a record for good as soon as the push that deletes it lands", async () => {
    const { harness } = await connectedHarness()
    const { workspaceId, sync, repositories, db } = harness
    const environment = repositories.environments.create({ workspaceId, name: "Staging" }).environmentId
    await sync.syncNow(workspaceId)

    repositories.environments.delete(environment)
    await sync.syncNow(workspaceId)

    expect(db.kvStore.query("SELECT id FROM environments WHERE id = ?", [environment])).toEqual([])
  })

  it("deletes a kept record once its repository is connected again and no branch holds it any more", async () => {
    const { harness, remote, runs } = await remoteOnlyHarness()
    const { workspaceId, sync, repositories } = harness
    await sync.disconnectRemote(workspaceId)
    await sync.connectRemote(workspaceId, remote.url)

    execFileSync("git", ["branch", "-D", "theirs"], { cwd: remote.dir })
    await sync.listBranches(workspaceId, true)
    repositories.workspaces.update(workspaceId, { description: "Next" })
    await sync.commitLocal(workspaceId)

    expect(runs()).toEqual([])
  })

  it("counts a record kept for a disconnected repository in what stopping tracking deletes", async () => {
    const { harness } = await remoteOnlyHarness()
    const { workspaceId, sync } = harness

    await sync.disconnectRemote(workspaceId)

    expect(await sync.untrackLoss(workspaceId)).toMatchObject({ workflows: 1, projects: 0, environments: 0, presets: 0 })
  })

  it.each([
    { where: "connected", connected: true },
    { where: "never connected", connected: false },
  ])("keeps what was set aside when a lost clone is recreated on the main branch, $where", async ({ connected }) => {
    const harness = connected ? (await connectedHarness()).harness : await trackedHarness()
    const { workspaceId, dir, repositories } = harness
    const park = parkedRun(harness, () => harness.sync.syncNow(workspaceId))
    // Only a branch on this device holds it, never pushed: it goes with the clone.
    const runSurvives = await park(async () => {
      await harness.sync.createBranch(workspaceId, "feature")
      await harness.sync.switchBranch(workspaceId, "main")
    })

    rmSync(dir, { recursive: true, force: true })
    await harness.restart()
    await harness.sync.reconcile()
    // Fetched, where there is a remote: its branches are known again, and none holds the record.
    await harness.sync.listBranches(workspaceId, true)
    repositories.workspaces.update(workspaceId, { description: "After" })
    await harness.sync.commitLocal(workspaceId)

    runSurvives()
  })

  it("deletes no set-aside record while a connected clone has fetched nothing", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, dir, repositories, db } = harness
    const workflow = repositories.workflows.create({ workspaceId, name: "Login" }).workflowId
    const run = new RunRepository(db.kvStore).create({ workspaceId, workflowId: workflow, status: "completed" }).runId
    await harness.sync.syncNow(workspaceId)

    rmSync(dir, { recursive: true, force: true })
    rmSync(remote.dir, { recursive: true, force: true })
    await harness.restart()
    await harness.sync.reconcile()
    repositories.workflows.delete(workflow)
    await harness.sync.commitLocal(workspaceId)

    expect(db.kvStore.query("SELECT id FROM runs WHERE id = ?", [run])).toEqual([{ id: run }])
  })

  it("neither connects nor syncs onto a remote branch that differs only in letter case", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories, dir, git } = harness
    const remote = makeBareRemote(harness.sandbox, "case.git")
    execFileSync("git", ["push", remote.url, "main:trunk"], { cwd: dir })

    await expect(harness.sync.connectRemote(workspaceId, remote.url, null, "Trunk")).rejects.toThrow("The remote has a branch called trunk")
    expect(binding(harness)).toMatchObject({ remoteUrl: null, branch: "main" })
    expect(await git.revParse(dir, "refs/heads/Trunk")).toBeUndefined()

    await harness.sync.connectRemote(workspaceId, remote.url, null, "trunk")
    await harness.sync.createBranch(workspaceId, "mine")
    await addBranch(harness, "Mine", (files) => {
      editWorkspace(files, (workspace) => {
        workspace["description"] = "A colleague's"
      })
    }, "trunk")

    const status = await harness.sync.syncNow(workspaceId)

    expect(status).toMatchObject({ state: "error", lastError: { message: expect.stringContaining("The remote has a branch called Mine") } })
    expect((await git.listRemoteHeads(remote.url)).branches).toEqual(["Mine", "trunk"])
    await harness.sync.switchBranch(workspaceId, "trunk")
    expect(await harness.sync.switchBranch(workspaceId, "mine")).toMatchObject({ branch: "mine" })
    expect(repositories.workspaces.getById(workspaceId)?.description).toBeNull()
  })

  it("keeps to its own branch beside another whose folder differs in letter case", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, repositories, dir, git } = harness
    const packRefs = (cwd: string) => execFileSync("git", ["pack-refs", "--all"], { cwd })
    execFileSync("git", ["push", remote.url, "main:Feature/a"], { cwd: dir })
    // Packed, the host leaves no `Feature` folder to store `feature/b` in.
    packRefs(remote.dir)
    await harness.sync.listBranches(workspaceId, true)
    await harness.sync.createBranch(workspaceId, "feature/b")
    const inStep = async () => {
      expect(await harness.sync.syncNow(workspaceId)).toMatchObject({ state: "idle", lastError: null, outgoing: 0, incoming: 0 })
      expect((await git.listRemoteHeads(remote.url)).branches).toEqual(["Feature/a", "feature/b", "main"])
      expect(await git.revParse(remote.dir, "refs/heads/feature/b")).toBe(await git.revParse(dir, "HEAD"))
    }

    for (const description of ["first", "second", "third"]) {
      repositories.workspaces.update(workspaceId, { description })
      await inStep()
      packRefs(dir)
      packRefs(remote.dir)
    }
    await addBranch(harness, "feature/b", (files) => editWorkspace(files, (workspace) => (workspace["description"] = "A colleague's")), "feature/b")
    await inStep()
    expect(repositories.workspaces.getById(workspaceId)?.description).toBe("A colleague's")
    await harness.sync.discardLocalChanges(workspaceId)
    await harness.sync.disconnectRemote(workspaceId)
    await harness.sync.connectRemote(workspaceId, remote.url)
    await inStep()
    expect((await harness.sync.listBranches(workspaceId, true)).map(({ name }) => name)).toEqual(["Feature/a", "feature/b", "main"])
  }, 60_000)

  it("opens a remote branch under the remote's spelling, not the folder git listed it in", async () => {
    const { harness, remote } = await connectedHarness()
    const { workspaceId, dir } = harness
    for (const name of ["Feature/a", "feature/b"]) {
      execFileSync("git", ["push", remote.url, `main:${name}`], { cwd: dir })
      execFileSync("git", ["pack-refs", "--all"], { cwd: remote.dir })
    }
    const listed = (await harness.sync.listBranches(workspaceId, true)).map(({ name }) => name)
    const shown = listed.find((name) => name.toLowerCase() === "feature/b") ?? ""

    expect(await harness.sync.switchBranch(workspaceId, shown)).toMatchObject({ branch: "feature/b" })
  })

  it("refuses a branch that holds another workspace's history", async () => {
    const { harness } = await connectedHarness()
    await addBranch(harness, "feature", (files) => {
      editWorkspace(files, (workspace) => {
        workspace["workspaceId"] = "ws-another"
      })
    })

    await expect(harness.sync.switchBranch(harness.workspaceId, "feature")).rejects.toThrow(/remote's branch holds history this workspace did not come from/)
    expect(binding(harness).branch).toBe("main")
  })
})

describe("a pull request for a server nothing names", () => {
  it("asks for no sign-in where there are no accounts", async () => {
    const { harness } = await connectedHarness()
    const { workspaceId, sync, repositories } = harness
    await sync.createBranch(workspaceId, "feature")
    repositories.workspaceGit.setRemote(workspaceId, "https://git.example.org/acme/tests.git", "feature", null)

    expect(await sync.pullRequestPage(workspaceId)).toMatchObject({ code: "unknown_host", message: "APIWeave does not know this host's pull request page. Open the page yourself." })
  })
})
