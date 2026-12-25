import type { KVStore, SqliteRow } from "../db"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import { isGitProvider } from "@shared/types/GitProvider"
import type { GitMergePick } from "@shared/types/GitMergePick"
import type { GitMergeSide } from "@shared/types/GitMergeSide"
import type { JsonValue } from "@shared/types/JsonValue"
import { isWorkspaceGitMode, type WorkspaceGitMode } from "@shared/types/WorkspaceGitMode"
import type { WorkspaceGitError } from "@shared/types/WorkspaceGitError"
import type { WorkspaceGitState } from "@shared/types/WorkspaceGitState"
import { BRANCH_TABLES, getMapped, mustExist, parseJson, queryMapped, toJson } from "./helpers"

/** A tracked workspace's binding to its git repository: one `workspace_git` row. */
export interface WorkspaceGitBinding {
  readonly workspaceId: string
  /** Null while the history is local only. */
  readonly remoteUrl: string | null
  /** The branch open now: the one the database holds and the remote is synced with. */
  readonly branch: string
  /**
   * The branch the others start from and merge into. While
   * {@link baseBranchKnown} is false this is only the open branch's name
   * standing in, and nothing may merge or delete on the strength of it.
   */
  readonly baseBranch: string
  /** False for a workspace tracked before it could have branches, until its repository has been asked which one is its main branch. */
  readonly baseBranchKnown: boolean
  readonly mode: WorkspaceGitMode
  readonly readOnly: boolean
  readonly state: WorkspaceGitState
  readonly lastError: WorkspaceGitError | null
  readonly lastSyncedCommit: string | null
  readonly lastSyncedAt: string | null
  /**
   * The commit the clone was on before a fast-forward or a discard moved it,
   * while the import of where it moved to has not committed. Non-null outside
   * a running integration: the clone is ahead of the database.
   */
  readonly integratingFrom: string | null
  /** The `gh`/`glab` account the remote is reached as; null: the user's own credential helpers and SSH keys. */
  readonly account: GitAccountRef | null
  /**
   * The last merge with the remote had no common ancestor. The merge row that
   * says so goes when the merge ends, so the divergence an abandoned two-way
   * merge leaves needs it to explain itself.
   */
  readonly unrelatedMerge: boolean
}

const COLUMNS =
  "workspace_id, remote_url, branch, base_branch, mode, read_only, state, last_error, last_synced_commit, last_synced_at, integrating_from, " +
  "account_provider, account_host, account_login, unrelated_merge"

/** The codes of a failure that is the remote's, as a SQL list: one that is gone has none. */
const REMOTE_FAILURES = "'auth_failed', 'account_unavailable', 'non_fast_forward', 'permission_denied', 'network_error', 'timeout'"

/** The account columns, set to the three values that follow, or to NULL by {@link accountValues} of null. */
const SET_ACCOUNT = "account_provider = ?, account_host = ?, account_login = ?"

function accountValues(account: GitAccountRef | null): [string | null, string | null, string | null] {
  return account === null ? [null, null, null] : [account.provider, account.host, account.login]
}

/** The project runs of a workspace: they have no workspace of their own. Binds the workspace id. */
const OF_WORKSPACE_PROJECT = "project_id IN (SELECT id FROM collections WHERE workspace_id = ?)"

/**
 * A merge waiting for the user, as the row persists it: the commits and the
 * picks made so far. Its conflicts are never stored — the same trees and picks
 * recompute them, which is what makes a restart free.
 *
 * `baseCommit` is null when the two copies share no ancestor, which makes the
 * merge two ways: nothing is a change from anything, so every field both
 * copies hold differently is a conflict.
 */
export interface WorkspaceMerge {
  readonly workspaceId: string
  readonly baseCommit: string | null
  readonly ourCommit: string
  readonly theirCommit: string
  readonly picks: readonly GitMergePick[]
  /** `theirs` is the main branch being merged into the open one, not the remote's copy. */
  readonly fromBase: boolean
}

/** The last run one branch made of a workflow. */
export interface BranchRun {
  readonly runId: string
  readonly status: string
  readonly startedAt: string
  /** The workflow's revision the run executed; null when it was not recorded. */
  readonly workflowRev: number | null
}

/**
 * What a remote left on the row: where a sync got to, whether it refused our
 * pushes, and how the branches that are not open stand with it. None of it
 * carries over to another remote.
 */
const CLEAR_SYNC_RECORD = "last_synced_commit = NULL, last_synced_at = NULL, read_only = 0, left_branches = '{}'"

/**
 * How a branch stood when another one was opened in its place: apart from its
 * remote copy after a merge the user gave up on, or refused by the host. Only
 * these outlast a switch. A cycle's failure is retried by the next cycle, on
 * whichever branch is open then.
 */
interface LeftBranch {
  readonly diverged: boolean
  readonly lastError: WorkspaceGitError | null
  readonly readOnly: boolean
  readonly unrelatedMerge: boolean
}

/** The branches left, by name. A Map, because a branch may be called anything an object already has. */
function readLeft(text: string): Map<string, LeftBranch> {
  return new Map(Object.entries(parseJson<Record<string, LeftBranch>>(text)))
}

const STATES: readonly string[] = ["idle", "syncing", "merging", "diverged", "error"] satisfies readonly WorkspaceGitState[]

function isState(value: string): value is WorkspaceGitState {
  return STATES.includes(value)
}

interface WorkspaceGitRow extends SqliteRow {
  readonly workspace_id: string
  readonly remote_url: string | null
  readonly branch: string
  readonly base_branch: string | null
  readonly mode: string
  readonly read_only: number
  readonly state: string
  readonly last_error: string | null
  readonly last_synced_commit: string | null
  readonly last_synced_at: string | null
  readonly integrating_from: string | null
  readonly account_provider: string | null
  readonly account_host: string | null
  readonly account_login: string | null
  readonly unrelated_merge: number
}

interface MergeRow extends SqliteRow {
  readonly workspace_id: string
  readonly base_commit: string | null
  readonly our_commit: string
  readonly their_commit: string
  readonly from_base: number
}

interface MergePickRow extends SqliteRow {
  readonly base_commit: string | null
  readonly record_id: string
  readonly path: string
  readonly side: string | null
  readonly value: string | null
}

/** Which workspaces have a git history, and how each one syncs. No row: not tracked. */
export class WorkspaceGitRepository {
  public constructor(private readonly store: KVStore) {}

  public get(workspaceId: string): WorkspaceGitBinding | undefined {
    return getMapped(this.store, `SELECT ${COLUMNS} FROM workspace_git WHERE workspace_id = ?`, [workspaceId], rowToBinding)
  }

  public listAll(): readonly WorkspaceGitBinding[] {
    return queryMapped(this.store, `SELECT ${COLUMNS} FROM workspace_git ORDER BY workspace_id`, [], rowToBinding)
  }

  /** A history that starts now has one branch, which is its main one. */
  public insert(workspaceId: string, mode: WorkspaceGitMode): WorkspaceGitBinding {
    this.store.transaction((store) => {
      store.set("INSERT INTO workspace_git (workspace_id, mode) VALUES (?, ?)", [workspaceId, mode])
      store.set("UPDATE workspace_git SET base_branch = branch WHERE workspace_id = ?", [workspaceId])
    })
    return mustExist(this.get(workspaceId), `workspace_git ${workspaceId} missing after insert`)
  }

  public setMode(workspaceId: string, mode: WorkspaceGitMode): boolean {
    return this.store.set("UPDATE workspace_git SET mode = ? WHERE workspace_id = ?", [mode, workspaceId]).changes > 0
  }

  /**
   * `branch` is open now, after a switch that has already moved the clone. How
   * the branch being left stood, whether the host refused its pushes and
   * whether it was left apart from its remote copy, says nothing about this
   * one: it is kept for the branch being left, and this one gets back what was
   * kept for it, or starts idle. A run still going moves along, or it would
   * vanish from the lists while running: only a new branch can be opened
   * during one, as a switch is refused.
   */
  public openBranch(workspaceId: string, branch: string): void {
    this.store.transaction((store) => {
      store.set(
        `UPDATE runs SET branch = ? WHERE workspace_id = ? AND branch IS NOT NULL AND status IN ('pending', 'running')`,
        [branch, workspaceId],
      )
      store.set(
        `UPDATE project_runs SET branch = ? WHERE ${OF_WORKSPACE_PROJECT} AND branch IS NOT NULL AND status IN ('pending', 'running')`,
        [branch, workspaceId],
      )
      const leaving = this.get(workspaceId)
      if (leaving === undefined) return
      const left = this.leftBranches(store, workspaceId)
      const diverged = leaving.state === "diverged"
      const refusal = leaving.readOnly && leaving.lastError?.code === "permission_denied"
      if (diverged || leaving.readOnly) {
        left.set(leaving.branch, {
          diverged,
          lastError: diverged || refusal ? leaving.lastError : null,
          readOnly: leaving.readOnly,
          unrelatedMerge: leaving.unrelatedMerge,
        })
      } else {
        left.delete(leaving.branch)
      }
      const back = left.get(branch)
      left.delete(branch)
      store.set(
        "UPDATE workspace_git SET branch = ?, state = ?, last_error = ?, unrelated_merge = ?, read_only = ?, " +
          "last_synced_commit = NULL, last_synced_at = NULL, left_branches = ? WHERE workspace_id = ?",
        [
          branch,
          back?.diverged === true ? "diverged" : "idle",
          back === undefined || back.lastError === null ? null : toJson(back.lastError),
          back?.unrelatedMerge === true ? 1 : 0,
          back?.readOnly === true ? 1 : 0,
          toJson(Object.fromEntries(left)),
          workspaceId,
        ],
      )
    })
  }

  /** `branch` is gone, or the host has just taken a push to it: how it was left is over. */
  public forgetBranch(workspaceId: string, branch: string): void {
    this.store.transaction((store) => {
      const left = this.leftBranches(store, workspaceId)
      if (left.delete(branch)) this.setLeftBranches(store, workspaceId, left)
    })
  }

  private leftBranches(store: KVStore, workspaceId: string): Map<string, LeftBranch> {
    const row = store.get<{ left_branches: string } & SqliteRow>("SELECT left_branches FROM workspace_git WHERE workspace_id = ?", [workspaceId])
    return row === undefined ? new Map() : readLeft(row.left_branches)
  }

  private setLeftBranches(store: KVStore, workspaceId: string, left: ReadonlyMap<string, LeftBranch>): void {
    store.set("UPDATE workspace_git SET left_branches = ? WHERE workspace_id = ?", [toJson(Object.fromEntries(left)), workspaceId])
  }

  /** Which branch is the main one: said once, when a workspace is opened from git or one tracked before branches is first asked. */
  public setBaseBranch(workspaceId: string, branch: string): void {
    this.store.set("UPDATE workspace_git SET base_branch = ? WHERE workspace_id = ?", [branch, workspaceId])
  }

  /** The newest run of a workflow made on `branch`; an older run with no branch label is not one. */
  public lastRunOnBranch(workspaceId: string, workflowId: string, branch: string): BranchRun | undefined {
    const row = this.store.get<{ id: string; status: string; createdAt: string; workflow_rev: number | null } & SqliteRow>(
      "SELECT id, status, createdAt, workflow_rev FROM runs WHERE workspace_id = ? AND workflow_id = ? AND branch = ? ORDER BY createdAt DESC, id DESC LIMIT 1",
      [workspaceId, workflowId, branch],
    )
    return row === undefined ? undefined : { runId: row.id, status: row.status, startedAt: row.createdAt, workflowRev: row.workflow_rev }
  }

  /** The runs and project runs `from` made are `to`'s now: what they tested is what `to` holds. */
  public relabelRuns(workspaceId: string, from: string, to: string): void {
    this.store.transaction((store) => {
      store.set("UPDATE runs SET branch = ? WHERE workspace_id = ? AND branch = ?", [to, workspaceId, from])
      store.set(`UPDATE project_runs SET branch = ? WHERE ${OF_WORKSPACE_PROJECT} AND branch = ?`, [to, workspaceId, from])
    })
  }

  /** The runs and project runs made on a branch that is gone for good, unmerged. */
  public deleteRuns(workspaceId: string, branch: string): void {
    this.store.transaction((store) => {
      store.delete("DELETE FROM runs WHERE workspace_id = ? AND branch = ?", [workspaceId, branch])
      store.delete(`DELETE FROM project_runs WHERE ${OF_WORKSPACE_PROJECT} AND branch = ?`, [workspaceId, branch])
    })
  }

  /** Bring back the workspace's records with these ids that were set aside, as they were left. */
  public restoreParked(workspaceId: string, ids: readonly string[]): void {
    for (const table of BRANCH_TABLES) {
      this.store.set(`UPDATE ${table} SET parked = 0 WHERE workspace_id = ? AND parked = 1 AND id IN (SELECT value FROM json_each(?))`, [
        workspaceId,
        toJson(ids),
      ])
    }
    this.releaseKept(workspaceId, ids)
  }

  /**
   * The ids of set-aside records that a branch git can no longer see may hold:
   * the remote's once it is disconnected, or any of a lost clone's. None of
   * them is deleted on what the visible branches say.
   */
  public listKept(workspaceId: string): readonly string[] {
    const row = this.store.get<{ kept_records: string } & SqliteRow>("SELECT kept_records FROM workspace_git WHERE workspace_id = ?", [workspaceId])
    return row === undefined ? [] : parseJson<string[]>(row.kept_records)
  }

  public keepRecords(workspaceId: string, ids: readonly string[]): void {
    this.setKept(workspaceId, [...new Set([...this.listKept(workspaceId), ...ids])])
  }

  /** The open branch has these again, or a branch of the remote holds them: the normal rule is back for them. */
  public releaseKept(workspaceId: string, ids: readonly string[]): void {
    const released = new Set(ids)
    this.setKept(workspaceId, this.listKept(workspaceId).filter((id) => !released.has(id)))
  }

  private setKept(workspaceId: string, ids: readonly string[]): void {
    this.store.set("UPDATE workspace_git SET kept_records = ? WHERE workspace_id = ?", [toJson(ids), workspaceId])
  }

  /** The ids of the workspace's records that are set aside: some other branch had them when they were. */
  public listParked(workspaceId: string, tables: readonly (typeof BRANCH_TABLES)[number][] = BRANCH_TABLES): readonly string[] {
    return tables.flatMap((table) =>
      this.store
        .query<{ id: string } & SqliteRow>(`SELECT id FROM ${table} WHERE workspace_id = ? AND parked = 1`, [workspaceId])
        .map((row) => row.id),
    )
  }

  /** Delete these records for good, with their runs, versions and secrets, unless one has been brought back since. */
  public deleteParked(workspaceId: string, ids: readonly string[]): void {
    this.store.transaction((store) => {
      for (const table of BRANCH_TABLES) {
        store.delete(`DELETE FROM ${table} WHERE workspace_id = ? AND parked = 1 AND id IN (SELECT value FROM json_each(?))`, [
          workspaceId,
          toJson(ids),
        ])
      }
    })
  }

  /** Whether the host refuses this user's pushes. Not part of {@link CLEAR_SYNC_RECORD}: a push sets and clears it, not a change of remote. */
  public setReadOnly(workspaceId: string, readOnly: boolean): boolean {
    return this.store.set("UPDATE workspace_git SET read_only = ? WHERE workspace_id = ?", [readOnly ? 1 : 0, workspaceId]).changes > 0
  }

  /** Where a successful cycle left the two: the remote commit it integrated or pushed, and when. */
  public recordSynced(workspaceId: string, commit: string, at: string): boolean {
    return this.store.set("UPDATE workspace_git SET last_synced_commit = ?, last_synced_at = ? WHERE workspace_id = ?", [
      commit,
      at,
      workspaceId,
    ]).changes > 0
  }

  /**
   * Record, before the clone moves, the commit it is leaving — or null once the
   * database holds the tree the clone is on. Cleared in the same transaction as
   * the import, so the two commit together.
   */
  public setIntegratingFrom(workspaceId: string, commit: string | null): boolean {
    return this.store.set("UPDATE workspace_git SET integrating_from = ? WHERE workspace_id = ?", [commit, workspaceId]).changes > 0
  }

  /**
   * `lastError` is cleared unless given: a state change that is not an error
   * means the last one is over. It is stored as JSON, so its code survives as a
   * code rather than as a prefix of the message.
   */
  public setState(workspaceId: string, state: WorkspaceGitState, lastError: WorkspaceGitError | null = null): boolean {
    return this.store.set("UPDATE workspace_git SET state = ?, last_error = ? WHERE workspace_id = ?", [
      state,
      lastError === null ? null : toJson({ code: lastError.code, message: lastError.message }),
      workspaceId,
    ]).changes > 0
  }

  /**
   * Bind the workspace to a remote, reached as `account`. A sync commit, a
   * sync time and a read-only flag belong to the remote they came from, so
   * none survives a change of remote. `state` and `last_error` are about the
   * local repository's last cycle, which a remote does not undo: they are
   * left as they are. The main branch follows the one connected, unless another
   * branch is open. Connecting can rename the open branch: its runs are
   * relabelled with it, or the run lists would lose them.
   */
  public setRemote(workspaceId: string, remoteUrl: string, branch: string, account: GitAccountRef | null): boolean {
    return this.store.transaction((store) => {
      store.set(
        "UPDATE runs SET branch = ? WHERE workspace_id = ? AND branch = (SELECT branch FROM workspace_git WHERE workspace_id = ?) AND branch <> ?",
        [branch, workspaceId, workspaceId, branch],
      )
      store.set(
        `UPDATE project_runs SET branch = ? WHERE ${OF_WORKSPACE_PROJECT} AND branch = (SELECT branch FROM workspace_git WHERE workspace_id = ?) AND branch <> ?`,
        [branch, workspaceId, workspaceId, branch],
      )
      return store.set(
        `UPDATE workspace_git SET remote_url = ?, branch = ?, base_branch = CASE WHEN branch = base_branch THEN ? ELSE base_branch END, ` +
          `${SET_ACCOUNT}, ${CLEAR_SYNC_RECORD} WHERE workspace_id = ?`,
        [remoteUrl, branch, branch, ...accountValues(account), workspaceId],
      ).changes > 0
    })
  }

  /**
   * Reach the same remote as another account, or as the user's own
   * credentials. A refused push was this user's, so whether the next one is
   * refused is open again: the read-only flag goes, on the branches that are
   * not open too. Where the two last agreed is about the remote, not who reads
   * it, and stays.
   */
  public setAccount(workspaceId: string, account: GitAccountRef | null): boolean {
    return this.store.transaction((store) => {
      const left = new Map<string, LeftBranch>()
      for (const [branch, was] of this.leftBranches(store, workspaceId)) {
        if (was.diverged) left.set(branch, { ...was, readOnly: false })
      }
      this.setLeftBranches(store, workspaceId, left)
      return store.set(`UPDATE workspace_git SET ${SET_ACCOUNT}, read_only = 0 WHERE workspace_id = ?`, [
        ...accountValues(account),
        workspaceId,
      ]).changes > 0
    })
  }

  /**
   * Back to local only. The branch stays: it is the local repository's own;
   * the account goes with the remote it reached. A merge waiting on the
   * remote's commit has nothing left to finish, so it goes in the same
   * transaction, picks and all. The workspace is idle again after a merge, a
   * divergence or a failure to reach the remote, all about one it no longer
   * has. Any other failure, a commit that could not be made say, stays.
   * `keep` names the records only the remote's branches may still hold: they
   * are kept from the moment those are out of sight ({@link listKept}).
   */
  public clearRemote(workspaceId: string, keep: readonly string[] = []): boolean {
    return this.store.transaction((store) => {
      this.keepRecords(workspaceId, keep)
      store.delete("DELETE FROM workspace_merge WHERE workspace_id = ?", [workspaceId])
      store.set(
        "UPDATE workspace_git SET state = 'idle', last_error = NULL WHERE workspace_id = ? " +
          `AND (state IN ('merging', 'diverged') OR (state = 'error' AND json_extract(last_error, '$.code') IN (${REMOTE_FAILURES})))`,
        [workspaceId],
      )
      return store.set(`UPDATE workspace_git SET remote_url = NULL, ${SET_ACCOUNT}, ${CLEAR_SYNC_RECORD}, unrelated_merge = 0 WHERE workspace_id = ?`, [
        ...accountValues(null),
        workspaceId,
      ]).changes > 0
    })
  }

  /**
   * Stop tracking. Its other branches go with its history, so nothing can bring
   * back what they had set aside: that goes too. Runs lose their branch label, or
   * tracking again would hide those of a branch that no longer exists.
   */
  public delete(workspaceId: string): boolean {
    return this.store.transaction((store) => {
      this.deleteParked(workspaceId, this.listParked(workspaceId))
      store.set("UPDATE runs SET branch = NULL WHERE workspace_id = ?", [workspaceId])
      store.set(`UPDATE project_runs SET branch = NULL WHERE ${OF_WORKSPACE_PROJECT}`, [workspaceId])
      return store.delete("DELETE FROM workspace_git WHERE workspace_id = ?", [workspaceId]).changes > 0
    })
  }

  /**
   * The merge waiting for this workspace, or undefined. Picks are returned only
   * for the merge's own base commit: one made against a base the merge no
   * longer has is about different conflicts and settles nothing. `IS ?` reads
   * a two-way merge's NULL base, which `= ?` never matches.
   */
  public getMerge(workspaceId: string): WorkspaceMerge | undefined {
    const row = getMapped(this.store, "SELECT workspace_id, base_commit, our_commit, their_commit, from_base FROM workspace_merge WHERE workspace_id = ?", [workspaceId], rowToMerge)
    if (row === undefined) return undefined
    const picks = queryMapped(
      this.store,
      "SELECT base_commit, record_id, path, side, value FROM workspace_merge_pick WHERE workspace_id = ? AND base_commit IS ? ORDER BY record_id, path",
      [workspaceId, row.baseCommit],
      rowToPick,
    )
    return { ...row, picks }
  }

  /** Begin a merge, replacing any earlier one and its picks: the old conflicts are not these conflicts. A null base is a two-way merge, and the row keeps that so a later divergence can say so. */
  public startMerge(
    workspaceId: string,
    baseCommit: string | null,
    ourCommit: string,
    theirCommit: string,
    picks: readonly GitMergePick[],
    fromBase = false,
  ): void {
    this.store.transaction((store) => {
      store.delete("DELETE FROM workspace_merge WHERE workspace_id = ?", [workspaceId])
      store.set("INSERT INTO workspace_merge (workspace_id, base_commit, our_commit, their_commit, from_base) VALUES (?, ?, ?, ?, ?)", [
        workspaceId,
        baseCommit,
        ourCommit,
        theirCommit,
        fromBase ? 1 : 0,
      ])
      // Only a merge with the remote leaves a divergence behind that has to explain itself.
      store.set("UPDATE workspace_git SET unrelated_merge = ? WHERE workspace_id = ?", [baseCommit === null && !fromBase ? 1 : 0, workspaceId])
      this.insertPicks(store, workspaceId, baseCommit, picks)
    })
  }

  /**
   * Replace the merge's picks. False, and nothing written, when the merge has
   * moved on to another base commit: these picks settle conflicts it no longer has.
   */
  public setMergePicks(workspaceId: string, baseCommit: string | null, picks: readonly GitMergePick[]): boolean {
    return this.store.transaction((store) => {
      const row = store.get<{ base_commit: string | null } & SqliteRow>("SELECT base_commit FROM workspace_merge WHERE workspace_id = ?", [workspaceId])
      if (row === undefined || row.base_commit !== baseCommit) return false
      store.delete("DELETE FROM workspace_merge_pick WHERE workspace_id = ?", [workspaceId])
      this.insertPicks(store, workspaceId, baseCommit, picks)
      return true
    })
  }

  /** No merge is waiting any more. Its picks go with it. */
  public clearMerge(workspaceId: string): boolean {
    return this.store.delete("DELETE FROM workspace_merge WHERE workspace_id = ?", [workspaceId]).changes > 0
  }

  /** {@link clearMerge} and the state the workspace leaves the merge in, as one write: never a row with no merge that still says `merging`. */
  public endMerge(workspaceId: string, state: WorkspaceGitState, lastError: WorkspaceGitError | null): void {
    this.store.transaction(() => {
      this.clearMerge(workspaceId)
      this.setState(workspaceId, state, lastError)
    })
  }

  private insertPicks(store: KVStore, workspaceId: string, baseCommit: string | null, picks: readonly GitMergePick[]): void {
    for (const pick of picks) {
      store.set("INSERT OR REPLACE INTO workspace_merge_pick (workspace_id, base_commit, record_id, path, side, value) VALUES (?, ?, ?, ?, ?, ?)", [
        workspaceId,
        baseCommit,
        pick.recordId,
        pick.path,
        "value" in pick ? null : pick.side,
        "value" in pick ? toJson(pick.value) : null,
      ])
    }
  }
}

function rowToBinding(row: WorkspaceGitRow): WorkspaceGitBinding {
  if (!isWorkspaceGitMode(row.mode) || !isState(row.state)) {
    throw new Error(`workspace_git ${row.workspace_id} holds an unknown mode or state: ${row.mode}/${row.state}`)
  }
  return {
    workspaceId: row.workspace_id,
    remoteUrl: row.remote_url,
    branch: row.branch,
    baseBranch: row.base_branch ?? row.branch,
    baseBranchKnown: row.base_branch !== null,
    mode: row.mode,
    readOnly: row.read_only === 1,
    state: row.state,
    lastError: row.last_error === null ? null : parseJson<WorkspaceGitError>(row.last_error),
    lastSyncedCommit: row.last_synced_commit,
    lastSyncedAt: row.last_synced_at,
    integratingFrom: row.integrating_from,
    account: rowToAccount(row),
    unrelatedMerge: row.unrelated_merge === 1,
  }
}

/** All three columns or none: a row with only some of them names no account it could sign in as. */
function rowToAccount(row: WorkspaceGitRow): GitAccountRef | null {
  const { account_provider: provider, account_host: host, account_login: login } = row
  if (provider === null && host === null && login === null) return null
  if (!isGitProvider(provider) || host === null || login === null) {
    throw new Error(`workspace_git ${row.workspace_id} holds an incomplete or unknown account: ${String(provider)}/${String(host)}/${String(login)}`)
  }
  return { provider, host, login }
}

/** The merge row without its picks, which are read separately. */
function rowToMerge(row: MergeRow): Omit<WorkspaceMerge, "picks"> {
  return {
    workspaceId: row.workspace_id,
    baseCommit: row.base_commit,
    ourCommit: row.our_commit,
    theirCommit: row.their_commit,
    fromBase: row.from_base === 1,
  }
}

/** A pick row as the pick it holds: a copy, or a value of the user's own, and never both. */
function rowToPick(row: MergePickRow): GitMergePick {
  if (row.value !== null) {
    if (row.side !== null) throw new Error(`workspace_merge_pick holds both a side and a value at ${row.record_id} ${row.path}`)
    return { recordId: row.record_id, path: row.path, value: parseJson<JsonValue>(row.value) }
  }
  if (row.side === null || !isMergeSide(row.side)) throw new Error(`workspace_merge_pick holds neither a side nor a value at ${row.record_id} ${row.path}`)
  return { recordId: row.record_id, path: row.path, side: row.side }
}

function isMergeSide(value: string): value is GitMergeSide {
  return value === "ours" || value === "theirs"
}
