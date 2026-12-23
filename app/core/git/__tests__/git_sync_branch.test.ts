import { renameSync, rmSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { environmentDocument, fileText, presetDocument, WORKSPACE_FILE } from "@shared/workspace-repo/format"
import { RunRepository } from "../../repositories"
import { readWorkspaceTree, writeWorkspaceTree } from "../workspace_tree"
import { openHarness, passthrough, type Harness } from "./git_sync_harness"
import { makeBareRemote } from "./git_test_utils"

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
 * Add a branch to the connected remote, from a clone of its `main`, with
 * `edit` applied to the workspace tree. The app's own clone is not touched.
 */
async function addBranch(harness: Harness, name: string, edit: (files: Map<string, string>) => void): Promise<void> {
  const remoteUrl = binding(harness).remoteUrl
  if (remoteUrl === null) throw new Error("the workspace has no remote")
  const work = path.join(harness.sandbox.root, `branch-work-${name}`)
  await harness.git.clone(remoteUrl, work)
  await harness.git.checkout(work, name, "origin/main")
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

  it("lists the branches of a connected workspace after fetching them", async () => {
    const { harness } = await connectedHarness()
    await addBranch(harness, "feature", () => undefined)

    expect(await harness.sync.listBranches(harness.workspaceId)).toEqual({ branches: ["feature", "main"], defaultBranch: null })
  })

  it("lists what it knows when the remote cannot be reached", async () => {
    const { harness, remote } = await connectedHarness()
    await harness.sync.createBranch(harness.workspaceId, "feature")
    rmSync(remote.dir, { recursive: true })

    expect(await harness.sync.listBranches(harness.workspaceId)).toEqual({ branches: ["feature", "main"], defaultBranch: null })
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
    expect(db.kvStore.query("SELECT id FROM workflows WHERE id = ?", [kept])).toEqual([])
  })

  it("starts a branch from the open one with its uncommitted edits, and from main without them", async () => {
    const harness = await trackedHarness()
    const { workspaceId, repositories } = harness
    repositories.workspaces.update(workspaceId, { description: "Edit in progress" })

    expect(await harness.sync.createBranch(workspaceId, "feature")).toMatchObject({ branch: "feature", uncommitted: true })
    await harness.sync.createBranch(workspaceId, "fix", "main")

    expect(repositories.workspaces.getById(workspaceId)?.description).toBeNull()
    await harness.sync.switchBranch(workspaceId, "feature")
    expect(repositories.workspaces.getById(workspaceId)?.description).toBe("Edit in progress")
    await expect(harness.sync.createBranch(workspaceId, "fix")).rejects.toThrow("A branch called fix already exists.")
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
    const { workspaceId, repositories, dir, git } = harness
    await harness.sync.track(workspaceId)
    await harness.sync.createBranch(workspaceId, "feature")
    repositories.workspaces.update(workspaceId, { description: "Only on feature" })
    await harness.sync.switchBranch(workspaceId, "main")
    const [main, feature] = [await git.revParse(dir, "refs/heads/main"), await git.revParse(dir, "refs/heads/feature")]
    crash = true
    void harness.sync.switchBranch(workspaceId, "feature")
    await vi.waitFor(async () => expect((await git.status(dir)).branch).toBe("feature"))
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
