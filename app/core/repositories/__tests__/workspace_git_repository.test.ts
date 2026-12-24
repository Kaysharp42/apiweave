import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import { initDatabase, type InitializedDatabase } from "../../db"
import { CollectionRepository } from "../CollectionRepository"
import { ProjectRunRepository } from "../ProjectRunRepository"
import { RunRepository } from "../RunRepository"
import { WorkflowRepository } from "../WorkflowRepository"
import { WorkspaceGitRepository } from "../WorkspaceGitRepository"
import { WorkspaceRepository } from "../WorkspaceRepository"

const ACCOUNT: GitAccountRef = { provider: "github", host: "github.com", login: "octo" }

let db: InitializedDatabase
let workspaceGit: WorkspaceGitRepository
let workspaceId: string

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Acme", slug: "acme" }).workspaceId
  workspaceGit = new WorkspaceGitRepository(db.kvStore)
  workspaceGit.insert(workspaceId, "auto")
})

afterEach(() => {
  db.close()
})

describe("a merge waiting for the user", () => {
  const PICK = { recordId: "wf", path: "name", side: "ours" as const }
  const VALUE = { recordId: "wf", path: "description", value: { note: ["kept", true, null] } }

  it("holds a two-way merge with no base commit, and reads its picks back", () => {
    workspaceGit.startMerge(workspaceId, null, "ours".repeat(10), "theirs".repeat(10), [PICK])

    expect(workspaceGit.getMerge(workspaceId)).toEqual({
      fromBase: false,
      workspaceId,
      baseCommit: null,
      ourCommit: "ours".repeat(10),
      theirCommit: "theirs".repeat(10),
      picks: [PICK],
    })
  })

  it("round-trips a value of the user's own beside a copy pick", () => {
    workspaceGit.startMerge(workspaceId, "base", "ours", "theirs", [PICK, VALUE])

    // In record and path order, whatever order they were made in.
    expect(workspaceGit.getMerge(workspaceId)?.picks).toEqual([VALUE, PICK])
  })

  it("refuses a pick row that carries both a copy and a value, or neither", () => {
    workspaceGit.startMerge(workspaceId, "base", "ours", "theirs", [])
    db.kvStore.set("INSERT INTO workspace_merge_pick (workspace_id, base_commit, record_id, path, side, value) VALUES (?, 'base', 'wf', 'a', 'ours', '\"x\"')", [
      workspaceId,
    ])
    expect(() => workspaceGit.getMerge(workspaceId)).toThrow(/holds both a side and a value/)

    db.kvStore.set("INSERT OR REPLACE INTO workspace_merge_pick (workspace_id, base_commit, record_id, path, side, value) VALUES (?, 'base', 'wf', 'a', NULL, NULL)", [
      workspaceId,
    ])
    expect(() => workspaceGit.getMerge(workspaceId)).toThrow(/holds neither a side nor a value/)
  })

  it("replaces the picks only for the merge's own base, two-way's null included", () => {
    workspaceGit.startMerge(workspaceId, "base", "ours", "theirs", [])

    expect(workspaceGit.setMergePicks(workspaceId, "base", [PICK])).toBe(true)
    expect(workspaceGit.getMerge(workspaceId)?.picks).toEqual([PICK])
    expect(workspaceGit.setMergePicks(workspaceId, "another", [])).toBe(false)

    workspaceGit.startMerge(workspaceId, null, "ours", "theirs", [])
    expect(workspaceGit.setMergePicks(workspaceId, null, [PICK])).toBe(true)
    expect(workspaceGit.getMerge(workspaceId)).toMatchObject({ baseCommit: null, picks: [PICK] })
  })

  it("remembers a two-way merge's basis past the row, so an abandoned one can still explain itself", () => {
    workspaceGit.startMerge(workspaceId, "base", "ours", "theirs", [])
    expect(workspaceGit.get(workspaceId)?.unrelatedMerge).toBe(false)

    workspaceGit.startMerge(workspaceId, null, "ours", "theirs", [])
    expect(workspaceGit.get(workspaceId)?.unrelatedMerge).toBe(true)

    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", null)
    workspaceGit.clearRemote(workspaceId)
    expect(workspaceGit.get(workspaceId)?.unrelatedMerge).toBe(false)
  })

  it("goes with the remote the merge waited on", () => {
    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", null)
    workspaceGit.startMerge(workspaceId, null, "ours", "theirs", [PICK])

    workspaceGit.clearRemote(workspaceId)

    expect(workspaceGit.getMerge(workspaceId)).toBeUndefined()
  })
})

describe("records kept for a branch out of sight", () => {
  it("add up across disconnects, and are released when the open branch has them again", () => {
    workspaceGit.clearRemote(workspaceId, ["a", "b"])
    workspaceGit.clearRemote(workspaceId, ["b", "c"])
    expect(workspaceGit.listKept(workspaceId)).toEqual(["a", "b", "c"])

    workspaceGit.restoreParked(workspaceId, ["b", "d"])

    expect(workspaceGit.listKept(workspaceId)).toEqual(["a", "c"])
  })
})

describe("a failure, once its remote is gone", () => {
  it("goes with the remote when it was the remote's, and stays when it was the workspace's own", () => {
    const network = { code: "network_error" as const, message: "could not resolve host" }
    const author = { code: "identity_missing" as const, message: "git does not know who you are" }
    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", null)

    workspaceGit.setState(workspaceId, "error", network)
    workspaceGit.clearRemote(workspaceId)
    expect(workspaceGit.get(workspaceId)).toMatchObject({ state: "idle", lastError: null })

    workspaceGit.setState(workspaceId, "error", author)
    workspaceGit.clearRemote(workspaceId)
    expect(workspaceGit.get(workspaceId)).toMatchObject({ state: "error", lastError: author })
  })
})

describe("a workspace's git account", () => {
  it("is none until a remote is bound with one", () => {
    expect(workspaceGit.get(workspaceId)?.account).toBeNull()

    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", ACCOUNT)

    expect(workspaceGit.get(workspaceId)?.account).toEqual(ACCOUNT)
  })

  it("changes without touching where the two last agreed, and drops a refusal that was the old account's", () => {
    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", null)
    workspaceGit.recordSynced(workspaceId, "a".repeat(40), "2026-10-22T10:00:00.000Z")
    workspaceGit.setReadOnly(workspaceId, true)

    expect(workspaceGit.setAccount(workspaceId, ACCOUNT)).toBe(true)

    expect(workspaceGit.get(workspaceId)).toMatchObject({ account: ACCOUNT, readOnly: false, lastSyncedCommit: "a".repeat(40) })
  })

  it("goes with the remote", () => {
    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "main", ACCOUNT)

    workspaceGit.clearRemote(workspaceId)

    expect(workspaceGit.get(workspaceId)).toMatchObject({ remoteUrl: null, account: null })
  })

  it.each([
    { what: "a provider it has no tool for", values: ["bitbucket", "bitbucket.org", "octo"] },
    { what: "only some of the columns", values: ["github", null, "octo"] },
  ])("refuses a row holding $what rather than guessing an account", ({ values }) => {
    db.kvStore.set("UPDATE workspace_git SET account_provider = ?, account_host = ?, account_login = ? WHERE workspace_id = ?", [...values, workspaceId])

    expect(() => workspaceGit.get(workspaceId)).toThrow(/incomplete or unknown account/)
  })
})

describe("the branch label on runs", () => {
  it("follows the open branch when connecting renames it or a run is live on a new one, and is dropped when tracking stops", () => {
    const { workflowId } = new WorkflowRepository(db.kvStore).create({ workspaceId, name: "wf" })
    new RunRepository(db.kvStore).create({ workspaceId, workflowId })
    const projectId = new CollectionRepository(db.kvStore).create({ workspaceId, name: "project" }).collectionId
    new ProjectRunRepository(db.kvStore).create({ projectId, environmentId: null, items: [] })
    const labels = () => db.kvStore.query("SELECT branch FROM runs UNION ALL SELECT branch FROM project_runs")

    workspaceGit.setRemote(workspaceId, "https://github.com/acme/tests.git", "trunk", null)
    expect(labels()).toEqual([{ branch: "trunk" }, { branch: "trunk" }])

    // Both are still going; a finished run stays where it ran.
    const finished = new RunRepository(db.kvStore).create({ workspaceId, workflowId, status: "completed" })
    workspaceGit.openBranch(workspaceId, "feature")
    expect(labels()).toEqual([{ branch: "feature" }, { branch: "trunk" }, { branch: "feature" }])
    db.kvStore.set("DELETE FROM runs WHERE id = ?", [finished.runId])

    workspaceGit.delete(workspaceId)
    expect(labels()).toEqual([{ branch: null }, { branch: null }])
  })
})
