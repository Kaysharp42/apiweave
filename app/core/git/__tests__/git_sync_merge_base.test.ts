import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { RunRepository, WorkspaceGitRepository } from "../../repositories"
import { reviewSecrets } from "../branch_review"
import { GitIdentityMissingError } from "../git_errors"
import { pullRequestUrl, remoteWebRepository } from "../pull_request_url"
import { AUTO_COMMIT_DELAY_MS, type GitSyncGit } from "../git_sync_service"
import type { GitService } from "../git_service"
import { binding, dirOf, elapse, fakeTimers, headOf, openDevice, openFromRemote, publish, remoteHead, networkDown, type Device } from "./git_sync_devices"
import { passthrough } from "./git_sync_harness"
import { makeBareRemote, makeSandbox, rawGit, type GitSandbox } from "./git_test_utils"

interface Feature {
  readonly sandbox: GitSandbox
  readonly remote: { readonly dir: string; readonly url: string }
  readonly device: Device
  readonly workspaceId: string
  readonly sharedId: string
}

/** A workspace with a "Shared" workflow on main, open on a branch `feature`, which has no work yet. */
async function onFeature(wrap?: (git: GitService) => GitSyncGit, busyWith?: () => string | null): Promise<Feature> {
  const sandbox = makeSandbox()
  const device = openDevice(sandbox, "a", wrap, busyWith === undefined ? {} : { busyWith })
  const remote = makeBareRemote(sandbox, "shared.git")
  const workspaceId = await publish(device, sandbox, remote)
  const sharedId = device.repositories.workflows.create({ workspaceId, name: "Shared" }).workflowId
  await device.sync.syncNow(workspaceId)
  await device.sync.createBranch(workspaceId, "feature")
  return { sandbox, remote, device, workspaceId, sharedId }
}

/** Another computer changes main and pushes it. */
async function moveMain({ sandbox, remote }: Feature, change: (other: Device, workspaceId: string) => void): Promise<void> {
  const other = openDevice(sandbox, "b")
  const workspaceId = await openFromRemote(other, remote.url)
  change(other, workspaceId)
  await other.sync.syncNow(workspaceId)
}

async function commitOnFeature({ device, workspaceId }: Feature, name = "New on feature"): Promise<string> {
  const { workflowId } = device.repositories.workflows.create({ workspaceId, name })
  await device.sync.syncNow(workspaceId)
  return workflowId
}

const refOf = (dir: string, env: NodeJS.ProcessEnv, ref: string): string =>
  rawGit(dir, env, "for-each-ref", "--format=%(objectname)", ref).trim()

function positions({ sandbox, remote, device, workspaceId }: Feature) {
  const clone = dirOf(device, workspaceId)
  return {
    remoteMain: remoteHead(sandbox, remote.dir),
    localMain: refOf(clone, sandbox.env, "refs/heads/main"),
    head: headOf(device, workspaceId),
    branch: binding(device, workspaceId).branch,
    readOnly: binding(device, workspaceId).readOnly,
  }
}

const contains = (feature: Feature, commit: string): boolean =>
  rawGit(dirOf(feature.device, feature.workspaceId), feature.sandbox.env, "merge-base", "HEAD", commit).trim() === commit

/** What the UI does: review the branch, then merge what was reviewed. */
async function merge({ device, workspaceId }: Feature, deleteBranch = false) {
  const reviewed = await device.sync.branchReview(workspaceId)
  const fingerprint = reviewed.ok ? reviewed.review.fingerprint : ""
  return device.sync.mergeIntoBase(workspaceId, { deleteBranch, fingerprint })
}

/** A commit another computer pushes to `branch`, holding `files` over what is there. */
function pushByHand({ sandbox, remote }: Feature, branch: string, files: Readonly<Record<string, Buffer | string>>): string {
  const clone = fs.mkdtempSync(path.join(sandbox.root, "hand-"))
  rawGit(sandbox.root, sandbox.env, "clone", remote.url, clone)
  const identity = ["-c", "user.name=Colleague", "-c", "user.email=colleague@example.invalid"]
  const known = rawGit(clone, sandbox.env, "for-each-ref", `refs/remotes/origin/${branch}`) !== ""
  rawGit(clone, sandbox.env, "checkout", "-B", branch, known ? `origin/${branch}` : "origin/main")
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(clone, name)), { recursive: true })
    fs.writeFileSync(path.join(clone, name), content)
  }
  rawGit(clone, sandbox.env, "add", "--all")
  rawGit(clone, sandbox.env, ...identity, "commit", "-m", "By hand")
  rawGit(clone, sandbox.env, "push", "origin", branch)
  return rawGit(clone, sandbox.env, "rev-parse", "HEAD").trim()
}

async function reviewOf({ device, workspaceId }: Feature) {
  const result = await device.sync.branchReview(workspaceId)
  if (!result.ok) throw new Error(result.message)
  return result.review
}

function recordRun({ device, workspaceId }: Feature, workflowId: string): () => string | undefined {
  const runs = new RunRepository(device.db.kvStore)
  const workflowRev = device.repositories.workflows.getById(workflowId)!.rev
  const { runId } = runs.create({ workspaceId, workflowId, status: "passed", workflowRev })
  return () => device.db.kvStore.get<{ branch: string }>("SELECT branch FROM runs WHERE id = ?", [runId])?.branch
}

describe("update from main", () => {
  async function conflicting() {
    const feature = await onFeature()
    const { device, workspaceId, sharedId } = feature
    device.repositories.workflows.update(sharedId, { name: "Ours" })
    await device.sync.syncNow(workspaceId)
    await moveMain(feature, (other) => other.repositories.workflows.update(sharedId, { name: "Theirs" }))
    const before = positions(feature)
    const result = await device.sync.updateFromBase(workspaceId)
    expect(result).toMatchObject({ ok: true, status: { state: "merging", branch: "feature" } })
    return { ...feature, before }
  }

  it("settles a conflict on the branch and leaves main untouched", async () => {
    const feature = await conflicting()
    const { device, workspaceId, sharedId, before } = feature
    const waiting = await device.sync.mergeState(workspaceId)
    expect(waiting.fromBranch).toBe("main")
    expect(await device.sync.status(workspaceId)).toMatchObject({ state: "merging", fromBranch: "main" })

    const [conflict] = waiting.conflicts
    const status = await device.sync.resolveMerge(workspaceId, [{ recordId: conflict!.recordId, path: conflict!.path, side: "ours" }])

    expect(status).toMatchObject({ state: "idle", branch: "feature" })
    expect(device.repositories.workflows.getById(sharedId)!.name).toBe("Ours")
    const theirMain = remoteHead(feature.sandbox, feature.remote.dir)
    expect(theirMain).not.toBe(before.head)
    expect(contains(feature, theirMain)).toBe(true)
    expect(await merge(feature)).toMatchObject({ ok: true, opened: true })
  })

  it("pushes nothing when a conflict is settled in manual mode, as a clean update pushes nothing", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sharedId, sandbox, remote } = feature
    await device.sync.setMode(workspaceId, "manual")
    device.repositories.workflows.update(sharedId, { name: "Ours" })
    await device.sync.commitLocal(workspaceId)
    await moveMain(feature, (other) => other.repositories.workflows.update(sharedId, { name: "Theirs" }))
    expect(await device.sync.updateFromBase(workspaceId)).toMatchObject({ ok: true, status: { state: "merging" } })

    const [conflict] = (await device.sync.mergeState(workspaceId)).conflicts
    const status = await device.sync.resolveMerge(workspaceId, [{ recordId: conflict!.recordId, path: conflict!.path, side: "ours" }])

    expect(status).toMatchObject({ state: "idle", lastError: null, branch: "feature" })
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).toBe("")
  })

  it("settles a conflict without a remote and ends idle", async () => {
    const device = openDevice(makeSandbox(), "a")
    const { workflows, workspaces } = device.repositories
    const workspaceId = workspaces.create({ name: "Acme QA", slug: "acme-qa" }).workspaceId
    await device.sync.track(workspaceId)
    const sharedId = workflows.create({ workspaceId, name: "Shared" }).workflowId
    await device.sync.commitLocal(workspaceId)
    await device.sync.createBranch(workspaceId, "feature")
    workflows.update(sharedId, { name: "Ours" })
    await device.sync.switchBranch(workspaceId, "main")
    workflows.update(sharedId, { name: "Theirs" })
    await device.sync.switchBranch(workspaceId, "feature")
    expect(await device.sync.updateFromBase(workspaceId)).toMatchObject({ ok: true, status: { state: "merging" } })

    const [conflict] = (await device.sync.mergeState(workspaceId)).conflicts
    const status = await device.sync.resolveMerge(workspaceId, [{ recordId: conflict!.recordId, path: conflict!.path, side: "theirs" }])

    expect(status).toMatchObject({ state: "idle", lastError: null })
    expect(workflows.getById(sharedId)!.name).toBe("Theirs")
  })

  it("cancels after a restart, keeping edits, with sync carrying on", async () => {
    const feature = await conflicting()
    const { device, workspaceId, sharedId, before } = feature
    await device.restart()
    await device.sync.reconcile()
    expect(binding(device, workspaceId).state).toBe("merging")
    const added = device.repositories.workflows.create({ workspaceId, name: "Made while merging" })

    const cancelled = await device.sync.abandonMerge(workspaceId)

    expect(cancelled).toMatchObject({ state: "idle", branch: "feature", lastError: null })
    expect(headOf(device, workspaceId)).toBe(before.head)
    expect(device.repositories.workflows.getById(sharedId)!.name).toBe("Ours")
    expect(device.repositories.workflows.getById(added.workflowId)).toBeDefined()
    expect(await device.sync.syncNow(workspaceId)).toMatchObject({ state: "idle", outgoing: 0 })
  })

  it("asks for main to be synced first when the computer's and the remote's have both moved", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox } = feature
    await device.sync.switchBranch(workspaceId, "main")
    await device.sync.setMode(workspaceId, "manual")
    device.repositories.workspaceGit.clearRemote(workspaceId)
    device.repositories.workflows.create({ workspaceId, name: "Only on this computer" })
    await device.sync.syncNow(workspaceId)
    const localMain = headOf(device, workspaceId)
    device.repositories.workspaceGit.setRemote(workspaceId, feature.remote.url, "main", null)
    await device.sync.switchBranch(workspaceId, "feature")
    await moveMain(feature, (other, id) => other.repositories.workflows.create({ workspaceId: id, name: "Only on the remote" }))

    expect(await device.sync.updateFromBase(workspaceId)).toMatchObject({ ok: false, code: "base_diverged" })
    await device.sync.switchBranch(workspaceId, "main")
    await device.sync.syncNow(workspaceId)
    await device.sync.switchBranch(workspaceId, "feature")
    const result = await device.sync.updateFromBase(workspaceId)

    expect(result).toMatchObject({ ok: true, status: { state: "idle", branch: "feature" } })
    expect(contains(feature, localMain)).toBe(true)
    expect(contains(feature, remoteHead(sandbox, feature.remote.dir))).toBe(true)
  })
})

describe("merge into main", () => {
  it("moves nothing when the host refuses the push", async () => {
    const feature = await onFeature()
    const { remote } = feature
    await commitOnFeature(feature)
    fs.writeFileSync(
      path.join(remote.dir, "hooks", "pre-receive"),
      '#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && { echo "protected branch" >&2; exit 1; }; done\nexit 0\n',
      { mode: 0o755 },
    )
    const before = positions(feature)

    const result = await merge(feature, true)

    expect(result).toMatchObject({ ok: false, code: "push_refused", details: expect.stringContaining("protected branch") })
    expect((result as { message: string }).message).not.toContain("protected branch")
    expect(positions(feature)).toEqual(before)
    expect(before.readOnly).toBe(false)
  })

  it("asks for an update when main has moved, then merges, opens main and deletes the branch", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    const added = await commitOnFeature(feature)
    const branchOfRun = recordRun(feature, added)
    await moveMain(feature, (other, id) => other.repositories.workflows.create({ workspaceId: id, name: "Theirs" }))
    const before = positions(feature)

    expect(await merge(feature, true)).toMatchObject({ ok: false, code: "behind_base" })
    expect(positions(feature)).toEqual(before)
    expect(await device.sync.updateFromBase(workspaceId)).toMatchObject({ ok: true, status: { state: "idle" } })
    const result = await merge(feature, true)

    expect(result).toMatchObject({ ok: true, opened: true, deleted: true, notice: null, status: { branch: "main", state: "idle" } })
    expect(headOf(device, workspaceId)).toBe(remoteHead(sandbox, remote.dir))
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).toBe("")
    expect((await device.sync.listBranches(workspaceId)).map(({ name }) => name)).toEqual(["main"])
    expect(device.repositories.workflows.getById(added)).toBeDefined()
    expect(branchOfRun()).toBe("main")
  })

  it("refuses to merge a branch whose remote copy has commits this computer lacks", async () => {
    const feature = await onFeature()
    const { sandbox, remote } = feature
    await commitOnFeature(feature)
    const other = openDevice(sandbox, "b")
    const theirs = await openFromRemote(other, remote.url)
    await other.sync.switchBranch(theirs, "feature")
    other.repositories.workflows.create({ workspaceId: theirs, name: "Pushed by a teammate" })
    await other.sync.syncNow(theirs)
    const before = positions(feature)

    expect(await merge(feature, true)).toMatchObject({ ok: false, code: "branch_diverged" })
    expect(positions(feature)).toEqual(before)
  })

  it("merges without a remote", async () => {
    const feature = await onFeature()
    const { device, workspaceId } = feature
    await device.sync.disconnectRemote(workspaceId)
    const added = await commitOnFeature(feature)
    const branchOfRun = recordRun(feature, added)

    const result = await merge(feature)

    expect(result).toMatchObject({ ok: true, opened: true, deleted: false, status: { branch: "main" } })
    expect(branchOfRun()).toBe("main")
    expect(device.repositories.workflows.getById(added)).toBeDefined()
    expect(await device.sync.listBranches(workspaceId, true)).toContainEqual(expect.objectContaining({ name: "feature", merged: true }))
  })

  it("keeps an edit made during the push on the branch, not on main", async () => {
    let duringPush: (() => void) | undefined
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      pushRef: async (...args) => {
        await git.pushRef(...args)
        duringPush?.()
        duringPush = undefined
      },
    }))
    const { device, workspaceId, sharedId, sandbox, remote } = feature
    await commitOnFeature(feature)
    duringPush = () => device.repositories.workflows.update(sharedId, { name: "Edited during the push" })

    const result = await merge(feature, true)

    expect(result).toMatchObject({ ok: true, opened: true, deleted: false, notice: expect.stringContaining("stays on feature") })
    expect(device.repositories.workflows.getById(sharedId)!.name).toBe("Shared")
    expect(rawGit(remote.dir, sandbox.env, "grep", "-l", "Shared", "main", "--", "workflows")).not.toBe("")
    await device.sync.switchBranch(workspaceId, "feature")
    expect(device.repositories.workflows.getById(sharedId)!.name).toBe("Edited during the push")
  })

  it("refuses an edit that lands before the push, and merges it once reviewed", async () => {
    let beforePush: (() => void) | undefined
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      commitTree: async (...args) => {
        beforePush?.()
        beforePush = undefined
        return git.commitTree(...args)
      },
    }))
    const { device, workspaceId, sharedId } = feature
    await commitOnFeature(feature)
    beforePush = () => device.repositories.workflows.update(sharedId, { name: "Edited before the push" })

    expect(await merge(feature)).toMatchObject({ ok: false, code: "changed" })
    expect(binding(device, workspaceId).branch).toBe("feature")
    expect(await merge(feature)).toMatchObject({ ok: true, opened: true, notice: null })
    expect(device.repositories.workflows.getById(sharedId)!.name).toBe("Edited before the push")
  })

  it("is consistent at the next start when the app dies after the push", async () => {
    let die = false
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      pushRef: async (...args) => {
        await git.pushRef(...args)
        if (die) throw new Error("the app died")
      },
    }))
    const { device, workspaceId, sandbox, remote } = feature
    const added = await commitOnFeature(feature)
    const branchOfRun = recordRun(feature, added)
    die = true
    await expect(merge(feature, true)).rejects.toThrow("the app died")
    die = false

    await device.restart()
    await device.sync.reconcile()

    expect(binding(device, workspaceId)).toMatchObject({ branch: "feature", state: "idle" })
    expect(await merge(feature, true)).toMatchObject({ ok: true, opened: true, deleted: true })
    expect(headOf(device, workspaceId)).toBe(remoteHead(sandbox, remote.dir))
    expect(branchOfRun()).toBe("main")
  })
})

describe("branches merged on the host, and deletion", () => {
  it("recognises a squash merge, and not a branch with no work", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    await device.sync.createBranch(workspaceId, "fresh", "main")
    await device.sync.syncNow(workspaceId)
    const host = path.join(sandbox.root, "host")
    rawGit(sandbox.root, sandbox.env, "clone", remote.url, host)
    const identity = ["-c", "user.name=Host", "-c", "user.email=host@example.invalid"]
    rawGit(host, sandbox.env, "merge", "--squash", "origin/feature")
    rawGit(host, sandbox.env, ...identity, "commit", "-m", "Squashed")
    rawGit(host, sandbox.env, "push", "origin", "main")

    const listed = await device.sync.listBranches(workspaceId, true)

    const merged = Object.fromEntries(listed.map((branch) => [branch.name, branch.merged === true]))
    expect(merged).toEqual({ main: false, feature: true, fresh: false })
    await device.sync.switchBranch(workspaceId, "main")
    expect(await device.sync.deleteBranch(workspaceId, "feature")).toMatchObject({ ok: true })
  })

  it("needs confirming for unmerged work, and takes its runs with it", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    const added = await commitOnFeature(feature)
    const branchOfRun = recordRun(feature, added)
    await device.sync.switchBranch(workspaceId, "main")

    const warned = await device.sync.deleteBranch(workspaceId, "feature")
    expect(warned).toMatchObject({ ok: false, code: "unmerged" })
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).not.toBe("")
    expect(await device.sync.deleteBranch(workspaceId, "main")).toMatchObject({ ok: false, code: "is_base" })
    const { confirm } = warned as { confirm: string }
    expect(await device.sync.deleteBranch(workspaceId, "feature", { confirm })).toMatchObject({ ok: true })

    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).toBe("")
    expect(branchOfRun()).toBeUndefined()
    expect(new WorkspaceGitRepository(device.db.kvStore).listParked(workspaceId)).toEqual([])
  })
})

describe("what a merge or a deletion may lose", () => {
  it("deletes unconfirmed only what the remote's main holds, not what an unpushed local main does", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    await device.sync.createBranch(workspaceId, "other", "main")
    rawGit(dirOf(device, workspaceId), sandbox.env, "update-ref", "refs/heads/main", "refs/heads/feature")

    expect(await device.sync.deleteBranch(workspaceId, "feature")).toMatchObject({ ok: false, code: "unmerged" })
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).not.toBe("")
  })

  it("asks again when the branch moved between the warning and the confirmation", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    await device.sync.switchBranch(workspaceId, "main")
    const warned = await device.sync.deleteBranch(workspaceId, "feature")
    expect(warned).toMatchObject({ ok: false, code: "unmerged", confirm: expect.any(String) })
    const theirs = pushByHand(feature, "feature", { "NOTES.md": "colleague" })

    const again = await device.sync.deleteBranch(workspaceId, "feature", { confirm: (warned as { confirm: string }).confirm })

    expect(again).toMatchObject({ ok: false, code: "unmerged", confirm: expect.any(String) })
    expect((again as { confirm: string }).confirm).not.toBe((warned as { confirm: string }).confirm)
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).toBe(theirs)
    const confirm = (again as { confirm: string }).confirm
    expect(await device.sync.deleteBranch(workspaceId, "feature", { confirm })).toMatchObject({ ok: true })
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).toBe("")
  })

  it("treats a branch whose files cannot be read as unmerged, without failing the others", async () => {
    const feature = await onFeature()
    const { device, workspaceId } = feature
    await commitOnFeature(feature)
    pushByHand(feature, "art", { "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x80]) })

    const listed = await device.sync.listBranches(workspaceId, true)

    expect(listed.find(({ name }) => name === "art")?.merged).toBeUndefined()
    expect(await device.sync.branchReview(workspaceId, true)).toMatchObject({ ok: true })
    const warned = await device.sync.deleteBranch(workspaceId, "art")
    expect(warned).toMatchObject({ ok: false, code: "unmerged" })
    const confirm = (warned as { confirm: string }).confirm
    expect(await device.sync.deleteBranch(workspaceId, "art", { confirm })).toMatchObject({ ok: true })
  })

  it("finishes a merge whose push reached the remote without an answer", async () => {
    let lose = false
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      pushRef: async (...args) => {
        await git.pushRef(...args)
        if (!lose) return
        lose = false
        throw networkDown()
      },
    }))
    const { device, workspaceId, sandbox, remote } = feature
    const added = await commitOnFeature(feature)
    const branchOfRun = recordRun(feature, added)
    lose = true
    await merge(feature, true).catch(() => undefined)
    const reached = remoteHead(sandbox, remote.dir)

    const result = await merge(feature, true)

    expect(result).toMatchObject({ ok: true, opened: true, deleted: true, status: { branch: "main" } })
    expect(remoteHead(sandbox, remote.dir)).toBe(reached)
    expect(headOf(device, workspaceId)).toBe(reached)
    expect(branchOfRun()).toBe("main")
  })

  it("finishes a local-only merge that moved main and stopped, and leaves a branch with no work alone", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox } = feature
    await device.sync.disconnectRemote(workspaceId)
    expect(await merge(feature)).toMatchObject({ ok: false, code: "nothing_to_merge" })
    await commitOnFeature(feature)
    const clone = dirOf(device, workspaceId)
    const identity = ["-c", "user.name=A", "-c", "user.email=a@example.invalid"]
    const made = rawGit(clone, sandbox.env, ...identity, "commit-tree", "HEAD^{tree}", "-p", "main", "-p", "HEAD", "-m", "Merge").trim()
    rawGit(clone, sandbox.env, "update-ref", "refs/heads/main", made)

    expect(await merge(feature, true)).toMatchObject({ ok: true, opened: true, deleted: true, status: { branch: "main" } })
    expect(headOf(device, workspaceId)).toBe(made)
  })

  it("keeps the pending automatic commit when a call is refused", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sharedId } = feature
    await device.sync.switchBranch(workspaceId, "main")
    fakeTimers()
    for (const call of [
      () => device.sync.updateFromBase(workspaceId),
      () => device.sync.mergeIntoBase(workspaceId, { deleteBranch: false, fingerprint: "" }),
      () => device.sync.pullRequestPage(workspaceId),
    ]) {
      device.repositories.workflows.update(sharedId, { name: `Edit ${Math.random()}` })
      expect(await call()).toMatchObject({ ok: false, code: "on_base" })
      await elapse(device, AUTO_COMMIT_DELAY_MS)
      expect((await device.sync.status(workspaceId)).uncommitted).toBe(false)
    }
  })

  it("merges only the content that was reviewed, however it was committed", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sharedId, sandbox, remote } = feature
    await commitOnFeature(feature)
    device.repositories.workflows.update(sharedId, { name: "Reviewed" })
    const reviewed = await device.sync.branchReview(workspaceId)
    if (!reviewed.ok) throw new Error(reviewed.message)
    const { fingerprint } = reviewed.review
    device.repositories.workflows.update(sharedId, { name: "Not reviewed" })
    const main = remoteHead(sandbox, remote.dir)

    expect(await device.sync.mergeIntoBase(workspaceId, { deleteBranch: false, fingerprint })).toMatchObject({ ok: false, code: "changed" })
    expect(remoteHead(sandbox, remote.dir)).toBe(main)

    device.repositories.workflows.update(sharedId, { name: "Reviewed" })
    await device.sync.syncNow(workspaceId)
    expect(await device.sync.mergeIntoBase(workspaceId, { deleteBranch: false, fingerprint })).toMatchObject({ ok: true })
  })
})

describe("what a review must cover", () => {
  it("lists and guards the files outside the format, and writes its own two over anyone else's", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    const attributes = rawGit(remote.dir, sandbox.env, "show", "main:.gitattributes")
    const { fingerprint } = await reviewOf(feature)
    pushByHand(feature, "feature", {
      "README.md": "read me",
      ".github/workflows/ci.yml": "on: push",
      "logo.png": Buffer.from([0x89, 0x50, 0xff, 0x00, 0x80]),
      ".gitattributes": "* text=auto\n",
    })
    await device.sync.syncNow(workspaceId)
    const main = remoteHead(sandbox, remote.dir)

    expect(await device.sync.mergeIntoBase(workspaceId, { deleteBranch: false, fingerprint })).toMatchObject({ ok: false, code: "changed" })
    expect(remoteHead(sandbox, remote.dir)).toBe(main)
    const review = await reviewOf(feature)
    expect(review.canMerge).toBe(true)
    expect(review.files).toEqual(
      expect.arrayContaining(["README.md", ".github/workflows/ci.yml", "logo.png"].map((file) => ({ path: file, change: "added" }))),
    )
    expect(review.files).toHaveLength(3)
    expect(await merge(feature)).toMatchObject({ ok: true })
    expect(rawGit(remote.dir, sandbox.env, "show", "main:.gitattributes")).toBe(attributes)
  })

  it("asks for a new review when main has changed, even if the branch's content has not", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    const { fingerprint } = await reviewOf(feature)
    await moveMain(feature, (other, id) => other.repositories.workflows.create({ workspaceId: id, name: "Theirs" }))
    await device.sync.updateFromBase(workspaceId)
    const theirs = device.repositories.workflows.listByWorkspace(workspaceId, true).items.find(({ name }) => name === "Theirs")!
    device.repositories.workflows.delete(theirs.workflowId)
    const main = remoteHead(sandbox, remote.dir)

    expect(await device.sync.mergeIntoBase(workspaceId, { deleteBranch: false, fingerprint })).toMatchObject({ ok: false, code: "changed" })
    expect(remoteHead(sandbox, remote.dir)).toBe(main)
    expect((await reviewOf(feature)).changes).toContainEqual(expect.objectContaining({ name: "Theirs", change: "deleted" }))
  })

  it("does not finish a merge that main has since reverted", async () => {
    let lose = false
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      pushRef: async (...args) => {
        await git.pushRef(...args)
        if (!lose) return
        lose = false
        throw networkDown()
      },
    }))
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    await device.sync.syncNow(workspaceId)
    lose = true
    await merge(feature, true)
    const clone = fs.mkdtempSync(path.join(sandbox.root, "revert-"))
    rawGit(sandbox.root, sandbox.env, "clone", remote.url, clone)
    const identity = ["-c", "user.name=Colleague", "-c", "user.email=colleague@example.invalid"]
    rawGit(clone, sandbox.env, ...identity, "revert", "--no-edit", "-m", "1", "HEAD")
    rawGit(clone, sandbox.env, "push", "origin", "main")

    expect(await merge(feature, true)).toMatchObject({ ok: false, code: "nothing_to_merge" })
    expect(binding(device, workspaceId).branch).toBe("feature")
    expect(refOf(remote.dir, sandbox.env, "refs/heads/feature")).not.toBe("")
  })

  it("lists what only an unpushed main holds, since merging would push it", async () => {
    const feature = await onFeature()
    const { device, workspaceId } = feature
    await device.sync.switchBranch(workspaceId, "main")
    await device.sync.setMode(workspaceId, "manual")
    device.repositories.workspaceGit.clearRemote(workspaceId)
    device.repositories.workflows.create({ workspaceId, name: "Never pushed" })
    await device.sync.syncNow(workspaceId)
    device.repositories.workspaceGit.setRemote(workspaceId, feature.remote.url, "main", null)
    await device.sync.createBranch(workspaceId, "later")

    expect((await reviewOf(feature)).changes).toContainEqual(expect.objectContaining({ name: "Never pushed", change: "added" }))
  })

  it("takes a confirmation for one branch only", async () => {
    const feature = await onFeature()
    const { device, workspaceId } = feature
    await commitOnFeature(feature)
    await device.sync.createBranch(workspaceId, "twin")
    await device.sync.syncNow(workspaceId)
    await device.sync.switchBranch(workspaceId, "main")
    const warned = await device.sync.deleteBranch(workspaceId, "feature")
    const { confirm } = warned as { confirm: string }

    expect(await device.sync.deleteBranch(workspaceId, "twin", { confirm })).toMatchObject({ ok: false, code: "unmerged" })
  })
})

describe("after the attributes line changed", () => {
  it("still tells merged work and no work apart in a repository an older build wrote", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    await device.sync.syncNow(workspaceId)
    await device.sync.createBranch(workspaceId, "empty", "main")
    await device.sync.syncNow(workspaceId)
    const show = (ref: string, file: string): string => rawGit(remote.dir, sandbox.env, "show", `${ref}:${file}`)
    const added = rawGit(remote.dir, sandbox.env, "diff", "--name-only", "main", "feature", "--", "workflows").trim()
    const old = { ".gitattributes": "* text eol=lf\n" }
    pushByHand(feature, "feature", old)
    pushByHand(feature, "empty", old)
    // The branch's work squashed onto main, as a host's button does it.
    pushByHand(feature, "main", { ...old, [added]: show("feature", added) })

    const branches = await device.sync.listBranches(workspaceId, true)
    expect(branches.find(({ name }) => name === "feature")).toMatchObject({ merged: true })
    expect(branches.find(({ name }) => name === "empty")).not.toHaveProperty("merged")
    await device.sync.switchBranch(workspaceId, "empty")
    await device.sync.syncNow(workspaceId)
    expect(await reviewOf(feature)).toMatchObject({ canMerge: false, merged: false })
  })
})

describe("what stops a call is a refusal", () => {
  it("answers busy when a run starts midway, for an update and a merge", async () => {
    let busy: string | null = null
    let startRun = false
    const starting = () => {
      if (startRun) busy = "A run is in progress."
    }
    const feature = await onFeature(
      (git) => ({
        ...passthrough(git),
        fetch: async (...args) => {
          await git.fetch(...args)
          starting()
        },
      }),
      () => busy,
    )
    const { device, workspaceId } = feature
    await commitOnFeature(feature)
    startRun = true
    expect(await merge(feature)).toMatchObject({ ok: false, code: "busy", message: "A run is in progress." })
    startRun = false
    busy = null
    await moveMain(feature, (other, id) => other.repositories.workflows.create({ workspaceId: id, name: "Theirs" }))
    startRun = true
    expect(await device.sync.updateFromBase(workspaceId)).toMatchObject({ ok: false, code: "busy" })
    expect(binding(device, workspaceId)).toMatchObject({ branch: "feature", state: "idle" })
  })

  it("answers offline and author_needed rather than rejecting", async () => {
    let failure: Error | undefined
    const feature = await onFeature((git) => ({
      ...passthrough(git),
      fetch: async (...args) => {
        if (failure !== undefined) throw failure
        return git.fetch(...args)
      },
    }))
    const { device, workspaceId } = feature
    await commitOnFeature(feature)
    await device.sync.createBranch(workspaceId, "other", "main")
    await device.sync.switchBranch(workspaceId, "feature")
    const calls = [
      () => device.sync.updateFromBase(workspaceId),
      () => merge(feature),
      () => device.sync.deleteBranch(workspaceId, "other"),
    ]
    failure = networkDown()
    for (const call of calls) expect(await call()).toMatchObject({ ok: false, code: "offline", details: expect.any(String) })
    failure = new GitIdentityMissingError("git commit failed: unable to auto-detect email address", {
      args: [],
      exitCode: 128,
      stdout: "",
      stderr: "",
    })
    for (const call of calls.slice(0, 2)) expect(await call()).toMatchObject({ ok: false, code: "author_needed" })
  })
})

describe("branch review", () => {
  it("says when merging would move main to a newer repository format", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sandbox, remote } = feature
    await commitOnFeature(feature)
    expect(await device.sync.branchReview(workspaceId)).toMatchObject({ ok: true, review: { upgradesBase: false } })
    const format = rawGit(remote.dir, sandbox.env, "show", "main:.apiweave/format.json")
    pushByHand(feature, "main", { ".apiweave/format.json": format.replace(/"version": *\d+/, `"version": 2`) })

    expect(await device.sync.branchReview(workspaceId, true)).toMatchObject({ ok: true, review: { upgradesBase: true } })
  })

  it("lists the branch's changes with their runs, secrets and how far main moved", async () => {
    const feature = await onFeature()
    const { device, workspaceId, sharedId } = feature
    const added = await commitOnFeature(feature)
    recordRun(feature, added)
    await moveMain(feature, (other, id) => other.repositories.workflows.create({ workspaceId: id, name: "Theirs" }))
    device.repositories.workflows.update(sharedId, { variables: { key: "{{secrets.PAY_KEY}}" } })
    const head = headOf(device, workspaceId)

    const result = await device.sync.branchReview(workspaceId, true)

    if (!result.ok) throw new Error(result.message)
    expect(result.review).toMatchObject({ behind: 1, canMerge: true, merged: false })
    expect(result.review.changes.map(({ name, change, lastRun }) => [name, change, lastRun?.editedSince ?? null])).toEqual([
      ["New on feature", "added", false],
      ["Shared", "changed", null],
    ])
    expect(headOf(device, workspaceId)).toBe(head)
  })
})

it("warns about a secret with no value here, or one main does not ask for yet", () => {
  const tree = new Map([["workflows/a.json", "{{secrets.OLD}} {{secrets.NEW}} {{secrets.ABSENT}}"]])
  const main = new Map([["workflows/a.json", "{{secrets.OLD}}"]])

  expect(reviewSecrets(["workflows/a.json"], tree, main, new Set(["OLD", "NEW"]))).toEqual([
    { name: "ABSENT", state: "missing" },
    { name: "NEW", state: "local" },
  ])
})

describe("pull request page", () => {
  it.each([
    ["https://user:token@github.com/acme/tests.git", "github", "https://github.com/acme/tests/compare/main...feature/a%23b?expand=1"],
    ["git@github.com:acme/tests.git", "github", "https://github.com/acme/tests/compare/main...feature/a%23b?expand=1"],
    [
      "ssh://git@git.example.org:2222/group/sub/tests.git",
      "gitlab",
      "https://git.example.org/group/sub/tests/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fa%23b&merge_request%5Btarget_branch%5D=main",
    ],
    ["ssh://git@ssh.github.com:443/acme/tests.git", "github", "https://github.com/acme/tests/compare/main...feature/a%23b?expand=1"],
    ["https://github.com/acme/my%20tests.git", "github", "https://github.com/acme/my%20tests/compare/main...feature/a%23b?expand=1"],
    ["http://github.local:8080/acme/tests.git", "github", "https://github.local/acme/tests/compare/main...feature/a%23b?expand=1"],
    ["https://github.local:8443/acme/tests.git", "github", "https://github.local:8443/acme/tests/compare/main...feature/a%23b?expand=1"],
  ] as const)("is built from %s", (remote, provider, expected) => {
    const repository = remoteWebRepository(remote)!
    expect(pullRequestUrl(provider, repository.host, repository.path, "main", "feature/a#b")).toBe(expected)
  })

  it("has no page for a folder on disk", () => {
    expect([remoteWebRepository("file:///srv/repo.git"), remoteWebRepository("C:\\repos\\tests.git")]).toEqual([undefined, undefined])
  })
})
