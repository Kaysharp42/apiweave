import { rmSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { openHarness, passthrough, subjects, type Harness } from "./git_sync_harness"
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

  it.each([
    ["its folder was removed", async (harness: Harness) => {
      await harness.sync.track(harness.workspaceId)
      await harness.sync.settled()
      rmSync(harness.dir, { recursive: true, force: true })
    }],
    ["only its row is there, as after a crash before git init", async (harness: Harness) => {
      harness.repositories.workspaceGit.insert(harness.workspaceId, "manual")
    }],
  ])("makes the repository again at start without a commit, and says so, when %s", async (_what, lose) => {
    const harness = byHand()
    await lose(harness)

    await harness.restart()
    await harness.sync.start()
    await harness.sync.settled()

    expect(commitsAt(harness, harness.dir)).toBe(0)
    const status = await harness.sync.status(harness.workspaceId)
    expect(status).toMatchObject({ mode: "manual", uncommitted: true, state: "error", lastCommit: null })
    expect(status.lastError?.message).toContain("made again")

    expect(await harness.sync.syncNow(harness.workspaceId)).toMatchObject({ uncommitted: false, state: "idle", lastError: null })
    expect(commitsAt(harness, harness.dir)).toBe(1)
  })

  it("says why at start when the repository cannot be made again", async () => {
    let full = false
    const harness = openHarness({
      startMode: "manual",
      wrap: (git) => ({
        ...passthrough(git),
        init: async (...args) => {
          if (full) throw new Error("no room left")
          await git.init(...args)
        },
      }),
    })
    await harness.sync.track(harness.workspaceId)
    await harness.sync.settled()
    rmSync(harness.dir, { recursive: true, force: true })
    full = true

    await harness.restart()
    await harness.sync.start()
    await harness.sync.settled()

    expect((await harness.sync.status(harness.workspaceId)).lastError?.message).toBe("no room left")
  })

  it("still says that the repository was made again when the remote is out of reach", async () => {
    const harness = byHand()
    const remote = makeBareRemote(harness.sandbox)
    await harness.sync.track(harness.workspaceId)
    await harness.sync.syncNow(harness.workspaceId)
    await harness.sync.connectRemote(harness.workspaceId, remote.url)
    await harness.sync.settled()
    rmSync(harness.dir, { recursive: true, force: true })
    rmSync(remote.dir, { recursive: true, force: true })

    await harness.restart()
    await harness.sync.start()
    await harness.sync.settled()

    expect((await harness.sync.status(harness.workspaceId)).lastError?.message).toContain("made again")
  })

  it("still commits at start for a workspace whose user turned Commit automatically on", async () => {
    const harness = byHand()
    await harness.sync.track(harness.workspaceId)
    await harness.sync.setMode(harness.workspaceId, "auto")
    await harness.sync.settled()
    rmSync(harness.dir, { recursive: true, force: true })

    await harness.restart()
    await harness.sync.start()
    await harness.sync.settled()

    expect(commitsAt(harness, harness.dir)).toBe(1)
  })

  it("says nothing waits when the repository it takes over holds everything", async () => {
    const harness = byHand()
    await harness.sync.track(harness.workspaceId)
    await harness.sync.syncNow(harness.workspaceId)
    harness.repositories.workspaceGit.delete(harness.workspaceId)

    expect(await harness.sync.track(harness.workspaceId)).toMatchObject({ uncommitted: false })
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
