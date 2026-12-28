import { describe, expect, it } from "vitest"
import { openHarness, subjects, type Harness } from "./git_sync_harness"
import { makeBareRemote, rawGit } from "./git_test_utils"

const byHand = (): Harness => openHarness({ startMode: "manual" })

const commitsAt = (harness: Harness, directory: string): number => Number(rawGit(directory, harness.sandbox.env, "rev-list", "--all", "--count").trim())

describe("history that starts by hand", () => {
  it("tracks a workspace without a commit, and says its files wait, also after a restart", async () => {
    const harness = byHand()

    expect(await harness.sync.track(harness.workspaceId)).toMatchObject({ tracked: true, mode: "manual", uncommitted: true, state: "idle", lastCommit: null })
    await harness.sync.settled()
    expect(commitsAt(harness, harness.dir)).toBe(0)

    await harness.restart()
    await harness.sync.start()
    expect(await harness.sync.status(harness.workspaceId)).toMatchObject({ uncommitted: true, lastCommit: null })

    expect(await harness.sync.syncNow(harness.workspaceId)).toMatchObject({ uncommitted: false, mode: "manual" })
    expect(commitsAt(harness, harness.dir)).toBe(1)
  })

  it("opens a repository without a commit or a push", async () => {
    const first = openHarness()
    await first.sync.track(first.workspaceId)
    const remote = makeBareRemote(first.sandbox, "start.git")
    await first.sync.connectRemote(first.workspaceId, remote.url)
    const tip = rawGit(remote.dir, first.sandbox.env, "rev-parse", "main")
    const second = byHand()

    const opened = await second.sync.openFromGit(remote.url)
    if (opened.kind !== "opened") throw new Error(opened.kind)
    await second.sync.settled()

    expect(await second.sync.status(opened.workspaceId)).toMatchObject({ mode: "manual", uncommitted: false, outgoing: 0 })
    expect(commitsAt(second, `${second.cloneRoot}/${opened.workspaceId}`)).toBe(1)
    expect(rawGit(remote.dir, first.sandbox.env, "rev-parse", "main")).toBe(tip)
  })

  it("asks for the first commit before a remote or a branch, and pushes nothing of its own accord", async () => {
    const harness = byHand()
    await harness.sync.track(harness.workspaceId)
    const remote = makeBareRemote(harness.sandbox, "empty.git")

    await expect(harness.sync.connectRemote(harness.workspaceId, remote.url)).rejects.toThrow("Commit the workspace once before connecting a remote.")
    await expect(harness.sync.createBranch(harness.workspaceId, "feature")).rejects.toThrow("Commit the workspace once before creating a branch.")

    await harness.sync.syncNow(harness.workspaceId)
    await harness.sync.connectRemote(harness.workspaceId, remote.url)
    await harness.sync.settled()
    expect(await harness.sync.status(harness.workspaceId)).toMatchObject({ mode: "manual", uncommitted: false })
    expect(await subjects(harness)).toHaveLength(1)
  })
})
