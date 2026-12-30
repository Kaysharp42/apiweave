import { createHash } from "node:crypto"
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { BranchReviewResult } from "@shared/types/BranchReviewResult"
import type { BranchStatusResult } from "@shared/types/BranchStatusResult"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal"
import type { GitBranchRefusalCode } from "@shared/types/GitBranchRefusalCode"
import type { GitProvider } from "@shared/types/GitProvider"
import type { MergeIntoBaseRequest } from "@shared/types/MergeIntoBaseRequest"
import type { MergeIntoBaseResult } from "@shared/types/MergeIntoBaseResult"
import type { PullRequestPageResult } from "@shared/types/PullRequestPageResult"
import type { GitBranchList } from "@shared/types/GitBranchList"
import type { GitErrorCode } from "@shared/types/GitErrorCode"
import type { GitIdentity } from "@shared/types/GitIdentity"
import type { GitMergeConflict } from "@shared/types/GitMergeConflict"
import type { GitMergeNote } from "@shared/types/GitMergeNote"
import type { GitMergePick } from "@shared/types/GitMergePick"
import type { GitMergeState } from "@shared/types/GitMergeState"
import type { GitMergeValuePick } from "@shared/types/GitMergeValuePick"
import type { GitUntrackLoss } from "@shared/types/GitUntrackLoss"
import type { MergeRecordCommits } from "@shared/types/MergeRecordCommits"
import type { MergeSideCommit } from "@shared/types/MergeSideCommit"
import type { JsonValue } from "@shared/types/JsonValue"
import type { OpenWorkspaceFromGitResult } from "@shared/types/OpenWorkspaceFromGitResult"
import type { OpenedRepository } from "@shared/types/OpenedRepository"
import type { Workspace } from "@shared/types/Workspace"
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent"
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch"
import type { WorkspaceGitCommit } from "@shared/types/WorkspaceGitCommit"
import type { WorkspaceGitCommitRequest } from "@shared/types/WorkspaceGitCommitRequest"
import type { WorkspaceGitError } from "@shared/types/WorkspaceGitError"
import type { WorkspaceGitMode } from "@shared/types/WorkspaceGitMode"
import type { WorkspaceGitState } from "@shared/types/WorkspaceGitState"
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus"
import type { WorkspacePendingChange } from "@shared/types/WorkspacePendingChange"
import { describeMergeNote } from "@shared/git-merge/notes"
import type { GitMergeTreeResult } from "@shared/git-merge/tree"
import { ATTRIBUTES_FILE, FORMAT_FILE, FormatFileSchema, isAppWritten, RecordIdSchema, WORKSPACE_FILE, WorkspaceFileSchema, issueText } from "@shared/workspace-repo/format"
import { assertNoSecretValues } from "@shared/workspace-repo/secret_storage"
import { canonicalizeRecord, recordIdOf } from "@shared/conflict-diff/canonicalize"
import { generateId } from "../id"
import { AppError, ConflictError, NotFoundError, ValidationError } from "../ipc/errors"
import { getLogger } from "../logging/logger"
import type {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  WorkflowRepository,
  WorkspaceGitBinding,
  WorkspaceGitRepository,
  WorkspaceMerge,
  WorkspaceRepository,
} from "../repositories"
import {
  MAX_FILE_BYTES,
  type WorkspaceRecords,
  type WorkspaceSnapshot,
} from "../services/workspace_repo_format"
import { WorkspaceRepoImporter } from "../services/workspace_repo_import"
import { uniqueWorkspaceSlug } from "../services/workspace_service"
import { BranchReader } from "./branch_reader"
import { pullRequestUrl, remoteWebRepository } from "./pull_request_url"
import { assertRefName, assertWorkspaceRemoteUrl, caseTwin, clashingRefName, clashingRemoteName } from "./git_arguments"
import {
  GitAccountUnavailableError,
  GitCommandError,
  GitError,
  GitIdentityMissingError,
  GitInvalidArgumentError,
  GitNonFastForwardError,
  GitNetworkError,
  GitNotARepositoryError,
  GitPermissionDeniedError,
  GitTimeoutError,
  isCheckedOutBranchRefusal,
  isNoSuchRemote,
} from "./git_errors"
import { awaitWithin } from "./git_process"
import type { GitService } from "./git_service"
import { GitStatusFactsCache, watchingWrites, type GitStatusFacts } from "./git_status_facts"
import { inProcessTreeWork, type GitTreeWork } from "./git_tree_work"
import type { GitAccountToken, GitAheadBehind, GitCredential, GitIgnoreRule, GitStatusEntry, GitTreeEntry, GitTreeListing } from "./git_types"
import { moveIntoPlace } from "./move_into_place"
import { blobId, describePendingChanges, diffTrees, recordIdOfFile } from "./pending_changes"
import { FORMAT_PATHS, isFormatPath } from "./format_paths"
import { describeFileConflicts } from "./opaque_files"
import { settleTreeEntries, withoutPaths } from "./tree_entries"
import { readWorkspaceTree, readWorkspaceTreeAt, removeCheckedOutEntry, treeTarget, writeWorkspaceTree } from "./workspace_tree"
import { appName } from "@shared/utils/appName"

/** How long auto mode waits after the last edit before it commits: one commit per burst of edits. */
export const AUTO_COMMIT_DELAY_MS = 30_000

/** How often the app looks at the remote by itself: a full cycle in auto mode, a fetch in manual mode. */
export const SYNC_INTERVAL_MS = 5 * 60_000

/**
 * How long {@link GitSyncService.dispose} waits for a running cycle or open
 * before letting the app quit; the next startup's reconcile repairs or
 * removes what it left behind.
 */
export const DISPOSE_WAIT_MS = 5_000

const trackMessage = (): string => `Start tracking this workspace in ${appName()}`
const recreateMessage = (): string => `Recreate this workspace's repository from ${appName()}`
/** Shown where history starts by hand, in place of that commit. */
const REMADE_MESSAGE = "This workspace's history was not there, so it was made again, empty. Nothing was committed: Retry commits the workspace as it is now."

/** The one remote a workspace's repository has. */
const ORIGIN = "origin"

const TRACK_FIRST_MESSAGE = "Track this workspace's version history before connecting a remote."
const ALREADY_CONNECTED_MESSAGE = "This workspace is already connected to a remote. Disconnect it first."
const UNRELATED_HISTORY_MESSAGE =
  "That repository already has history this workspace did not come from. Open a workspace from git instead."

/** The connect refusal for a repository with branches but not the one to track: which of them holds the workspace is the user's to say. */
function missingBranchMessage(branch: string): string {
  return `That repository has branches, but none called ${branch}. Choose the branch that holds this workspace, or connect an empty repository.`
}

/** The connect refusal for a repository holding another workspace, told from what its `workspace.json` says. */
function differentWorkspaceMessage(remote: { readonly workspaceId: string; readonly name: string }, workspaceId: string): string {
  if (remote.workspaceId.toLowerCase() === workspaceId.toLowerCase()) {
    return (
      `That repository holds workspace ${remote.workspaceId}, which differs from this workspace's id only in letter case, ` +
      "so the two would share one repository folder on this computer. Rename the workspace in the repository's workspace.json, then connect again."
    )
  }
  return `That repository holds a different workspace (${remote.name}). Open it from git to work on that one, or connect a repository that belongs to this workspace.`
}

const UNCONFIRMED_UNTRACK_MESSAGE =
  "Stopping tracking would delete records that only other branches have, and that was not confirmed for them, so nothing was changed. " +
  "Choose Stop tracking again to see what would be deleted."
const NO_COMMIT_MESSAGE = "Commit the workspace once before connecting a remote."
const NOTHING_TO_DISCONNECT_MESSAGE = "This workspace has no version history, so it has no remote to disconnect."
const WORKING_COPY_MESSAGE =
  "That repository is a working copy, not a bare repository, so git cannot push to its checked-out branch. " +
  "Create a bare or empty repository on your host and connect to that."
const NOT_CONNECTED_MESSAGE = "This workspace is not connected to a remote, so there is no remote state to restore."
const EDITED_DURING_DISCARD_MESSAGE = "The workspace changed while its local changes were being discarded. Try again."
const NOT_CONNECTED_ACCOUNT_MESSAGE = "This workspace is not connected to a remote. Choose the account when you connect one."
const NO_REMOTE_BRANCH_MESSAGE = "The remote does not have this workspace's branch yet, so there is no remote state to restore."

/**
 * Both sides hold commits since they last agreed and a merge the user gave up
 * on is not going to be retried by a pass: only Sync now combines them again.
 * Nothing was pushed, and every local commit stays. `diverged` means exactly
 * this, and nothing else reaches it.
 */
const DIVERGED_MESSAGE =
  "This workspace and its remote have each changed since they last agreed, and the merge was abandoned. " +
  "Nothing was pushed; this device's changes are safe. Sync now to combine the two again, or discard the local changes to match the remote."

/**
 * A remote branch that shares no commit with this workspace's history — it was
 * replaced, or this device's history folder was recreated — is merged two ways
 * when it holds this same workspace, since there is no ancestor to merge from
 * but the content is still one workspace's. A different workspace there is
 * this, met by a sync rather than a connect.
 */
const UNRELATED_REMOTE_MESSAGE =
  "The remote's branch holds history this workspace did not come from, so the two cannot be merged, and nothing was pushed. " +
  "Discard local changes to load the remote's version, or disconnect the remote to keep this device's."

/**
 * An abandoned two-way merge: both copies stay, the remote keeps what it has,
 * and Sync now offers the merge again. {@link DIVERGED_MESSAGE} says the two
 * changed since they last agreed, which two copies with no shared history
 * never did.
 */
const UNRELATED_DIVERGED_MESSAGE =
  "This device and the remote share no history, and the merge was abandoned. Nothing was pushed; this device's commits are safe. " +
  "Sync now to combine the two again, or discard the local changes to match the remote."

/** A merge that would not stop seeing new local edits: another Resolve finishes it. */
const MERGE_RETRY_MESSAGE = "This workspace changed again while the merge was being committed. Resolve the merge again to finish it."

const NOT_MERGING_MESSAGE = "This workspace has no merge in progress."
const COMMIT_WHILE_MERGING_MESSAGE = "This workspace is merging the remote's changes. Resolve or abandon the merge before committing."

/** A workspace with no merge waiting: nothing to decide, nothing to report. */
const NO_MERGE_STATE: GitMergeState = { conflicts: [], picks: [], notes: [] }

/** How many times a switch commits the edits that landed under it and starts over before giving up. */
const MAX_SWITCH_ATTEMPTS = 3

/** How many times a resolve commits the edits that landed under it and redoes the merge before leaving it for another try. */
const MAX_MERGE_ATTEMPTS = 3

/**
 * At most this many bytes of JSON in one value of the user's own. A conflict is
 * a field, a node or a file, and a whole record is what a copy pick is for; the
 * same 256 KB the app allows one response schema keeps the merge row small and
 * a paste from filling the database.
 */
const MAX_MERGE_VALUE_BYTES = 256 * 1024

/**
 * At most this many bytes of JSON across every value of the user's own in one
 * resolve. One value is capped above, but a request can name ten thousand
 * places; 4 MB is more than a merge's worth of hand-written fields and keeps
 * the row, the database write and the IPC call bounded together.
 */
const MAX_MERGE_VALUES_BYTES = 4 * 1024 * 1024

/** How many records one {@link GitSyncService.mergeRecordCommits} call reads commits for: a picker asks for what it lists. */
const MAX_MERGE_RECORD_COMMITS = 500
/** How many records' commits one {@link GitSyncService.mergeRecordCommits} call reads at once: read-only `log`s, but not 500 processes at a time. */
const MAX_MERGE_COMMITS_IN_FLIGHT = 8

/**
 * A scratch clone of an open in progress is `<cloneRoot>/.open-<random>`. No
 * workspace id can start with a `.`, so the prefix is the app's alone. Before
 * it moves to `<cloneRoot>/<id>` the clone gets {@link OPEN_MARKER}, which goes
 * once the workspace's rows are committed. So a crash mid-open leaves only
 * directories that {@link GitSyncService.reconcile} can recognise and remove:
 * a scratch clone, or a clone no row claims that carries the marker.
 */
const OPEN_SCRATCH_PREFIX = ".open-"

/** Inside `.git`, where no checkout or commit can put or remove it: `<cloneRoot>/<id>` is an open that has not finished. */
const OPEN_MARKER = "apiweave-open"

/** Inside `.git`: the branch a checkout is about to make and the commit it starts at, until the workspace is on it. */
const NEW_BRANCH_MARKER = "apiweave-new-branch"

/** How long creating a branch waits for the remote to say which names it has. */
const REMOTE_NAMES_WAIT_MS = 5_000

const disposingMessage = (): string => `${appName()} is closing, so the workspace was not opened. Open it again after the next start.`

/** A change to a workspace's records refused because a run or a recording is using them. */
class WorkspaceBusyError extends ConflictError {}

const remoteMergeMessage = (): string => `This merge is with the remote's copy of the branch, not an update from the main branch. Only the user can settle it, in ${appName()}.`

/** An open refused because the service is disposing: the app is quitting, so nothing new may start. */
export class GitSyncDisposedError extends Error {
  constructor() {
    super(disposingMessage())
    this.name = "GitSyncDisposedError"
  }
}

const NO_BRANCH_MESSAGE = "The repository has no branch checked out."
const BRANCH_EDITED_MESSAGE = "The workspace kept changing, so nothing was merged. Try again."
const baseDivergedMessage = (base: string): string =>
  `${base} on this computer and on the remote have both changed. Open ${base} and sync it, then try again.`
const OFFLINE_MESSAGE = "The remote could not be reached. Check the connection and try again."
const mainUnknownMessage = (): string =>
  `${appName()} has not yet been able to ask the remote which branch is this workspace's main one. Check the connection and try again.`
const AUTHOR_NEEDED_MESSAGE = "Git needs a name and an email address to commit as. Add them, then try again."
/** Hosts whose provider needs no account to be known. */
const WELL_KNOWN_HOSTS: Readonly<Record<string, GitProvider>> = { "github.com": "github", "gitlab.com": "gitlab" }
const TRACK_BRANCH_MESSAGE = "Track this workspace's version history before using branches."
const NO_COMMIT_BRANCH_MESSAGE = "Commit the workspace once before creating a branch."
const MERGE_BRANCH_MESSAGE = "This workspace has a merge waiting. Resolve or abandon it before switching branches."
const SWITCH_RETRY_MESSAGE = "This workspace kept changing while the branch was being switched, so nothing was switched. Try again."
const noSuchBranchMessage = (branch: string): string => `There is no branch called ${branch}.`
const invalidBranchMessage = (branch: string): string =>
  `${branch} is not a name git accepts for a branch. Avoid spaces, "..", a leading "-" or ".", and the characters ~ ^ : ? * [ \\.`
const branchClashMessage = (branch: string, other: string): string =>
  `There is already a branch called ${other}, so git cannot also have one called ${branch}. Choose another name, or rename one of the two.`
const remoteClashMessage = (branch: string, other: string): string =>
  `The remote has a branch called ${other}, which git cannot keep apart from ${branch}, so nothing was merged or pushed. Rename one of the two.`
const branchOnRemoteMessage = (branch: string): string =>
  `A branch called ${branch} already exists on the remote. Open it from the branch list, or choose another name.`
const branchExistsMessage = (branch: string): string => `A branch called ${branch} already exists. Switch to it, or choose another name.`
const connectOtherBranchMessage = (branch: string): string =>
  `This workspace already has a branch called ${branch}, with work of its own. Switch to it first, then connect.`
const DEFAULT_BRANCH_EMPTY_MESSAGE =
  "That repository has branches, but its default branch has nothing to check out, and only the default branch is opened. " +
  "Set the repository's default branch to the one that holds the workspace."

const log = getLogger("git-sync")

/** The commits of the remote's branches, out of every branch's. */
function remoteTips(tips: ReadonlyMap<string, string>): ReadonlySet<string> {
  return new Set([...tips].filter(([ref]) => ref.startsWith(`refs/remotes/${ORIGIN}/`)).map(([, tip]) => tip))
}

/** The part of {@link GitService} the sync service drives; a test can wrap it. */
export type GitSyncGit = Pick<
  GitService,
  | "init"
  | "clone"
  | "setIdentity"
  | "add"
  | "status"
  | "commit"
  | "log"
  | "lsTree"
  | "listIndex"
  | "ignoreRules"
  | "listTree"
  | "readBlobs"
  | "clean"
  | "fetch"
  | "push"
  | "remoteAdd"
  | "remoteSetUrl"
  | "remoteRemove"
  | "remoteUrls"
  | "resolvedUrl"
  | "revParse"
  | "mergeBase"
  | "mergeFastForward"
  | "mergeNoCommit"
  | "mergeAbort"
  | "show"
  | "checkoutBlob"
  | "removeFromIndex"
  | "writeTree"
  | "readTreeFiles"
  | "resetHard"
  | "countAheadBehind"
  | "countUnpushed"
  | "firstRemoteRef"
  | "listRemoteHeads"
  | "branches"
  | "refTips"
  | "deleteBranch"
  | "remoteDefaultBranch"
  | "checkout"
  | "commitTree"
  | "pushRef"
  | "countMissing"
  | "firstParentLine"
>

export interface GitSyncRepositories {
  readonly workspaces: WorkspaceRepository
  readonly collections: CollectionRepository
  readonly workflows: WorkflowRepository
  readonly environments: EnvironmentRepository
  readonly presets: NodePresetRepository
  readonly workspaceGit: WorkspaceGitRepository
}

/** A merge's three trees, read, and what the merge made of them. */
interface MergeComputation {
  readonly result: GitMergeTreeResult
  /** The ancestor, our copy and the remote copy, in that order: what the merge deletes is in them and not in `files`. */
  readonly copies: readonly ReadonlyMap<string, string>[]
  /** Links and submodules the remote copy removed, which the merge removes too; every other one stays as our commit holds it. */
  readonly entryRemovals: readonly string[]
  /** The files the format does not own, by the reference that stands for each in the trees. */
  readonly unread: ReadonlyMap<string, GitTreeListing>
  /** Your copy's files, which the checkout already holds. */
  readonly held: ReadonlyMap<string, string>
}

export interface GitSyncServiceOptions {
  /**
   * The mode a workspace starts in, `auto` when absent. By hand, tracking one and
   * opening one make no commit and no push.
   */
  readonly startMode?: WorkspaceGitMode | undefined
  /** Each tracked workspace's repository is `<cloneRoot>/<workspaceId>`; only this service writes there. */
  readonly cloneRoot: string
  readonly git: GitSyncGit
  readonly repositories: GitSyncRepositories
  /** Where trees are serialized, parsed and merged; disposed with the service. Defaults to the calling thread. */
  readonly treeWork?: GitTreeWork
  /** Defaults to {@link AUTO_COMMIT_DELAY_MS}. */
  readonly autoCommitDelayMs?: number
  /** Defaults to {@link SYNC_INTERVAL_MS}; {@link GitSyncService.start} polls at this rate. */
  readonly syncIntervalMs?: number
  /** Defaults to {@link DISPOSE_WAIT_MS}; how long {@link GitSyncService.dispose} waits for a running cycle or open. */
  readonly disposeWaitMs?: number
  /** Told every status a call or an auto commit leaves behind. Must not throw. */
  readonly onStatusChanged?: (status: WorkspaceGitStatus) => void
  /**
   * Told when the remote's tree was imported into the workspace — by a
   * fast-forward or a discard — and committed: its records changed underneath
   * whatever the renderer holds. Not told for an import that rolled back.
   */
  readonly onImported?: (workspaceId: string) => void
  /**
   * Told when {@link GitSyncService.openFromGit} created a workspace: its row
   * and records are new, so a renderer holding the workspace list must
   * refetch it. Not an import — nothing existed to change.
   */
  readonly onOpened?: (workspaceId: string) => void
  /** The names of the secrets with a value on this computer for a workspace; a review warns about the others. */
  readonly secretsWithValue?: (workspaceId: string) => ReadonlySet<string>
  /** Which provider serves a self-hosted `host`, as far as the signed-in tools know. */
  readonly providerOf?: (host: string) => Promise<GitProvider | undefined>
  /**
   * A token for a bound account, asked for once per git call that reaches an
   * HTTPS remote (`HostCliService.token`). Rejects with a {@link GitError} —
   * `account_unavailable` — when there is none. Without it, a bound account
   * cannot be used and every such call fails that way.
   */
  readonly credentials?: (account: GitAccountRef) => Promise<GitAccountToken>
  /**
   * Why the workspace's records must stay as they are right now, a run in
   * progress say, as a sentence for the user; null when they may be replaced.
   * Asked before a switch replaces them.
   */
  readonly busyWith?: (workspaceId: string) => string | null
  /**
   * Make the workspace's delayed writes now, an agent's pending layout say.
   * Asked before a switch or a discard replaces the records: made later, they
   * would edit another branch's copy, or one the user just reset. Must not throw.
   */
  readonly settleEdits?: (workspaceId: string) => void
}

/**
 * A workspace's history as commits in a git repository the app owns. The
 * database stays the truth: a commit serializes the workspace
 * (`workspaceSnapshot` → `serializeWorkspace`), writes the changed files into
 * the clone, and commits whatever git then sees — so a write that leaves the
 * tree as it was (an import of what is already committed, a run count) makes
 * no commit.
 *
 * Everything that touches one workspace's repository runs behind that
 * workspace's lock, in call order: a commit, a track and an untrack never
 * interleave, and a second call waits for the first rather than racing it.
 *
 * In auto mode, a write the repositories announce (`workspaceChanged`,
 * `workflowChanged`) starts a {@link AUTO_COMMIT_DELAY_MS} timer, and every
 * further write restarts it. The repositories announce only committed writes,
 * so a rolled-back transaction schedules nothing.
 *
 * With a remote, every cycle continues past the commit: fetch, fast-forward
 * and import, push (§3.1 steps 3–5). {@link start} also runs a pass at startup
 * and every {@link SYNC_INTERVAL_MS}: auto workspaces cycle, manual ones only
 * fetch, so their status can report incoming changes. A workspace whose call
 * is queued or running is skipped; the pass is a poll, not a second caller.
 *
 * Moving the clone to the remote's tip and importing that tree cannot be one
 * atomic step, and a clone left ahead of its database would commit the
 * inverse of the remote's change and push it. So the commit the clone is
 * leaving is recorded on the row before it moves (`integratingFrom`) and
 * cleared in the import's own transaction; every call that serializes or
 * pushes the workspace first moves a clone that still carries it back there,
 * and stops with `error` when it cannot.
 */
/** How an agent's call differs from the user's own. */
export interface AgentGitCall {
  /** The branch the agent saw open: the call is refused once another is. */
  readonly expected: string
  /** Aborted when the agent cancels: nothing more is changed or pushed. */
  readonly signal?: AbortSignal | undefined
  /**
   * Runs a step that changes the open records, with the window's saves held.
   * Without it nothing is held, and the final push is not bounded.
   */
  readonly hold?: <T>(work: () => Promise<T>) => Promise<T>
}

/** How long an agent's merge waits for the push to main, which it makes while the window is held. */
const AGENT_PUSH_WAIT_MS = 10_000

export class GitSyncService {
  private readonly repositories: GitSyncRepositories
  private readonly git: GitSyncGit
  private readonly treeWork: GitTreeWork
  private readonly delayMs: number
  private readonly intervalMs: number
  private readonly disposeWaitMs: number
  /** What git last said about each clone, for the statuses asked while nothing has written since; {@link git} keeps it honest. */
  private readonly statusFacts = new GitStatusFactsCache()
  private readonly locks = new Map<string, Promise<void>>()
  /** Each workspace's branch list refresh, queued or running, so that {@link cancelRefresh} can stop it. */
  private readonly refreshes = new Map<string, { readonly abort: AbortController; readonly list: Promise<WorkspaceBranch[]> }>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /**
   * How many committed writes each workspace's repositories have announced,
   * and the count the last commit saw. A cycle that finds them apart has an
   * edit the database holds but the clone does not, and must commit it before
   * anything — an import included — can replace it (§3.1 step 1).
   */
  private readonly writes = new Map<string, number>()
  private readonly committedWrites = new Map<string, number>()
  /** The tail of each workspace's chain of status announces; see {@link announce}. */
  private readonly announceChains = new Map<string, Promise<void>>()
  /** The status reports an edit started, still running; they never reject. */
  private readonly announcements = new Set<Promise<unknown>>()
  /** Opens run one at a time: the end of the chain, which never rejects. */
  private openQueue: Promise<void> = Promise.resolve()
  private readonly branchReader: BranchReader
  private passTimer: ReturnType<typeof setInterval> | undefined
  private started = false
  private disposed = false

  public constructor(private readonly options: GitSyncServiceOptions) {
    this.repositories = options.repositories
    this.git = watchingWrites(options.git, this.statusFacts)
    this.treeWork = options.treeWork ?? inProcessTreeWork
    this.delayMs = options.autoCommitDelayMs ?? AUTO_COMMIT_DELAY_MS
    this.intervalMs = options.syncIntervalMs ?? SYNC_INTERVAL_MS
    this.disposeWaitMs = options.disposeWaitMs ?? DISPOSE_WAIT_MS
    this.branchReader = new BranchReader({
      git: this.git,
      remote: ORIGIN,
      computeMerge: (merge, directory) => this.computeMerge(merge, directory),
      workflows: options.repositories.workflows,
      workspaceGit: options.repositories.workspaceGit,
      secretsWithValue: options.secretsWithValue,
    })
  }

  /**
   * The git facts (what the remote holds, the last commit) are asked first,
   * and the row and the write counters are read after them: an operation that
   * finished while git was answering is then in the status, not overwritten by
   * the state it started from.
   */
  public async status(workspaceId: string): Promise<WorkspaceGitStatus> {
    const asked = this.repositories.workspaceGit.get(workspaceId)
    if (asked === undefined) return untrackedStatus(workspaceId)
    const { divergence: { ahead, behind }, lastCommit } = await this.gitFacts(this.cloneDir(workspaceId), asked)
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined) return untrackedStatus(workspaceId)
    const merge = binding.state === "merging" ? this.repositories.workspaceGit.getMerge(workspaceId) : undefined
    return {
      workspaceId,
      tracked: true,
      mode: binding.mode,
      remoteUrl: binding.remoteUrl,
      branch: binding.branch,
      baseBranch: binding.baseBranch,
      account: binding.account,
      state: binding.state,
      lastError: binding.lastError,
      readOnly: binding.readOnly,
      incoming: behind,
      outgoing: ahead,
      uncommitted: this.uncommittedWrites(workspaceId),
      lastSyncedAt: binding.remoteUrl === null ? null : binding.lastSyncedAt,
      lastCommit,
      unrelatedHistory: merge !== undefined ? merge.baseCommit === null : binding.state === "diverged" && binding.unrelatedMerge,
      ...(merge?.fromBase === true ? { fromBranch: binding.baseBranch } : {}),
    }
  }

  /**
   * Every tracked workspace's status, for the switcher's icon on each row: the
   * same report `status` gives one workspace, with no entry for an untracked
   * one. Read-only: it runs no cycle and commits nothing.
   *
   * One workspace at a time: a status runs two or three git processes, and the
   * list only decorates rows, so it must not start them all at once.
   */
  public async statusAll(): Promise<readonly WorkspaceGitStatus[]> {
    const statuses: WorkspaceGitStatus[] = []
    for (const { workspaceId } of this.repositories.workspaceGit.listAll()) {
      const status = await this.status(workspaceId)
      // Untracked while the list was being read: there is nothing to report.
      if (status.tracked) statuses.push(status)
    }
    return statuses
  }

  /**
   * The part of a status git answers, read again only once something has
   * written since it was last read (see {@link GitStatusFactsCache}). A
   * status is a report, not an operation: a missing clone or git reads as
   * nothing, which is the next cycle's error to record.
   */
  private gitFacts(directory: string, binding: WorkspaceGitBinding): Promise<GitStatusFacts> {
    const key = [directory, binding.remoteUrl ?? "", binding.branch].join("\n")
    return this.statusFacts.read(key, async () => {
      const [divergence, lastCommit] = await Promise.all([this.divergence(directory, binding), this.lastCommit(directory)])
      return {
        facts: { divergence: divergence ?? { ahead: 0, behind: 0 }, lastCommit: lastCommit ?? null },
        cacheable: divergence !== undefined && lastCommit !== undefined,
      }
    })
  }

  /**
   * How this workspace stands against the remote branch, or undefined when git
   * failed. `countAheadBehind` treats a branch the remote has not got yet as
   * empty, which would report 0/0 with unpushed commits: with no remote branch
   * every commit no other remote branch has is outgoing. An unborn HEAD is
   * nothing either way.
   */
  private async divergence(directory: string, binding: WorkspaceGitBinding): Promise<GitAheadBehind | undefined> {
    if (binding.remoteUrl === null) return { ahead: 0, behind: 0 }
    try {
      const remoteRef = `refs/remotes/${ORIGIN}/${binding.branch}`
      if ((await this.git.revParse(directory, remoteRef)) === undefined) {
        if ((await this.git.revParse(directory, "HEAD")) === undefined) return { ahead: 0, behind: 0 }
        return { ahead: await this.git.countUnpushed(directory, "HEAD", ORIGIN), behind: 0 }
      }
      return await this.git.countAheadBehind(directory, "HEAD", remoteRef)
    } catch (error) {
      if (error instanceof GitError) return undefined
      throw error
    }
  }

  /**
   * Start keeping the workspace's history, holding it as it is now in a
   * commit. Tracking a tracked workspace changes nothing.
   *
   * A clone already in place is adopted, never replaced: it is what a database
   * restored from a backup that predates the `workspace_git` row leaves behind,
   * and it may hold the only copy of that history. A failure undoes only what
   * this call created — except a missing author: the workspace then stays
   * tracked, its status says `identity_missing`, and a commit that names an
   * author (`syncNow`) completes it.
   */
  public async track(workspaceId: string): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      if (this.repositories.workspaceGit.get(workspaceId) !== undefined) return this.announce(workspaceId)
      if (this.repositories.workspaces.getById(workspaceId) === undefined) throw new NotFoundError(`workspace ${workspaceId} not found`)
      const createdDirectory = !(await exists(directory))
      const createdRepository = !(await isRepository(directory))
      // The row goes in first, so an edit made while the first commit is being
      // written schedules a commit of its own instead of going unnoticed.
      this.repositories.workspaceGit.insert(workspaceId, this.startMode)
      try {
        if (this.startMode === "auto") await this.commitCycle(workspaceId, directory, { message: trackMessage() })
        else {
          // The first commit is the user's: the repository is made, and what it does not hold waits for it.
          const { branch } = this.trackedBinding(workspaceId)
          await this.prepareClone(workspaceId, directory, branch, {})
          await this.seedUncommitted(workspaceId, directory, branch)
        }
      } catch (error) {
        if (error instanceof GitIdentityMissingError) throw error
        this.repositories.workspaceGit.delete(workspaceId)
        if (createdDirectory) await this.removeClone(directory)
        else if (createdRepository) await this.removeClone(path.join(directory, ".git"))
        throw error
      }
      return this.announce(workspaceId)
    })
  }

  /** What {@link untrack} would delete that another branch holds, for the user to confirm; null when nothing. */
  public async untrackLoss(workspaceId: string): Promise<GitUntrackLoss | null> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, () => this.lossOnUntrack(workspaceId, directory))
  }

  // fallow-ignore-next-line code-duplication -- this block is method chrome (`directory`, `exclusive`) aligned with `discardLocalChanges`'s opening; the two methods share no behaviour to extract.
  /**
   * Delete the workspace's repository and stop tracking it. The remote's own
   * copy is never touched, but this history is gone: tracking again starts a
   * new one, which a remote holding the old one no longer shares.
   *
   * Records only another branch holds go too, with their runs and secrets, so
   * it is refused unless `confirm` is the {@link untrackLoss} of those there
   * are now: ones set aside since the user was asked are not deleted unseen.
   */
  public async untrack(workspaceId: string, confirm?: string): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const loss = await this.lossOnUntrack(workspaceId, directory)
      if (loss !== null && loss.confirm !== confirm) throw new ConflictError(UNCONFIRMED_UNTRACK_MESSAGE)
      this.cancelAutoCommit(workspaceId)
      await this.removeClone(directory)
      this.repositories.workspaceGit.delete(workspaceId)
      this.writes.delete(workspaceId)
      this.committedWrites.delete(workspaceId)
      return this.announce(workspaceId)
    })
  }

  /** {@link untrackLoss}, for a caller that holds the workspace's lock. */
  private async lossOnUntrack(workspaceId: string, directory: string): Promise<GitUntrackLoss | null> {
    const { workspaceGit } = this.repositories
    const binding = workspaceGit.get(workspaceId)
    const parked = workspaceGit.listParked(workspaceId)
    if (binding === undefined || parked.length === 0) return null
    const lost = new Set(await this.heldByOtherBranches(directory, binding, parked))
    const kept = new Set(workspaceGit.listKept(workspaceId))
    for (const id of parked) if (kept.has(id)) lost.add(id)
    if (lost.size === 0) return null
    const count = (table: Parameters<typeof workspaceGit.listParked>[1]): number =>
      workspaceGit.listParked(workspaceId, table).filter((id) => lost.has(id)).length
    return {
      branch: binding.branch,
      workflows: count(["workflows"]),
      projects: count(["collections"]),
      environments: count(["environments"]),
      presets: count(["node_presets"]),
      confirm: createHash("sha256").update([binding.branch, ...[...lost].sort()].join("\0")).digest("hex"),
    }
  }

  /**
   * Those of `ids` that a branch other than the open one on this device holds:
   * another here, or any on the remote, the open one's copy included, which may
   * be ahead. All of them when git cannot say: the main branch is unknown or not
   * among the branches, as in a clone that was recreated, or one cannot be read.
   */
  private async heldByOtherBranches(
    directory: string,
    { branch, baseBranch, baseBranchKnown }: WorkspaceGitBinding,
    ids: readonly string[],
  ): Promise<readonly string[]> {
    try {
      const { tips, damaged } = await this.git.refTips(directory, ORIGIN)
      const main = tips.has(`refs/heads/${baseBranch}`) || tips.has(`refs/remotes/${ORIGIN}/${baseBranch}`)
      if (damaged || !baseBranchKnown || !main) return ids
      const unheld = new Set(ids)
      await this.strikeHeld(directory, new Set([...tips].filter(([ref]) => ref !== `refs/heads/${branch}`).map(([, tip]) => tip)), unheld)
      return ids.filter((id) => !unheld.has(id))
    } catch (error) {
      log.warn("could not tell which set-aside records other branches hold", error)
      return ids
    }
  }

  /** Those of `ids` that a branch of the remote holds, as last fetched, even if one here does too: that one can be deleted first. All of them when git cannot say. */
  private async heldByRemote(directory: string, ids: readonly string[]): Promise<readonly string[]> {
    try {
      const { tips, damaged } = await this.git.refTips(directory, ORIGIN)
      const remote = remoteTips(tips)
      if (damaged || remote.size === 0) return ids
      const unheld = new Set(ids)
      await this.strikeHeld(directory, remote, unheld)
      return ids.filter((id) => !unheld.has(id))
    } catch (error) {
      log.warn("could not tell which set-aside records the remote's branches hold", error)
      return ids
    }
  }

  /**
   * Bind the workspace to the remote at `url`. A remote with no branch at all
   * receives this workspace's history; one whose history this workspace's
   * shares is joined as it is, and nothing is pushed — that is a later sync's.
   * One holding this same workspace with no shared commit starts a two-way
   * merge: the remote is bound and the status says `merging`. A remote with
   * another workspace's history, or with another branch's, is refused.
   * Re-pointing a connected workspace is a disconnect, then a connect.
   *
   * The clone's `origin` is this service's, and is built fresh: one an adopted
   * clone carries may have a `pushurl`, a fetch refspec or mirror settings
   * that would send the push somewhere other than `url`. Atomic: a failure
   * before the merge starts removes `origin` again, so the binding is as it
   * was and the clone has no remote, which is what an unbound workspace's
   * clone has. A merge that cannot be prepared leaves the remote bound and its
   * reason in the status, since the binding is what the next Sync now and the
   * merge both need. A rollback that fails cannot mask the error that caused it.
   *
   * `state` and `lastError` are not touched by the binding: they are about the
   * last commit, which connecting does not undo.
   *
   * With an `account`, the remote is reached as that account from the first
   * fetch on (see {@link credentialFor}); it must be an account on the
   * remote's host. Without one, the user's own credential helpers and SSH
   * keys answer, as they always have.
   *
   * `branch` names the remote branch to track; absent, it is the branch the
   * workspace's history is on. Choosing another puts the local history on a
   * branch of that name (keeping every commit) before the join, so a repository
   * with no branches receives this history there and a refusal leaves the local
   * branch as it was. A branch of that name already here with commits this one
   * lacks is refused: it is other work, and has to be the one open first.
   */
  public async connectRemote(
    workspaceId: string,
    url: string,
    account: GitAccountRef | null = null,
    branch?: string,
  ): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.trackedBinding(workspaceId)
      if (binding.remoteUrl !== null) throw new ConflictError(ALREADY_CONNECTED_MESSAGE)
      const remoteUrl = assertWorkspaceRemoteUrl(url)
      assertAccountFitsRemote(remoteUrl, account)
      const targetBranch = branch ?? binding.branch
      assertRefName(targetBranch)
      // A clone an earlier remote's fast-forward left moved holds commits the database does not: never push those.
      await this.returnToDatabase(workspaceId, directory)
      // A workspace tracked without an author has no commit yet: nothing to push or compare.
      const head = await this.git.revParse(directory, "HEAD")
      if (head === undefined) throw new ConflictError(NO_COMMIT_MESSAGE)
      await this.removeOrigin(directory)
      const switched = targetBranch !== binding.branch
      if (switched) await this.takeBranchName(workspaceId, directory, targetBranch, head)
      await this.git.remoteAdd(directory, ORIGIN, remoteUrl)
      let theirCommit: string | null
      try {
        theirCommit = await this.joinRemote(workspaceId, directory, remoteUrl, targetBranch, account)
      } catch (error) {
        await this.git.remoteRemove(directory, ORIGIN).catch((rollbackError: unknown) => {
          log.warn(`could not remove the remote a failed connect added for workspace ${workspaceId}`, rollbackError)
        })
        if (switched) await this.rollBackTo(workspaceId, directory, head)
        throw error
      }
      this.repositories.workspaceGit.setRemote(workspaceId, remoteUrl, targetBranch, account)
      await this.keepNewBranch(directory)
      if (theirCommit !== null) await this.startTwoWayMerge(workspaceId, directory, theirCommit)
      // The remote's branches are in sight again: kept records they hold are released now, before one can be deleted there.
      await this.dropUnheld(workspaceId, directory)
      return this.announce(workspaceId)
    })
  }

  /** Put the clone on `branch` at `head`, which must hold everything a branch already called that does. */
  private async takeBranchName(workspaceId: string, directory: string, branch: string, head: string): Promise<void> {
    const existing = await this.git.revParse(directory, `refs/heads/${branch}`)
    if (existing !== undefined && (await this.git.mergeBase(directory, existing, head)) !== existing) {
      throw new ConflictError(connectOtherBranchMessage(branch))
    }
    await this.assertNewLocalName(workspaceId, directory, branch)
    await this.noteNewBranch(directory, branch, head)
    await this.git.checkout(directory, branch, head)
  }

  /** Refuses a name git could not keep beside the branches this device knows. A branch already here stays openable. */
  private async assertNewLocalName(workspaceId: string, directory: string, branch: string): Promise<void> {
    const branches = await this.git.branches(directory, ORIGIN)
    if (branches.some(({ name, local }) => local && name === branch)) return
    let clash = newNameClash(branch, branches)
    // A remote-only twin may be this very branch, listed under another one's folder spelling: the remote knows.
    const listed = branches.find(({ name, local }) => !local && name === clash && caseTwin(branch, [name]) !== undefined)
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (listed !== undefined && binding !== undefined) {
      const names = await this.remoteNames(binding, directory)
      if (names.includes(branch) && caseTwin(branch, names) === undefined) {
        clash = newNameClash(branch, branches.filter((other) => other !== listed))
      }
    }
    if (clash !== undefined) throw new ConflictError(branchClashMessage(branch, clash))
  }

  /** Before checking `branch` out at `tip`: note it if that makes it, so that a rollback can take it away again. */
  private async noteNewBranch(directory: string, branch: string, tip: string): Promise<void> {
    const marker = path.join(directory, ".git", NEW_BRANCH_MARKER)
    if ((await this.git.revParse(directory, `refs/heads/${branch}`)) === undefined) await writeFile(marker, `${branch}\n${tip}`)
    else await rm(marker, { force: true })
  }

  /** The workspace is on the branch a checkout made: it stays. */
  private async keepNewBranch(directory: string): Promise<void> {
    await rm(path.join(directory, ".git", NEW_BRANCH_MARKER), { force: true })
  }

  /**
   * Delete the branch an unfinished checkout made, so that trying again does not
   * find the name taken. Never `open`, the workspace's own, and only while it
   * is still at the commit it was made at, so it holds nothing of its own.
   */
  private async dropNewBranch(directory: string, open: string): Promise<void> {
    const note = await readFile(path.join(directory, ".git", NEW_BRANCH_MARKER), "utf8").catch(() => "")
    const [branch, tip] = note.split("\n")
    if (branch !== undefined && tip !== undefined && branch !== open) {
      try {
        if ((await this.git.revParse(directory, `refs/heads/${branch}`)) === tip) await this.git.deleteBranch(directory, branch, tip)
      } catch (error) {
        log.warn(`could not delete the unfinished branch ${branch}`, error)
      }
    }
    await this.keepNewBranch(directory)
  }

  /**
   * Reach the connected remote as another account, or with `null` as the
   * user's own credentials again. Nothing is fetched or pushed: the next sync
   * is the first call made as the new account, and its outcome says whether
   * the account can read and write there. A refused push was the old
   * account's, so the read-only flag goes with it.
   */
  public async setAccount(workspaceId: string, account: GitAccountRef | null): Promise<WorkspaceGitStatus> {
    return this.exclusive(workspaceId, async () => {
      const binding = this.trackedBinding(workspaceId)
      if (binding.remoteUrl === null) throw new ConflictError(NOT_CONNECTED_ACCOUNT_MESSAGE)
      assertAccountFitsRemote(binding.remoteUrl, account)
      this.repositories.workspaceGit.setAccount(workspaceId, account)
      return this.announce(workspaceId)
    })
  }

  /**
   * The branches the repository at `url` has, and the one its HEAD names.
   * Asked of the remote, so a branch can be chosen before the first clone.
   * An `account` reaches it as that account, as a clone would.
   */
  public async listRemoteBranches(url: string, account: GitAccountRef | null = null): Promise<GitBranchList> {
    const remoteUrl = assertWorkspaceRemoteUrl(url)
    assertAccountFitsRemote(remoteUrl, account)
    await mkdir(this.options.cloneRoot, { recursive: true })
    const credential = await this.credentialFor(account, async () => [await this.git.resolvedUrl(remoteUrl, this.options.cloneRoot)])
    return this.git.listRemoteHeads(remoteUrl, { credential })
  }

  /**
   * The branches this workspace can switch to: its own and the remote's as
   * last fetched, sorted by name. With `refresh` the remote is asked first; one
   * that cannot be reached is not an error here, and the list is then what the
   * last fetch saw. Nothing is committed or switched.
   *
   * Without `refresh` this fills a menu as it opens, so it does not wait behind
   * a cycle that is on the network: reading refs is safe beside anything git is
   * doing. Only a clone that is gone takes the lock, to be recreated.
   *
   * A refresh never holds up what the user does next: see {@link exclusive}.
   * A second one asked for meanwhile gets the first one's answer.
   */
  public async listBranches(workspaceId: string, refresh = false): Promise<WorkspaceBranch[]> {
    const directory = this.cloneDir(workspaceId)
    this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
    if (!refresh) {
      if (await isRepository(directory)) return this.openableBranches(workspaceId, directory)
      return this.queued(workspaceId, () => this.lockedBranches(workspaceId, directory))
    }
    const pending = this.refreshes.get(workspaceId)
    if (pending !== undefined) return pending.list
    const abort = new AbortController()
    const list = this.queued(workspaceId, () => this.lockedBranches(workspaceId, directory, abort.signal)).finally(() => {
      if (this.refreshes.get(workspaceId)?.abort === abort) this.refreshes.delete(workspaceId)
    })
    this.refreshes.set(workspaceId, { abort, list })
    return list
  }

  /** The list, under the workspace's lock. A `signal` asks the remote first, unless it is aborted. */
  private async lockedBranches(workspaceId: string, directory: string, signal?: AbortSignal): Promise<WorkspaceBranch[]> {
    const binding = this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
    await this.prepareClone(workspaceId, directory, binding.branch, {})
    if (signal !== undefined && !signal.aborted && binding.remoteUrl !== null) {
      await this.pointOriginAt(directory, binding.remoteUrl)
      await this.fetchOrigin(workspaceId, directory, signal).catch((error: unknown) => {
        if (signal.aborted) return
        if (!(error instanceof GitError)) throw error
        log.warn(`could not refresh the branches of workspace ${workspaceId}`, error)
      })
    }
    return this.openableBranches(workspaceId, directory, signal)
  }

  /**
   * The list, without a remote entry spelled like a local branch in another
   * case: it could not be opened beside it, and where case does not count it is
   * usually that same branch, listed under the folder git stored it in.
   */
  private async openableBranches(workspaceId: string, directory: string, compute?: AbortSignal): Promise<WorkspaceBranch[]> {
    const branches = await this.git.branches(directory, ORIGIN)
    const local = branches.filter((branch) => branch.local).map(({ name }) => name)
    const openable = branches.filter((branch) => branch.local || caseTwin(branch.name, local) === undefined)
    const binding = this.repositories.workspaceGit.get(workspaceId)
    // Merged into what is not known yet: saying so would offer a branch for deletion.
    if (binding?.baseBranchKnown !== true) return openable
    return this.branchReader.markMerged(directory, binding.baseBranch, openable, compute)
  }

  /**
   * Settle which branch is the main one of a workspace tracked before it could
   * have branches, as opening it from git would: the one its remote calls the
   * default, when that holds this workspace, and otherwise the one that is
   * open. Without a remote only the open one can be. Asked of the remote, so it
   * throws when that cannot be reached, and the main branch stays unknown.
   */
  private async settleBaseBranch(workspaceId: string, directory: string): Promise<void> {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined || binding.baseBranchKnown) return
    let byDefault: string | undefined
    if (binding.remoteUrl !== null) {
      await this.prepareClone(workspaceId, directory, binding.branch, {})
      await this.pointOriginAt(directory, binding.remoteUrl)
      const credential = await this.boundCredential(workspaceId, directory, false)
      byDefault = (await this.git.listRemoteHeads(binding.remoteUrl, { credential })).defaultBranch ?? undefined
      // The default branch's tree is read below, so it has to be here.
      if (byDefault !== undefined && byDefault !== binding.branch) await this.fetchOrigin(workspaceId, directory)
    }
    this.repositories.workspaceGit.setBaseBranch(workspaceId, await this.mainBranchOf(directory, workspaceId, binding.branch, byDefault))
    await this.announce(workspaceId)
  }

  /** Why nothing can be reviewed, merged or deleted against the main branch yet, or null once it is known. */
  private async mainUnknown(workspaceId: string, directory: string): Promise<GitBranchRefusal | null> {
    try {
      await this.settleBaseBranch(workspaceId, directory)
    } catch (error) {
      if (!(error instanceof GitError)) throw error
      log.warn(`could not ask the remote of workspace ${workspaceId} for its main branch`, error)
    }
    return this.repositories.workspaceGit.get(workspaceId)?.baseBranchKnown === false ? refuse("offline", mainUnknownMessage()) : null
  }

  /** Fetch, and give every branch's tips as they are now. */
  private async fetchBranches(binding: WorkspaceGitBinding, directory: string): Promise<ReadonlyMap<string, string>> {
    if (binding.remoteUrl !== null) {
      await this.pointOriginAt(directory, binding.remoteUrl)
      await this.fetchOrigin(binding.workspaceId, directory)
    }
    const { tips } = await this.git.refTips(directory, ORIGIN)
    // Asked of the remote only when the refs just read show a name that differs only in case.
    const prefix = `refs/remotes/${ORIGIN}/`
    const names = [...tips.keys()].filter((ref) => ref.startsWith(prefix)).map((ref) => ref.slice(prefix.length))
    if (binding.remoteUrl !== null && caseTwin(binding.baseBranch, names) !== undefined) {
      await this.assertNoRemoteTwin(directory, binding.baseBranch, binding.remoteUrl, binding.account)
    }
    return tips
  }

  /** Why the open branch cannot be reviewed, updated or merged now, or null. */
  private branchRefusal(workspaceId: string): GitBranchRefusal | null {
    const binding = this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
    if (binding.branch === binding.baseBranch) return refuse("on_base", `${binding.baseBranch} is open. Open another branch first.`)
    if (binding.state === "merging") return refuse("merging", "A merge is waiting. Resolve or cancel it first.")
    const busy = this.options.busyWith?.(workspaceId) ?? null
    if (busy !== null) return refuse("busy", busy)
    // Left apart from its own remote copy: only Sync now joins the two, and merging over that would hide it.
    if (binding.state === "diverged") return refuse("branch_diverged", `${binding.branch} and its remote copy differ. Sync it first.`)
    return null
  }

  /**
   * The open branch against the main branch. Read-only for git: nothing is
   * committed, and uncommitted edits count as the branch's. With `refresh` the
   * remote is asked first; one that cannot be reached leaves what was last
   * fetched. Without `settle` nothing is written at all: an agent that only
   * asks where it stands keeps the layout it still owes, and its `rev`.
   */
  public async branchReview(workspaceId: string, refresh = false, settle = true): Promise<BranchReviewResult> {
    if (refresh) await this.listBranches(workspaceId, true)
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async (): Promise<BranchReviewResult> => {
      this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
      const unknown = await this.mainUnknown(workspaceId, directory)
      if (unknown !== null) return unknown
      const binding = this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
      if (binding.branch === binding.baseBranch) return refuse("on_base", `${binding.baseBranch} is open. Open another branch first.`)
      // A layout an agent's write still owes is part of what gets merged, so it is made before the content is read.
      if (settle) this.options.settleEdits?.(workspaceId)
      const { tree, head } = await this.treeAgainstHead(workspaceId, directory, binding.branch)
      const review = await this.branchReader.review(directory, binding, tree, head)
      return review === undefined ? refuse("no_branch", noSuchBranchMessage(binding.baseBranch)) : { ok: true, review }
    })
  }

  /**
   * Run a call that works on the open branch, under the lock: a busy
   * workspace, an unreachable remote and a missing author are refusals, and
   * whatever it ends in, the automatic commit and push it held back are due again.
   */
  private async onBranch<T>(workspaceId: string, work: (directory: string) => Promise<T>): Promise<T | GitBranchRefusal> {
    const directory = this.cloneDir(workspaceId)
    this.cancelAutoCommit(workspaceId)
    return this.exclusive(workspaceId, async (): Promise<T | GitBranchRefusal> => {
      try {
        return await work(directory)
      } catch (error) {
        return failureRefusal(error)
      } finally {
        this.syncSoon(workspaceId)
        await this.announce(workspaceId)
      }
    })
  }

  /**
   * Merge the main branch into the open one. A clean merge is committed and
   * imported; conflicts leave the workspace `merging` on the branch, to be
   * resolved or cancelled like any other merge. Cancelling leaves the branch
   * with its own commits and nothing of the main branch's.
   */
  public async updateFromBase(workspaceId: string, request: WorkspaceGitCommitRequest = {}, agent?: AgentGitCall): Promise<BranchStatusResult> {
    return this.attemptOnBranch(workspaceId, (directory) => this.updateOnce(workspaceId, directory, request, agent), agent)
  }

  /** {@link onBranch}, attempted again while an edit lands under it: `once` then answers undefined. */
  private async attemptOnBranch<T>(
    workspaceId: string,
    once: (directory: string) => Promise<T | undefined>,
    agent?: AgentGitCall,
  ): Promise<T | GitBranchRefusal> {
    return this.onBranch(workspaceId, async (directory): Promise<T | GitBranchRefusal> => {
      assertOpen(this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE), agent)
      const unknown = await this.mainUnknown(workspaceId, directory)
      if (unknown !== null) return unknown
      for (let attempt = 0; attempt < MAX_SWITCH_ATTEMPTS; attempt++) {
        const done = this.branchRefusal(workspaceId) ?? (await once(directory))
        if (done !== undefined) return done
      }
      return refuse("edited", BRANCH_EDITED_MESSAGE)
    })
  }

  /** How an update and a merge begin: the open branch's edits committed, then the remote asked what each branch holds. */
  private async openedBranch(
    workspaceId: string,
    directory: string,
    identity: GitIdentity | undefined,
  ): Promise<{ readonly binding: WorkspaceGitBinding; readonly tips: ReadonlyMap<string, string>; readonly head: string }> {
    this.options.settleEdits?.(workspaceId)
    await this.commitCycle(workspaceId, directory, { identity }, true)
    const binding = this.trackedBinding(workspaceId)
    const tips = await this.fetchBranches(binding, directory)
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined) throw new ConflictError(NO_COMMIT_BRANCH_MESSAGE)
    return { binding, tips, head }
  }

  /** Run a step that changes the open records, with the window's saves held when an agent's call asks for that. */
  private held<T>(agent: AgentGitCall | undefined, work: () => Promise<T>): Promise<T> {
    return agent?.hold === undefined ? work() : agent.hold(work)
  }

  /** `head`, or the commit that holds what the window saved since, when an agent's call has it held for this step. */
  private async headWhenHeld(workspaceId: string, directory: string, head: string, agent: AgentGitCall | undefined): Promise<string> {
    agent?.signal?.throwIfAborted()
    if (agent?.hold === undefined) return head
    this.options.settleEdits?.(workspaceId)
    await this.commitCycle(workspaceId, directory, {}, true)
    return (await this.git.revParse(directory, "HEAD")) ?? head
  }

  /** One attempt at {@link updateFromBase}; undefined when an edit landed under it. */
  private async updateOnce(
    workspaceId: string,
    directory: string,
    { identity }: WorkspaceGitCommitRequest,
    agent: AgentGitCall | undefined,
  ): Promise<BranchStatusResult | undefined> {
    const { binding, tips, head } = await this.openedBranch(workspaceId, directory, identity)
    const [main, other] = await this.branchReader.baseTips(directory, tips, binding.baseBranch)
    if (other !== undefined) return refuse("base_diverged", baseDivergedMessage(binding.baseBranch))
    if (main !== undefined && !(await this.branchReader.contains(directory, head, main))) {
      await this.assertSameWorkspaceAt(workspaceId, directory, main)
      const merged = await this.held(agent, async () =>
        this.mergeBaseAt(workspaceId, directory, binding, await this.headWhenHeld(workspaceId, directory, head, agent), main),
      )
      if (!merged) return undefined
    }
    return { ok: true, status: await this.announce(workspaceId) }
  }

  /** Merge `theirs`, the main branch, into HEAD; false when an edit landed first and nothing changed. */
  private async mergeBaseAt(
    workspaceId: string,
    directory: string,
    { branch, baseBranch }: WorkspaceGitBinding,
    head: string,
    theirs: string,
  ): Promise<boolean> {
    this.assertNotBusy(workspaceId)
    const base = await this.git.mergeBase(directory, head, theirs)
    if (base === head) return this.fastForward(workspaceId, directory, theirs, head, true)
    const merge = { workspaceId, baseCommit: base ?? null, ourCommit: head, theirCommit: theirs, fromBase: true, picks: [] }
    const outcome = await this.computeMerge(merge, directory)
    if (outcome.result.conflicts.length > 0) {
      this.repositories.workspaceGit.startMerge(workspaceId, merge.baseCommit, head, theirs, [], true)
      this.repositories.workspaceGit.setState(workspaceId, "merging", null)
      return true
    }
    return this.commitMerge(workspaceId, directory, merge, outcome, `Merge ${baseBranch} into ${branch}`, true)
  }

  /**
   * Put the open branch's work on the main branch and open that, provided it
   * is still the content `request.fingerprint` was reviewed as. The merge
   * commit is made without touching the checkout and pushed before anything
   * here moves, so a push the host refuses changes nothing. A merge that
   * reached the main branch and was not finished here is finished by asking again.
   */
  public async mergeIntoBase(workspaceId: string, request: MergeIntoBaseRequest, agent?: AgentGitCall): Promise<MergeIntoBaseResult> {
    return this.attemptOnBranch(workspaceId, (directory) => this.mergeIntoBaseOnce(workspaceId, directory, request, agent), agent)
  }

  /** One attempt at {@link mergeIntoBase}; undefined when an edit landed before the push. */
  private async mergeIntoBaseOnce(
    workspaceId: string,
    directory: string,
    { deleteBranch, fingerprint, identity }: MergeIntoBaseRequest,
    agent: AgentGitCall | undefined,
  ): Promise<MergeIntoBaseResult | undefined> {
    const { binding, tips, head: fetchedAt } = await this.openedBranch(workspaceId, directory, identity)
    const { branch, baseBranch, remoteUrl } = binding
    // Asked for before the window is held: a host's CLI may take its time.
    const credential = remoteUrl === null ? undefined : await this.boundCredential(workspaceId, directory, true)
    const done = await this.held(agent, async () => {
      const head = await this.headWhenHeld(workspaceId, directory, fetchedAt, agent)
      const [main, other] = await this.branchReader.baseTips(directory, tips, baseBranch)
      const published = this.branchReader.publishedMain(tips, baseBranch)
      if (main === undefined || published === undefined) return refuse("no_branch", noSuchBranchMessage(baseBranch))
      // An earlier merge that got as far as the main branch: what is left is to finish it here.
      if (other === undefined && (await this.branchReader.isMergeOf(directory, published, head))) {
        return this.openMerged(workspaceId, directory, binding, head, main, false)
      }
      if (other !== undefined) return refuse("base_diverged", baseDivergedMessage(baseBranch))
      const refused = await this.mergeRefusal(directory, binding, tips, { head, main, published, fingerprint })
      if (refused !== null) return refused
      const tree = await this.mergeableTree(workspaceId, directory, head)
      const parents = [...new Set([main, head])]
      const merged = await this.git.commitTree(directory, tree, parents, `Merge branch '${branch}' into ${baseBranch}`)
      const unpushed = await this.pushMerge(workspaceId, directory, binding, merged, credential, agent)
      if (unpushed !== null) return unpushed
      this.branchReader.noteMerged(head, merged)
      return this.openMerged(workspaceId, directory, binding, head, merged, true)
    })
    if (done === undefined || "code" in done) return done
    // Past the hold: deleting the branch asks the remote, and changes no open record.
    let after = { deleted: false, notice: done.notice }
    if (done.opened && done.left !== done.head) {
      after.notice = `An edit made while merging stays on ${branch}, which was not merged or deleted.`
    } else if (done.opened && deleteBranch) {
      after = await this.deleteMerged(workspaceId, directory, branch)
    }
    return { ok: true, status: await this.announce(workspaceId), opened: done.opened, ...after }
  }

  /** Why `head` may not be merged into `main` now, or null. */
  private async mergeRefusal(
    directory: string,
    { branch, baseBranch }: WorkspaceGitBinding,
    tips: ReadonlyMap<string, string>,
    { head, main, published, fingerprint }: { readonly head: string; readonly main: string; readonly published: string; readonly fingerprint: string },
  ): Promise<GitBranchRefusal | null> {
    const theirs = tips.get(`refs/remotes/${ORIGIN}/${branch}`)
    if (theirs !== undefined && !(await this.branchReader.contains(directory, head, theirs))) {
      return refuse("branch_diverged", `The remote has changes on ${branch} that are not here. Sync it first.`)
    }
    if ((await this.branchReader.standingOf(directory, published, head)) !== "open") {
      return refuse("nothing_to_merge", `${baseBranch} already has everything on ${branch}.`)
    }
    if (!(await this.branchReader.contains(directory, head, main))) {
      return refuse("behind_base", `${baseBranch} has changes ${branch} lacks. Update from ${baseBranch} first.`)
    }
    if ((await this.branchReader.fingerprintAt(directory, published, head)) !== fingerprint) {
      return refuse("changed", `${branch} or ${baseBranch} changed since the review. Review it again, then merge.`)
    }
    return null
  }

  /**
   * Push the merge commit to the main branch, when there is a remote. Null
   * once nothing stands in the way of opening it; undefined when an edit landed
   * first, the last moment one can still keep unreviewed content off it.
   */
  private async pushMerge(
    workspaceId: string,
    directory: string,
    { baseBranch, remoteUrl }: WorkspaceGitBinding,
    merged: string,
    credential: GitCredential | undefined,
    agent: AgentGitCall | undefined,
  ): Promise<GitBranchRefusal | null | undefined> {
    this.assertNotBusy(workspaceId)
    this.options.settleEdits?.(workspaceId)
    if (this.uncommittedWrites(workspaceId)) return undefined
    agent?.signal?.throwIfAborted()
    if (remoteUrl === null) return null
    // The window is held for this push, so it gets seconds, not the minutes a network call may take.
    const bound = agent?.hold === undefined ? undefined : AbortSignal.timeout(AGENT_PUSH_WAIT_MS)
    try {
      await this.git.pushRef(directory, ORIGIN, baseBranch, merged, { credential, signal: bound })
    } catch (error) {
      if (bound?.aborted === true) return refuse("offline", pushUnknownMessage(baseBranch))
      return pushRefusal(error, baseBranch, " Open a pull request instead.")
    }
    // The host took a push to the main branch: a refusal remembered from when it was last open is over.
    this.repositories.workspaceGit.forgetBranch(workspaceId, baseBranch)
    return null
  }

  /**
   * The tree a merge of `head` gives the main branch: its own, with the app's
   * two files as the app writes them. Someone else's edit of one is neither
   * committed alone nor reviewed, so it must not travel there.
   */
  private async mergeableTree(workspaceId: string, directory: string, head: string): Promise<string> {
    const files = await this.treeWork.serialize(this.records(workspaceId))
    const held = new Map((await this.git.lsTree(directory, head, [FORMAT_FILE, ATTRIBUTES_FILE])).map(({ path: file, oid }) => [file, oid]))
    const own = [...files].filter(([file]) => isAppWritten(file))
    if (own.every(([file, text]) => held.get(file) === blobId(text, head.length === 64 ? "sha256" : "sha1"))) {
      const tree = await this.git.revParse(directory, `${head}^{tree}`)
      if (tree === undefined) throw new ConflictError(NO_COMMIT_BRANCH_MESSAGE)
      return tree
    }
    await writeWorkspaceTree(directory, files)
    await this.git.add(directory, own.map(([file]) => file))
    await this.assertStaged(directory, own)
    const tree = await this.git.writeTree(directory)
    await this.git.resetHard(directory)
    return tree
  }

  /**
   * Open the main branch at `merged`, which holds `head`. An edit that landed
   * since is committed to the branch by the switch, so the branch then holds
   * more than was merged: it keeps its runs and is not deleted.
   */
  private async openMerged(
    workspaceId: string,
    directory: string,
    { branch, baseBranch, remoteUrl }: WorkspaceGitBinding,
    head: string,
    merged: string,
    ownTree: boolean,
  ): Promise<{ readonly head: string; readonly left: string | undefined; readonly opened: boolean; readonly notice: string | null }> {
    // Read once the branch can take no more commits: the switch commits to it before it moves.
    let left: string | undefined
    try {
      await this.openAt(workspaceId, directory, baseBranch, merged, {
        committed: true,
        ownTree,
        alongside: async () => {
          left = await this.git.revParse(directory, `refs/heads/${branch}`)
          return left === head ? () => this.repositories.workspaceGit.relabelRuns(workspaceId, branch, baseBranch) : undefined
        },
      })
    } catch (error) {
      // Without a remote nothing has left this computer: say what stopped it. Asking again finishes the merge.
      if (remoteUrl === null) throw error
      log.warn(`merged ${branch} of workspace ${workspaceId}, but could not open ${baseBranch}`, error)
      const why = error instanceof AppError ? ` ${error.message}` : ""
      return { head, left, opened: false, notice: `Merged and pushed, but ${baseBranch} could not be opened.${why}` }
    }
    return { head, left, opened: true, notice: null }
  }

  /** Delete the branch a merge has just landed. Not deleting it never fails the merge: the notice says why. */
  private async deleteMerged(workspaceId: string, directory: string, branch: string): Promise<{ readonly deleted: boolean; notice: string | null }> {
    try {
      const refused = await this.removeBranch(workspaceId, directory, branch)
      if (refused === null) return { deleted: true, notice: null }
      return { deleted: false, notice: `Merged, but ${branch} was not deleted. ${refused.message}` }
    } catch (error) {
      if (!(error instanceof GitError)) throw error
      log.warn(`merged ${branch} of workspace ${workspaceId}, but could not delete it`, error)
      return { deleted: false, notice: `Merged, but ${branch} was not deleted.` }
    }
  }

  /**
   * Delete a branch here and on the remote. One holding work the remote's main
   * branch does not is refused as `unmerged` with a `confirm` value: sent back,
   * it deletes the branch and its runs, unless the branch has moved since. A
   * merged one's runs become the main branch's.
   */
  public async deleteBranch(workspaceId: string, name: string, { confirm }: { readonly confirm?: string | undefined } = {}): Promise<BranchStatusResult> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async (): Promise<BranchStatusResult> => {
      assertRefName(name)
      if (this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE).state === "merging") return refuse("merging", "A merge is waiting. Resolve or cancel it first.")
      // Before the main branch is known, the branch asked about may be it.
      const unknown = await this.mainUnknown(workspaceId, directory)
      if (unknown !== null) return unknown
      const binding = this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
      if (name === binding.baseBranch) return refuse("is_base", `${name} is the main branch and cannot be deleted.`)
      if (name === binding.branch) return refuse("is_open", `${name} is open. Open another branch first.`)
      try {
        await this.prepareClone(workspaceId, directory, binding.branch, {})
        await this.fetchBranches(binding, directory)
        const refused = await this.removeBranch(workspaceId, directory, name, confirm)
        return refused ?? { ok: true, status: await this.announce(workspaceId) }
      } catch (error) {
        return failureRefusal(error)
      }
    })
  }

  /**
   * {@link deleteBranch} past its checks. The remote's copy goes first, so a
   * refusal there leaves everything; the local ref goes last, so a crash leaves
   * a branch that can be deleted again rather than runs nothing shows.
   */
  private async removeBranch(workspaceId: string, directory: string, name: string, confirm?: string): Promise<GitBranchRefusal | null> {
    const { baseBranch, remoteUrl } = this.trackedBinding(workspaceId)
    const { tips } = await this.git.refTips(directory, ORIGIN)
    const local = tips.get(`refs/heads/${name}`)
    const remote = tips.get(`refs/remotes/${ORIGIN}/${name}`)
    if (local === undefined && remote === undefined) return refuse("no_branch", noSuchBranchMessage(name))
    const held = await this.isHeld(directory, tips, baseBranch, name)
    // What the warning was about: a commit on either copy since then is asked about again.
    const judged = judgementOf(name, local, remote)
    if (!held && confirm !== judged) {
      return { ...refuse("unmerged", `${name} holds work that is not on ${baseBranch}.`), confirm: judged }
    }
    const refused = await this.deleteRemoteCopy(workspaceId, directory, remoteUrl, name, remote)
    if (refused !== null) return refused
    const { workspaceGit } = this.repositories
    if (held) workspaceGit.relabelRuns(workspaceId, name, baseBranch)
    else workspaceGit.deleteRuns(workspaceId, name)
    workspaceGit.forgetBranch(workspaceId, name)
    if (local !== undefined) await this.git.deleteBranch(directory, name, local)
    await this.dropUnheld(workspaceId, directory)
    return null
  }

  /** Whether the main branch holds everything on every copy of `name`. */
  private async isHeld(directory: string, tips: ReadonlyMap<string, string>, baseBranch: string, name: string): Promise<boolean> {
    const main = this.branchReader.publishedMain(tips, baseBranch)
    let held = true
    for (const tip of this.branchReader.tipsOf(tips, name)) held &&= (await this.branchReader.standingOf(directory, main, tip)) !== "open"
    return held
  }

  /** Delete the remote's copy of `name`, if it has one and is still at `tip`; a refusal when it stays. */
  private async deleteRemoteCopy(
    workspaceId: string,
    directory: string,
    remoteUrl: string | null,
    name: string,
    tip: string | undefined,
  ): Promise<GitBranchRefusal | null> {
    if (tip === undefined || remoteUrl === null) return null
    const credential = await this.boundCredential(workspaceId, directory, true)
    try {
      await this.git.pushRef(directory, ORIGIN, name, null, { credential, expected: tip })
    } catch (error) {
      // Someone else deleting it first is the outcome that was asked for.
      const heads = await this.boundCredential(workspaceId, directory, false)
        .then((reading) => this.git.listRemoteHeads(remoteUrl, { credential: reading }))
        .catch(() => undefined)
      if (heads === undefined || heads.branches.includes(name)) return pushRefusal(error, name)
    }
    return null
  }

  /** Push the open branch and give the address of the host's "new pull request" page for it. */
  public async pullRequestPage(
    workspaceId: string,
    request: WorkspaceGitCommitRequest = {},
    agent?: AgentGitCall,
  ): Promise<PullRequestPageResult> {
    return this.onBranch(workspaceId, async (directory): Promise<PullRequestPageResult> => {
      assertOpen(this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE), agent)
      agent?.signal?.throwIfAborted()
      const refused = (await this.mainUnknown(workspaceId, directory)) ?? this.branchRefusal(workspaceId)
      if (refused !== null) return refused
      const { branch, baseBranch, remoteUrl, account } = this.trackedBinding(workspaceId)
      if (remoteUrl === null) return refuse("no_remote", "Connect this workspace to a remote to open a pull request.")
      const repository = await this.pullRequestHost(remoteUrl, account)
      if (repository === undefined) {
        return unknownPullRequestHost(this.options.providerOf !== undefined)
      }
      this.options.settleEdits?.(workspaceId)
      await this.syncCycle(workspaceId, directory, { identity: request.identity }, true)
      const after = this.trackedBinding(workspaceId)
      if (after.state === "merging") return refuse("merging", "The remote's copy of this branch clashes with this one. Resolve that merge first.")
      if (after.state === "error" || !(await this.remoteHoldsHead(directory, branch))) return pushFailure(after.lastError, branch)
      return { ok: true, url: pullRequestUrl(repository.provider, repository.host, repository.path, baseBranch, branch) }
    })
  }

  /** Where `remoteUrl`'s pages are and which host software serves them; undefined when either is unknown. */
  private async pullRequestHost(
    remoteUrl: string,
    account: GitAccountRef | null,
  ): Promise<{ readonly host: string; readonly path: string; readonly provider: GitProvider } | undefined> {
    const repository = remoteWebRepository(remoteUrl)
    if (repository === undefined) return undefined
    const provider =
      account?.host === repository.host
        ? account.provider
        : (WELL_KNOWN_HOSTS[repository.host] ?? (await this.options.providerOf?.(repository.host)))
    return provider === undefined ? undefined : { ...repository, provider }
  }

  /** Stop a branch list refresh: it resolves with the list as last seen. Only the refresh's fetch is ever stopped. */
  private cancelRefresh(workspaceId: string): void {
    this.refreshes.get(workspaceId)?.abort.abort()
    this.refreshes.delete(workspaceId)
  }

  /**
   * Open another branch of the workspace in place of this one. Nothing is
   * lost: local edits are committed to the branch being left, its unpushed
   * commits stay on it, and a record the other branch lacks is set aside with
   * its runs and secrets until a branch that has it is opened again.
   *
   * A branch this device already knows opens without the network; the next
   * sync brings it up to date. Refused while a merge waits, while
   * {@link GitSyncServiceOptions.busyWith} says so, and for a branch that
   * does not hold this same workspace. A switch that fails leaves the
   * workspace on the branch it was on.
   */
  public async switchBranch(workspaceId: string, branch: string, agent?: AgentGitCall): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.branchableBinding(workspaceId)
      assertOpen(binding, agent)
      assertRefName(branch)
      if (branch === binding.branch) return this.announce(workspaceId)
      await this.prepareClone(workspaceId, directory, binding.branch, {})
      const name = await this.remoteSpelling(binding, directory, branch)
      const tip = await this.branchTip(binding, directory, name)
      agent?.signal?.throwIfAborted()
      await this.openAt(workspaceId, directory, name, tip)
      return this.announce(workspaceId)
    })
  }

  /**
   * Start `branch` and open it. From the branch that is open, which is the
   * default, only the name changes: every record stays as it is, and edits not
   * committed yet become the new branch's. From another one, this is a
   * {@link switchBranch} to where that one is now. The remote gets the branch
   * with the next push.
   *
   * For an `agent`, refused once another branch than the one it saw is open, and
   * the open branch's edits are committed to it first so that both hold them.
   */
  public async createBranch(workspaceId: string, branch: string, from?: string, agent?: AgentGitCall): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.branchableBinding(workspaceId)
      assertOpen(binding, agent)
      assertNewBranchName(branch)
      this.assertNotBusy(workspaceId)
      await this.prepareClone(workspaceId, directory, binding.branch, {})
      await this.assertNameFree(binding, directory, branch)
      agent?.signal?.throwIfAborted()
      if (from !== undefined && from !== binding.branch) {
        assertRefName(from)
        await this.openAt(workspaceId, directory, branch, await this.branchTip(binding, directory, from))
        return this.announce(workspaceId)
      }
      if (agent === undefined) await this.nameOpenBranch(workspaceId, directory, branch)
      else await this.commitAndName(workspaceId, directory, branch)
      return this.announce(workspaceId)
    })
  }

  /**
   * Refuses a name this device or the remote already has, or one that cannot
   * sit beside theirs.
   */
  private async assertNameFree(binding: WorkspaceGitBinding, directory: string, branch: string): Promise<void> {
    const known = await this.git.branches(directory, ORIGIN)
    if (known.some(({ name }) => name === branch)) throw new ConflictError(branchExistsMessage(branch))
    const clash = newNameClash(branch, known)
    if (clash !== undefined) throw new ConflictError(branchClashMessage(branch, clash))
    // A name someone else has pushed since the last fetch: taking it would merge their branch into this one at the next sync.
    const remote = await this.remoteNames(binding, directory)
    if (remote.includes(branch)) throw new ConflictError(branchOnRemoteMessage(branch))
    const remoteClash = clashingRemoteName(branch, remote)
    if (remoteClash !== undefined) throw new ConflictError(branchClashMessage(branch, remoteClash))
  }

  /** {@link nameOpenBranch} once the open branch holds every edit, again when one lands before the name moves. */
  private async commitAndName(workspaceId: string, directory: string, branch: string): Promise<void> {
    for (let attempt = 0; attempt < MAX_SWITCH_ATTEMPTS; attempt++) {
      this.assertNotBusy(workspaceId)
      this.options.settleEdits?.(workspaceId)
      await this.commitCycle(workspaceId, directory, {}, true)
      if (await this.nameOpenBranch(workspaceId, directory, branch, true)) return
    }
    throw new ConflictError(SWITCH_RETRY_MESSAGE)
  }

  /**
   * Start `branch` at HEAD and open it: only the name changes. With
   * `committed`, false, and nothing changed, when an edit is not in HEAD.
   */
  private async nameOpenBranch(workspaceId: string, directory: string, branch: string, committed = false): Promise<boolean> {
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined) throw new ConflictError(NO_COMMIT_BRANCH_MESSAGE)
    await this.noteNewBranch(directory, branch, head)
    this.repositories.workspaceGit.setIntegratingFrom(workspaceId, head)
    let named: boolean
    try {
      await this.git.checkout(directory, branch, head)
      named = this.repositories.workspaces.transaction(() => {
        // Again, with nothing awaited before the name moves: a run or an agent's change may have begun since.
        this.assertNotBusy(workspaceId)
        if (committed && this.uncommittedWrites(workspaceId)) return false
        this.repositories.workspaceGit.openBranch(workspaceId, branch)
        this.repositories.workspaceGit.setIntegratingFrom(workspaceId, null)
        return true
      })
    } catch (error) {
      await this.rollBackTo(workspaceId, directory, head)
      throw error
    }
    if (!named) {
      await this.returnTo(workspaceId, directory, head)
      return false
    }
    await this.keepNewBranch(directory)
    this.syncSoon(workspaceId)
    return true
  }

  /**
   * The branches the remote has now; none without a remote, or when it does not
   * answer in {@link REMOTE_NAMES_WAIT_MS}, refuses, or cannot be reached.
   */
  private async remoteNames(binding: WorkspaceGitBinding, directory: string): Promise<readonly string[]> {
    const url = binding.remoteUrl
    if (url === null) return []
    const signal = AbortSignal.timeout(REMOTE_NAMES_WAIT_MS)
    let names: readonly string[] = []
    const asked = async (): Promise<void> => {
      await this.pointOriginAt(directory, url)
      const credential = await this.boundCredential(binding.workspaceId, directory, false)
      names = (await this.git.listRemoteHeads(url, { credential, signal })).branches
    }
    // The wait also bounds the account's token, which the signal cannot stop.
    await awaitWithin(
      asked().catch((error: unknown) => log.info(`could not ask the remote of workspace ${binding.workspaceId} for its branches`, error)),
      REMOTE_NAMES_WAIT_MS,
    )
    return names
  }

  /** The binding of a workspace that can change branch: tracked, and with no merge waiting on the branch it is on. */
  private branchableBinding(workspaceId: string): WorkspaceGitBinding {
    const binding = this.trackedBinding(workspaceId, TRACK_BRANCH_MESSAGE)
    if (binding.state === "merging") throw new ConflictError(MERGE_BRANCH_MESSAGE)
    return binding
  }

  /**
   * `branch` as the remote spells it, for one this device is about to make its
   * own. Where letter case does not count, git can list `feature/b` as
   * `Feature/b` because another branch's folder is spelled that way, and pushing
   * under that name would start a second branch. As asked when the remote does
   * not say.
   */
  private async remoteSpelling(binding: WorkspaceGitBinding, directory: string, branch: string): Promise<string> {
    if (!branch.includes("/") || (await this.git.refTips(directory, ORIGIN)).tips.has(`refs/heads/${branch}`)) return branch
    const names = await this.remoteNames(binding, directory)
    return names.includes(branch) ? branch : (caseTwin(branch, names) ?? branch)
  }

  /** The commit `branch` is at, asking the remote only when this device has never heard of it. */
  private async branchTip(binding: WorkspaceGitBinding, directory: string, branch: string): Promise<string> {
    let tip = await this.knownTip(directory, branch)
    if (tip === undefined && binding.remoteUrl !== null) {
      await this.pointOriginAt(directory, binding.remoteUrl)
      await this.fetchOrigin(binding.workspaceId, directory)
      tip = await this.knownTip(directory, branch)
    }
    if (tip === undefined) throw new ConflictError(noSuchBranchMessage(branch))
    return tip
  }

  /**
   * The tracking ref, as last fetched, that is spelled like `branch` in another
   * case, if any. Where case does not count, `origin/<branch>` can then be the
   * other branch's commit, or it is only this one listed under a folder another
   * branch spelled: the remote knows which.
   */
  private async trackingTwin(directory: string, branch: string): Promise<string | undefined> {
    const prefix = `refs/remotes/${ORIGIN}/`
    const { tips } = await this.git.refTips(directory, ORIGIN)
    return caseTwin(branch, [...tips.keys()].filter((ref) => ref.startsWith(prefix)).map((ref) => ref.slice(prefix.length)))
  }

  /**
   * Before anything reads `origin/<branch>` after a fetch: stop if the remote
   * really has a branch that differs from it only in case. It is asked only when
   * the tracking refs suggest so, and if it cannot answer, this fails.
   */
  private async assertNoRemoteTwin(directory: string, branch: string, url: string, account: GitAccountRef | null): Promise<void> {
    if ((await this.trackingTwin(directory, branch)) === undefined) return
    const credential = await this.originCredential(directory, account, false)
    const other = caseTwin(branch, (await this.git.listRemoteHeads(url, { credential })).branches)
    if (other !== undefined) throw new ConflictError(remoteClashMessage(branch, other))
  }

  /** The commit `branch` is at as far as this device knows: its own, or the remote's when that is only further along. */
  private async knownTip(directory: string, branch: string): Promise<string | undefined> {
    const [local, remote] = await Promise.all([
      this.git.revParse(directory, `refs/heads/${branch}`),
      this.git.revParse(directory, `refs/remotes/${ORIGIN}/${branch}`),
    ])
    if (local === undefined || remote === undefined) return local ?? remote
    // Then `origin/<branch>` may name the other branch: this one opens as it is here.
    if ((await this.trackingTwin(directory, branch)) !== undefined) return local
    return (await this.git.mergeBase(directory, local, remote)) === local ? remote : local
  }

  /**
   * Open `branch` at `tip`, once everything on the branch being left is
   * committed there. An edit that lands while the clone is moving is committed
   * to that branch too, and the switch starts over.
   */
  private async openAt(
    workspaceId: string,
    directory: string,
    branch: string,
    tip: string,
    // `committed`: the caller has just committed this workspace. `ownTree`: it also built `tip` from that commit's tree.
    {
      alongside,
      committed = false,
      ownTree = false,
    }: { readonly alongside?: () => Promise<(() => void) | undefined>; readonly committed?: boolean; readonly ownTree?: boolean } = {},
  ): Promise<void> {
    await this.assertNewLocalName(workspaceId, directory, branch)
    if (!ownTree) await this.assertSameWorkspaceAt(workspaceId, directory, tip)
    for (let attempt = 0; attempt < MAX_SWITCH_ATTEMPTS; attempt++) {
      this.assertNotBusy(workspaceId)
      this.options.settleEdits?.(workspaceId)
      if (!committed || this.uncommittedWrites(workspaceId)) await this.commitCycle(workspaceId, directory, {}, committed)
      if (await this.moveOnto(workspaceId, directory, branch, tip, alongside)) return this.settleOpened(workspaceId, directory, branch, tip)
    }
    throw new ConflictError(SWITCH_RETRY_MESSAGE)
  }

  /** After a branch was opened at `tip`: where the histories stand, and what auto mode does next. */
  private async settleOpened(workspaceId: string, directory: string, branch: string, tip: string): Promise<void> {
    // The branch is open: git failing to say where the remote's copy stands does not undo that.
    const remote = await this.git.revParse(directory, `refs/remotes/${ORIGIN}/${branch}`).catch((error: unknown) => {
      log.warn(`opened ${branch} of workspace ${workspaceId}, but could not read its remote copy`, error)
      return undefined
    })
    if (remote === tip) this.recordSynced(workspaceId, tip)
    this.syncSoon(workspaceId)
  }

  /** Refuses while {@link GitSyncServiceOptions.busyWith} has a reason to keep the records as they are. */
  private assertNotBusy(workspaceId: string): void {
    const busy = this.options.busyWith?.(workspaceId) ?? null
    if (busy !== null) throw new WorkspaceBusyError(busy)
  }

  /** Check `branch` out at `tip` and import its tree. False when an edit landed first; then, and after a failure, the clone is back where it was. */
  private async moveOnto(
    workspaceId: string,
    directory: string,
    branch: string,
    tip: string,
    alongside?: () => Promise<(() => void) | undefined>,
  ): Promise<boolean> {
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined) throw new ConflictError(NO_COMMIT_BRANCH_MESSAGE)
    await this.noteNewBranch(directory, branch, tip)
    this.repositories.workspaceGit.setIntegratingFrom(workspaceId, head)
    let imported: boolean
    try {
      await this.git.checkout(directory, branch, tip)
      const written = await alongside?.()
      imported = await this.importRemoteTree(workspaceId, directory, this.committedCount(workspaceId), branch, { alongside: written })
    } catch (error) {
      await this.rollBackTo(workspaceId, directory, head)
      throw error
    }
    if (imported) await this.keepNewBranch(directory)
    else await this.returnTo(workspaceId, directory, head)
    return imported
  }

  /** The branch just opened may be behind the remote, or hold commits it lacks: in auto mode the next cycle settles both. */
  private syncSoon(workspaceId: string): void {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (this.disposed || binding?.mode !== "auto") return
    if (binding.remoteUrl !== null || this.uncommittedWrites(workspaceId)) this.scheduleAutoCommit(workspaceId)
    else this.cancelAutoCommit(workspaceId)
  }
  /**
   * Remove the connection. Local history is never touched, nor is the
   * remote's. Disconnecting an unconnected workspace changes nothing. A merge
   * waiting on the remote's commit goes with the remote, in the same
   * transaction: the workspace is idle again, every local commit and edit
   * stays, and auto mode commits the edits the merge held back.
   */
  public async disconnectRemote(workspaceId: string): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.repositories.workspaceGit.get(workspaceId)
      if (binding === undefined) throw new ConflictError(NOTHING_TO_DISCONNECT_MESSAGE)
      if (binding.remoteUrl === null) return this.status(workspaceId)
      // The remote's branches go out of sight with `origin`: what they hold is kept from here on.
      const keep = await this.heldByRemote(directory, this.repositories.workspaceGit.listParked(workspaceId))
      try {
        await this.removeOrigin(directory)
      } catch (error) {
        // The goal is a clone with no `origin`; one that is gone is already there.
        if (!(error instanceof GitNotARepositoryError)) throw error
      }
      this.repositories.workspaceGit.clearRemote(workspaceId, keep)
      this.resumeAutoCommit(workspaceId)
      return this.announce(workspaceId)
    })
  }

  /**
   * Clone the repository at `url` and open the workspace it holds: validated
   * and parsed in a scratch clone first, then moved to `<cloneRoot>/<id>`,
   * imported, and tracked in auto mode, bound to `url` and the branch the
   * clone is on. A workspace whose id is already here is not opened again:
   * that resolves `duplicate`, which is how the caller links to it. A
   * repository one of the workspaces here is already connected to answers the
   * same way before anything is cloned. `opened` carries the importer's
   * warnings, for the caller to show before switching.
   *
   * A clone already at the id, or a workspace id that collides with one here
   * only in letter case, is refused before anything is moved: a clone no row
   * claims may hold commits that are not on the remote, and a case-variant id
   * would share one repository folder with the workspace already here. The
   * one clone at the id that is replaced is an earlier open's that never
   * finished, recognised by {@link OPEN_MARKER}: it holds only what was
   * downloaded. A failure leaves nothing behind but what a crash or a failed
   * removal can strand — a scratch clone or a marked one, both of which
   * {@link reconcile} removes; an unmarked clone this call did not create is
   * never removed.
   *
   * One open at a time. It is slow, rare and user-initiated, and the
   * duplicate check is not atomic with the insert, so two opens of one id
   * must not fight over one clone. No status is announced: the workspace is
   * new, and the caller reloads its list. An open that is still cloning when
   * the service is disposed gives up once the clone is done, and creates
   * nothing.
   *
   * With an `account`, the clone and every later sync reach the remote as
   * that account, as {@link connectRemote}'s does.
   */
  public openFromGit(url: string, account: GitAccountRef | null = null, branch?: string): Promise<OpenWorkspaceFromGitResult> {
    return this.inOpenQueue(() => this.openNow(url, account, branch))
  }

  /**
   * Open the repository at `url` for a host that starts on one. The workspace
   * here that is connected to it is used again. Else the one its files hold is
   * opened, as {@link openFromGit} opens it, and a repository with no branch
   * gets a new workspace of its name, with a first project. The call itself
   * commits and pushes nothing; a workspace in `auto` mode then syncs as it
   * always does.
   *
   * `branch` is opened in place of another one unless the workspace holds work
   * that exists only here: edits not committed, commits not pushed or a merge
   * that waits. A workspace that is here stays on its branch too when the one
   * asked for cannot be opened. The answer names the branch that is open, and
   * why it stayed.
   */
  public openRepository(url: string, branch?: string): Promise<OpenedRepository> {
    return this.inOpenQueue(() => this.openRepositoryNow(url, branch))
  }

  public async setMode(workspaceId: string, mode: WorkspaceGitMode): Promise<WorkspaceGitStatus> {
    if (!this.repositories.workspaceGit.setMode(workspaceId, mode)) throw notTracked(workspaceId)
    // Switching to auto picks up whatever manual mode left uncommitted.
    if (mode === "auto") this.scheduleAutoCommit(workspaceId)
    else this.cancelAutoCommit(workspaceId)
    return this.announce(workspaceId)
  }

  /**
   * Run one full sync cycle, now: commit what changed and, for a connected
   * workspace, fetch, integrate and push (§3.1 steps 1–5). An unconnected
   * workspace stops after the commit.
   *
   * Resolves with the status the cycle left behind. A missing author, a
   * divergence, a refused push, every other git failure and a remote tree that
   * does not import are that status's `state` and `lastError`, not a
   * rejection: the cycle recorded its outcome, and the caller reads it here.
   * It rejects for an id that is not a workspace id, an untracked workspace,
   * and an unexpected failure — a bug, which the status records as well.
   *
   * This is the one cycle that pushes a workspace the host refused (read-only):
   * an automatic pass leaves its commits local, and a push that sends commits
   * and succeeds clears the flag. With nothing to send nothing is pushed, so
   * nothing is proved and the flag stays.
   */
  public async syncNow(workspaceId: string, request: WorkspaceGitCommitRequest = {}): Promise<WorkspaceGitStatus> {
    this.cancelAutoCommit(workspaceId)
    // The status this cycle left, read under its lock: a cycle queued behind it must not answer for it.
    return this.exclusive(workspaceId, async () => {
      // A waiting merge owns the clone until it is resolved or abandoned; Sync
      // now neither commits over it nor starts a second merge. It only takes
      // the author it names, which a resolve that stopped for one needs next.
      const binding = this.repositories.workspaceGit.get(workspaceId)
      if (binding?.state === "merging") {
        if (request.identity !== undefined) await this.nameMergeAuthor(binding, request.identity)
        return this.announce(workspaceId)
      }
      await this.syncCycle(workspaceId, this.cloneDir(workspaceId), request, true)
      return this.status(workspaceId)
    })
  }

  /** The clone's author, set while a merge waits; the missing-author error a resolve left is then over, and any other stays. */
  private async nameMergeAuthor(binding: WorkspaceGitBinding, identity: GitIdentity): Promise<void> {
    const { workspaceId } = binding
    try {
      await this.git.setIdentity(this.cloneDir(workspaceId), identity)
    } catch (error) {
      if (!(error instanceof GitError)) throw error
      this.recordFailure(workspaceId, "merging", error)
      return
    }
    if (binding.lastError?.code === "identity_missing") this.repositories.workspaceGit.setState(workspaceId, "merging", null)
  }

  /**
   * Throw away everything this workspace has that the remote does not: every
   * local commit and uncommitted change, then re-import the remote's tree.
   * The offer read-only mode makes, and the recovery from a divergence.
   *
   * The clone is fetched first, so "the remote" is the remote as it is now,
   * and the branch is reset to `origin/<branch>` — not to a configured
   * upstream, which a joined remote may not have. The read-only flag stays:
   * discarding proves nothing about whether the host now accepts a push.
   * Rejects when the fetch fails or the remote's tree does not import; the
   * workspace is then as it was.
   */
  public async discardLocalChanges(workspaceId: string): Promise<WorkspaceGitStatus> {
    return this.exclusiveConnected(workspaceId, NOT_CONNECTED_MESSAGE, async (binding, directory) => {
      // An earlier move that never imported: `head` below must be where the database is.
      // A waiting merge is cleared by the import below, in its own transaction: a discard
      // that fails before importing leaves the workspace exactly as the merge left it.
      // Edits up to here are what the user asked to discard; one that arrives later is not.
      this.options.settleEdits?.(workspaceId)
      const discarding = this.writeCount(workspaceId)
      await this.returnToDatabase(workspaceId, directory)
      await this.fetchOrigin(workspaceId, directory)
      if (binding.remoteUrl !== null) await this.assertNoRemoteTwin(directory, binding.branch, binding.remoteUrl, binding.account)
      const remoteRef = `refs/remotes/${ORIGIN}/${binding.branch}`
      const remoteSha = await this.git.revParse(directory, remoteRef)
      if (remoteSha === undefined) throw new ConflictError(NO_REMOTE_BRANCH_MESSAGE)
      const head = await this.git.revParse(directory, "HEAD")
      if (head !== undefined) this.repositories.workspaceGit.setIntegratingFrom(workspaceId, head)
      try {
        await this.git.resetHard(directory, remoteRef)
        // `reset --hard` keeps files git does not track: a record file a cycle
        // wrote and never staged (a crash between the two) would be imported
        // back as if the remote held it, and a file a merge wrote would be
        // committed later as this device's.
        await this.git.clean(directory, ["."])
        // With no commit there is nothing to put the clone back on, so the import goes ahead.
        const imported = await this.importRemoteTree(workspaceId, directory, head === undefined ? undefined : discarding)
        if (!imported) throw new ConflictError(EDITED_DURING_DISCARD_MESSAGE)
      } catch (error) {
        // The reset moved the clone but the import did not take; left there, a
        // later cycle would push the local tree over the remote's. Put it back
        // where it was and report the import's failure.
        await this.rollBackTo(workspaceId, directory, head)
        throw error
      }
      // The import's own writes announced themselves; this cycle already holds what they would commit.
      this.cancelAutoCommit(workspaceId)
      this.recordSynced(workspaceId, remoteSha)
      this.settleIdle(workspaceId)
      return this.announce(workspaceId)
    })
  }

  /** The new commit's sha, or undefined when the workspace's tree already matches HEAD. Supersedes a pending auto commit. */
  public async commitLocal(workspaceId: string, request: WorkspaceGitCommitRequest = {}): Promise<string | undefined> {
    const directory = this.cloneDir(workspaceId)
    this.cancelAutoCommit(workspaceId)
    return this.exclusive(workspaceId, async () => {
      this.assertNotMerging(workspaceId)
      return this.commitCycle(workspaceId, directory, request)
    })
  }

  // fallow-ignore-next-line code-duplication -- this block is method chrome (`directory`, `exclusive`, the binding lookup) that happens to align with another method's; the two share no behaviour.
  /**
   * What the next commit would do, as records the user knows by name. The
   * workspace is serialized in memory and compared with the files HEAD holds:
   * nothing is written, staged or committed, so the clone and the write
   * counters stay as they were. Reading HEAD takes two git calls however many
   * records there are — `ls-tree`, and one `cat-file --batch` for the deleted
   * records' names.
   *
   * Rejects for an untracked workspace, and when the clone cannot be moved
   * back to the database after an import that never finished.
   */
  public async pendingChanges(workspaceId: string): Promise<WorkspacePendingChange[]> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.repositories.workspaceGit.get(workspaceId)
      if (binding === undefined) throw notTracked(workspaceId)
      const { tree, head } = await this.treeAgainstHead(workspaceId, directory, binding.branch)
      return describePendingChanges(tree, head, (oids) => this.git.readBlobs(directory, oids))
    })
  }

  /**
   * The waiting merge as the view needs it: every conflict the merge has,
   * computed with no picks, so the list is the same however many decisions have
   * been made; the decisions stored so far; and what the merge settles by
   * itself with `picks` (the stored set when none are given).
   *
   * One read rather than three, because the three must agree: a conflict list
   * computed from the stored picks drops the conflicts those picks settle, and
   * a view built from it can neither show an earlier decision nor change it.
   * Empty when no merge is waiting. Reads the trees; it never moves the clone.
   */
  public async mergeState(workspaceId: string, picks?: readonly GitMergePick[]): Promise<GitMergeState> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      this.trackedBinding(workspaceId)
      const merge = this.repositories.workspaceGit.getMerge(workspaceId)
      if (merge === undefined) return NO_MERGE_STATE
      // A dry run is checked exactly as a save is: asking what the notes would
      // be must not be a way around the value limits.
      const effective = picks === undefined ? merge.picks : await this.checkedMergePicks(merge, directory, picks)
      return this.mergeStateOf(merge, directory, effective)
    })
  }

  /**
   * Store decisions without finishing the merge: the merge view writes what the
   * user has decided when it closes, so reopening it loses nothing. The picks
   * are checked exactly as a resolve's are — a value that names no conflict is
   * dropped, a secret or oversized one is refused — and the merge stays
   * waiting. Resolves to the merge as it now stands.
   */
  public async saveMergePicks(workspaceId: string, picks: readonly GitMergePick[]): Promise<GitMergeState> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const merge = this.mergingMerge(workspaceId)
      const checked = await this.checkedMergePicks(merge, directory, picks)
      if (!this.repositories.workspaceGit.setMergePicks(workspaceId, merge.baseCommit, checked)) {
        throw new ConflictError("The merge changed while it was being saved. Open the merge again.")
      }
      this.repositories.workspaceGit.setState(workspaceId, "merging", null)
      return this.mergeStateOf(merge, directory, checked)
    })
  }

  /** The merge row of a workspace that is merging: what the save and the record-commit read both need first. */
  private mergingMerge(workspaceId: string): WorkspaceMerge {
    this.mergingBinding(workspaceId)
    const merge = this.repositories.workspaceGit.getMerge(workspaceId)
    if (merge === undefined) throw new ConflictError(NOT_MERGING_MESSAGE)
    return merge
  }

  /** The merge's stable conflict list, and what it settles by itself with `picks`. Read-only. */
  private async mergeStateOf(merge: WorkspaceMerge, directory: string, picks: readonly GitMergePick[]): Promise<GitMergeState> {
    const conflicts = (await this.computeMerge({ ...merge, picks: [] }, directory)).result.conflicts
    const { notes, conflicts: unsettled } = (await this.computeMerge({ ...merge, picks }, directory)).result
    const base = this.repositories.workspaceGit.get(merge.workspaceId)?.baseBranch
    const state = { conflicts, picks, notes, unsettled }
    return merge.fromBase && base !== undefined ? { ...state, fromBranch: base } : state
  }

  /**
   * The last commit each side made to each of `recordIds`, read from the
   * merge's two commits: who wrote each copy, for the picker to show beside
   * it. The ids are the conflicts' `recordId`s — a `file` conflict names its
   * path — and a side that does not hold a record has no commit there, `null`.
   *
   * Read-only: no tree is written and the clone does not move, so asking
   * again always gives the same answers. One `ls-tree` per side names the
   * record files both trees hold; each commit is then one `log -1 -- <path>`,
   * run a few at a time so a big conflict list cannot start a process per
   * record. Rejects for an untracked workspace and one that is not merging.
   */
  public async mergeRecordCommits(workspaceId: string, recordIds: readonly string[]): Promise<readonly MergeRecordCommits[]> {
    const directory = this.cloneDir(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const merge = this.mergingMerge(workspaceId)
      const wanted = [...new Set(recordIds)].slice(0, MAX_MERGE_RECORD_COMMITS)
      const [ours, theirs] = await Promise.all([
        this.recordCommitsAt(directory, merge.ourCommit),
        this.recordCommitsAt(directory, merge.theirCommit),
      ])
      // A worker takes the next record when its two reads settle, so at most
      // `MAX_MERGE_COMMITS_IN_FLIGHT` records are being read at once. Each
      // result is written at its index, keeping the list in the order asked.
      const commits = new Array<MergeRecordCommits>(wanted.length)
      let next = 0
      const readNext = async (): Promise<void> => {
        while (next < wanted.length) {
          const index = next
          next += 1
          const recordId = wanted[index]
          if (recordId === undefined) return
          const [ourCommit, theirCommit] = await Promise.all([ours(recordId), theirs(recordId)])
          commits[index] = { recordId, ours: ourCommit, theirs: theirCommit }
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(MAX_MERGE_COMMITS_IN_FLIGHT, wanted.length) }, readNext),
      )
      return commits
    })
  }

  /**
   * A reader of one commit's history per record: the tree says which path holds
   * each record id (`<folder>/<slug>--<id>.json`), and a path the tree does not
   * list is used as given — a `file` conflict names its own path. A record
   * neither form finds has no commit on this side.
   */
  private async recordCommitsAt(directory: string, rev: string): Promise<(recordId: string) => Promise<MergeSideCommit | null>> {
    const byId = new Map<string, string>()
    for (const entry of await this.git.lsTree(directory, rev, FORMAT_PATHS)) {
      const id = recordIdOfFile(entry.path)
      if (id !== undefined) byId.set(id, entry.path)
    }
    return async (recordId) => {
      const [entry] = await this.git.log(directory, { rev, maxCount: 1, path: byId.get(recordId) ?? recordId })
      if (entry === undefined) return null
      return { sha: entry.sha, authorName: entry.authorName, authorDate: entry.authorDate, subject: entry.subject }
    }
  }

  /**
   * Settle a waiting merge with `picks` — the complete set of decisions, each
   * naming one conflicted field and which copy wins it — and finish it: commit
   * the merge with the remote's commit as its second parent, import it, and
   * push. Edits made while the merge waited are committed first and the merge
   * is redone on top of them, so an import never overwrites them.
   * `request.message` is the merge commit's subject; the commit of those edits
   * gets the usual one, which names what it changed.
   *
   * Until the merge commit is imported the workspace stays `merging`, so no
   * timer, pass or Sync now moves the commit it is merging from; the push that
   * follows is an ordinary cycle's step 5 and shows as `syncing`. Once the
   * merge is over, auto mode commits whatever was edited meanwhile.
   *
   * With conflicts still unpicked the workspace stays `merging` and the status
   * says so; that is an outcome, not an error. A classified failure — a
   * missing author above all — is recorded on the status and resolves, leaving
   * the merge waiting; the picks are kept, so a retry costs nothing. Rejects
   * only for an untracked workspace, one that is not merging, and a bug.
   *
   * For an `agent`: refused unless its branch is still open and the merge is an
   * update from the main branch, nothing is imported while the workspace is
   * busy, and a failure that leaves the merge waiting is thrown, to be told.
   */
  public async resolveMerge(
    workspaceId: string,
    picks: readonly GitMergePick[],
    request: WorkspaceGitCommitRequest = {},
    agent?: AgentGitCall,
  ): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    this.cancelAutoCommit(workspaceId)
    return this.exclusive(workspaceId, async () => {
      if (agent !== undefined) {
        this.assertUpdateMerge(workspaceId, agent)
        this.assertNotBusy(workspaceId)
      }
      return this.resolveMergeInClone(workspaceId, directory, picks, request, agent)
    })
  }

  /** The waiting merge is one that updating the agent's branch, still open, from the main branch started. */
  private assertUpdateMerge(workspaceId: string, agent: AgentGitCall): void {
    assertOpen(this.mergingBinding(workspaceId), agent)
    if (this.repositories.workspaceGit.getMerge(workspaceId)?.fromBase !== true) throw new ConflictError(remoteMergeMessage())
  }

  /** {@link resolveMerge} past the lock: settle the picks and finish, or record why it could not. */
  private async resolveMergeInClone(
    workspaceId: string,
    directory: string,
    picks: readonly GitMergePick[],
    request: WorkspaceGitCommitRequest,
    agent: AgentGitCall | undefined,
  ): Promise<WorkspaceGitStatus> {
    const binding = this.mergingBinding(workspaceId)
    const merge = this.repositories.workspaceGit.getMerge(workspaceId)
    if (merge === undefined) throw new ConflictError(NOT_MERGING_MESSAGE)
    try {
      await this.finishMerge(workspaceId, directory, binding, merge, picks, request, agent)
    } catch (error) {
      // A cancel is nothing to record while the merge still waits; past that, a failure is one like any other.
      if (agent?.signal?.aborted === true && this.repositories.workspaceGit.getMerge(workspaceId) !== undefined) throw error
      this.noteMergeFailure(workspaceId, error)
      if (agent !== undefined && this.repositories.workspaceGit.getMerge(workspaceId) !== undefined) throw error
    }
    this.resumeAutoCommit(workspaceId)
    return this.announce(workspaceId)
  }

  /** Prepare the clone, store the picks, commit the merge when they leave none, and push one made with the remote's copy. */
  private async finishMerge(
    workspaceId: string,
    directory: string,
    binding: WorkspaceGitBinding,
    merge: WorkspaceMerge,
    picks: readonly GitMergePick[],
    request: WorkspaceGitCommitRequest,
    agent: AgentGitCall | undefined,
  ): Promise<void> {
    await this.prepareClone(workspaceId, directory, binding.branch, request)
    const settled = await this.checkedMergePicks(merge, directory, picks)
    if (!this.repositories.workspaceGit.setMergePicks(workspaceId, merge.baseCommit, settled)) {
      throw new ConflictError("The merge changed while it was being resolved. Open the merge again.")
    }
    // Only this step changes records; the push after it needs no hold.
    const waiting = await this.held(agent, async () => {
      agent?.signal?.throwIfAborted()
      return this.settleMerge(workspaceId, directory, request, agent !== undefined)
    })
    if (waiting) return
    // An update from the main branch ends as a clean one does: the branch is where it was
    // with its remote, so nothing is pushed here. Auto mode's next cycle shares it, manual mode waits for Sync now.
    if (merge.fromBase) {
      this.settleIdle(workspaceId)
      this.syncSoon(workspaceId)
      return
    }
    // The merge is in the database and the clone now, so nothing is left for
    // `merging` to guard: the push is the cycle's step 5, and a remote that
    // moved again may start another merge.
    this.markSyncing(workspaceId)
    await this.announce(workspaceId)
    if (await this.pushToRemote(workspaceId, directory, binding.branch)) this.settleIdle(workspaceId)
  }

  /**
   * The picks a resolve may store. A value of the user's own must name a
   * conflict the merge is listing — one that names none is dropped, as a copy
   * pick that names none is ignored, because the conflicts have moved on — and
   * must be one a workspace file may hold: no secret storage, at most
   * {@link MAX_MERGE_VALUE_BYTES} of JSON (and {@link MAX_MERGE_VALUES_BYTES}
   * of them together), text where the conflict is a whole file, and a whole
   * record that keeps its own id. A value that is not the format's record is
   * not this check's to refuse: the merge reports it at the record, with the
   * format's reason.
   */
  private async checkedMergePicks(merge: WorkspaceMerge, directory: string, picks: readonly GitMergePick[]): Promise<readonly GitMergePick[]> {
    const values = picks.filter((pick): pick is GitMergeValuePick => "value" in pick)
    if (values.length === 0) return picks
    const total = values.reduce((bytes, pick) => bytes + Buffer.byteLength(JSON.stringify(pick.value), "utf8"), 0)
    if (total > MAX_MERGE_VALUES_BYTES) {
      throw new ValidationError(
        `Those values add up to ${total} bytes, and one merge request may carry at most ${MAX_MERGE_VALUES_BYTES}. Settle fewer places at once, or keep one copy instead.`,
      )
    }
    const sides = picks.filter((pick) => !("value" in pick))
    // The conflicts the copies' own picks leave: a value is asked about against the merge it will settle.
    const conflicts = (await this.computeMerge({ ...merge, picks: sides }, directory)).result.conflicts
    const listed = new Map(conflicts.map((conflict) => [pickPlaceOf(conflict.recordId, conflict.path), conflict]))
    return picks.filter((pick) => {
      if (!("value" in pick)) return true
      const conflict = listed.get(pickPlaceOf(pick.recordId, pick.path))
      if (conflict === undefined) return false
      // What is shown of such a file describes it: written as a value, the description would replace the file.
      if (conflict.opaque === true) throw new ValidationError(`${pick.recordId} is not text: keep one copy of it`)
      assertMergeValueFits(pick, conflict.kind)
      return true
    })
  }

  /**
   * Up to the import the merge is still waiting, so a failure — a missing
   * author above all — must leave it resolvable, not drop it.
   */
  private noteMergeFailure(workspaceId: string, error: unknown): void {
    if (this.repositories.workspaceGit.getMerge(workspaceId) !== undefined) {
      this.recordFailure(workspaceId, "merging", error)
    } else {
      this.recordCycleFailure(workspaceId, error, false)
    }
    if (!(error instanceof GitError || error instanceof AppError || error instanceof PushRefusedError)) throw error
    log.warn(`resolving the merge of workspace ${workspaceId} failed`, error)
  }

  /** The row of a workspace that is merging, which the resolve and the abandon both need first. */
  private mergingBinding(workspaceId: string): WorkspaceGitBinding {
    const binding = this.trackedBinding(workspaceId)
    if (binding.state !== "merging") throw new ConflictError(NOT_MERGING_MESSAGE)
    return binding
  }

  /**
   * Give up on the merge: put the clone back on this device's own commit,
   * leave the remote's changes alone, and mark the workspace `diverged` so a
   * periodic pass does not immediately offer the same conflicts again. Every
   * local commit is kept — HEAD is this device's latest, a merge commit never
   * outlives a crash on this path — and Sync now asks for the merge again.
   * Discard is the way to match the remote instead. Auto mode goes on
   * committing edits locally, the ones made while the merge waited first.
   *
   * The remote stays bound whatever the reason: a two-way merge abandoned has
   * not pushed anything either, and Sync now is the way to combine the two
   * again. Its message says the copies share no history rather than that both
   * changed since they agreed.
   */
  public async abandonMerge(workspaceId: string, agent?: AgentGitCall): Promise<WorkspaceGitStatus> {
    const directory = this.cloneDir(workspaceId)
    this.cancelAutoCommit(workspaceId)
    return this.exclusive(workspaceId, async () => {
      agent?.signal?.throwIfAborted()
      if (agent === undefined) this.mergingBinding(workspaceId)
      else this.assertUpdateMerge(workspaceId, agent)
      const merge = this.repositories.workspaceGit.getMerge(workspaceId)
      // A finalize that never imported is undone here: the marker names the last
      // commit this device made, which is the one to keep.
      await this.returnToDatabase(workspaceId, directory)
      if (await isRepository(directory)) {
        const head = await this.git.revParse(directory, "HEAD")
        if (head !== undefined) await this.git.resetHard(directory, head)
        else await this.abortGitMerge(directory)
      }
      if (merge?.fromBase === true) {
        // The branch and its remote never differed over this: it is where it was, and syncing carries on.
        this.repositories.workspaceGit.endMerge(workspaceId, "idle", this.keptRefusal(workspaceId))
      } else {
        const message = merge?.baseCommit === null ? UNRELATED_DIVERGED_MESSAGE : DIVERGED_MESSAGE
        this.repositories.workspaceGit.endMerge(workspaceId, "diverged", { code: null, message })
      }
      this.resumeAutoCommit(workspaceId)
      return this.announce(workspaceId)
    })
  }

  /** A repository write to the workspace committed. Wire to the Collection, Environment, NodePreset and Workspace repositories' `onChanged`. */
  public workspaceChanged(workspaceId: string): void {
    if (this.disposed) return
    const wasCommitted = !this.uncommittedWrites(workspaceId)
    // Counted whatever the mode: a manual workspace's edit is exactly what a
    // cycle already running must commit before it may import anything.
    this.writes.set(workspaceId, (this.writes.get(workspaceId) ?? 0) + 1)
    if (this.repositories.workspaces.getById(workspaceId) === undefined) {
      this.forget(workspaceId)
      return
    }
    const binding = this.repositories.workspaceGit.get(workspaceId)
    // A waiting merge pauses auto-commit: resolving commits these edits itself,
    // on top of them, so a timer must not move the commit it is merging from.
    if (binding?.mode === "auto" && binding.state !== "merging") this.scheduleAutoCommit(workspaceId)
    // The first edit after a commit is what turns a workspace's status to
    // `uncommitted`; the ones after it change nothing a status says.
    if (binding !== undefined && wasCommitted) this.announceEdit(workspaceId)
  }

  /** Tell the observer a workspace now has an edit waiting. Tracked, so {@link settled} and {@link dispose} wait for the git it runs. */
  private announceEdit(workspaceId: string): void {
    const announcing = this.announce(workspaceId)
      .catch((error: unknown) => log.warn(`could not report the edit to workspace ${workspaceId}`, error))
      .finally(() => this.announcements.delete(announcing))
    this.announcements.add(announcing)
  }

  /** {@link workspaceChanged} for `WorkflowRepository`'s event: a move changes the workspace it left as well. */
  public workflowChanged(event: WorkflowChangedEvent): void {
    if (event.kind === "delete") {
      this.workspaceChanged(event.workspaceId)
      return
    }
    this.workspaceChanged(event.workflow.workspaceId)
    if (event.movedFrom !== undefined) this.workspaceChanged(event.movedFrom)
  }

  /**
   * At startup: recreate the repository of every tracked workspace whose clone
   * is gone (without a commit where history starts by hand), clear a lock a
   * crash left in one, and commit what auto mode had not committed when the app
   * last quit. A workspace that fails keeps its
   * error in its status and does not stop the others.
   *
   * A clone no row claims is left exactly where it is. It is what restoring a
   * database from a backup that predates the row leaves behind, it may hold
   * the only copy of that history, and a later `track` adopts it. The one
   * exception is what an open that never finished leaves — a scratch clone,
   * or a clone that still carries {@link OPEN_MARKER} — which is the app's own
   * download and is removed. That sweep waits its turn behind any open in
   * progress, which it must not race, so it is queued rather than awaited: an
   * open still cloning does not hold up the rest of startup. {@link settled}
   * waits for it.
   */
  public async reconcile(): Promise<void> {
    void this.inOpenQueue(() => this.sweepOpenScratch())
    const bindings = this.repositories.workspaceGit.listAll()
    const results = await Promise.allSettled(
      bindings.map(({ workspaceId }) => this.queued(workspaceId, async () => {
        // Read under the lock: a call ahead of this one may have changed the binding, or untracked the workspace.
        const binding = this.repositories.workspaceGit.get(workspaceId)
        if (binding !== undefined) await this.reconcileOne(binding)
      })),
    )
    for (const result of results) {
      if (result.status === "rejected") log.warn("could not reconcile a workspace repository", result.reason)
    }
  }

  /** Resolves once no call is running or queued for any workspace, and no edit's status report is still running. */
  public async settled(): Promise<void> {
    await this.openQueue
    while (this.locks.size > 0 || this.announcements.size > 0) await Promise.all([...this.locks.values(), ...this.announcements])
  }

  /**
   * Begin syncing by itself: {@link reconcile} (repair, and commit what auto
   * mode left pending), one pass now, then one every
   * {@link SYNC_INTERVAL_MS}. In auto mode a pass is a full cycle; in manual
   * mode it only fetches, so the status can report incoming changes.
   */
  public async start(): Promise<void> {
    // The app can quit before it gets to starting this.
    if (this.disposed) return
    await this.reconcile()
    if (this.disposed || this.started) return
    this.started = true
    await this.pass()
    // A dispose during the pass must not leave a timer behind that nothing
    // will clear: the app is quitting.
    if (this.disposed) return
    this.passTimer = setInterval(() => void this.pass(), this.intervalMs)
  }

  /** One pass over every tracked workspace, at startup and on the interval. Its failures are logged, never thrown. */
  private async pass(): Promise<void> {
    const bindings = this.repositories.workspaceGit.listAll()
    await Promise.allSettled(bindings.map((binding) => this.passOne(binding.workspaceId)))
  }

  /**
   * A workspace's share of a pass. One with a call queued or running is left
   * to it: the pass is a poll, and a cycle already under way is fresher than
   * this one would be. A workspace with no remote has nothing to fetch.
   */
  private async passOne(workspaceId: string): Promise<void> {
    if (this.disposed || this.locks.has(workspaceId)) return
    try {
      await this.queued(workspaceId, async () => {
        // A workspace from before branches learns its main one here, at the first pass that reaches its remote.
        await this.mainUnknown(workspaceId, this.cloneDir(workspaceId))
        // The mode, the remote or the row itself can change while this waits for the lock.
        const binding = this.repositories.workspaceGit.get(workspaceId)
        if (binding === undefined || binding.remoteUrl === null) return
        // A merge waits for the user, and an abandoned one waits for Sync now:
        // a pass must not start either again behind their back. The timer
        // still commits an abandoned merge's edits locally (see autoSync).
        if (binding.state === "merging" || (binding.mode === "auto" && binding.state === "diverged")) return
        if (binding.mode === "manual") await this.fetchOnly(workspaceId)
        else await this.syncCycle(workspaceId, this.cloneDir(workspaceId), {}, !binding.readOnly)
      })
    } catch (error) {
      log.warn(`the periodic sync of workspace ${workspaceId} failed`, error)
    }
  }

  /**
   * Manual mode's share of a pass: fetch, so the status's incoming count is
   * current, and integrate nothing — that is Sync now's job. A failed fetch is
   * the state, except that `diverged` is about where the histories stand,
   * which fetching does not change: a failed fetch keeps it, with the fetch's
   * message. A good fetch settles only a failure to reach the remote; any
   * other — a missing author, a push the remote turned away, a tree that did
   * not import — is about something a fetch does not retry, and stays.
   */
  private async fetchOnly(workspaceId: string): Promise<void> {
    try {
      await this.fetchOrigin(workspaceId, this.cloneDir(workspaceId))
      const binding = this.repositories.workspaceGit.get(workspaceId)
      if (binding !== undefined) this.settleAfterFetch(workspaceId, binding)
    } catch (error) {
      this.recordFetchFailure(workspaceId, error)
      throw error
    } finally {
      await this.announce(workspaceId)
    }
  }

  /**
   * A good fetch's outcome, as the workspace's state: it settles a failure to
   * reach the remote, keeps a waiting merge and `diverged` (which is about
   * where the histories stand, not how reachable the remote is), and leaves
   * every other failure — a missing author, a refused push, a tree that did
   * not import — because a fetch does not retry those.
   */
  private settleAfterFetch(workspaceId: string, binding: WorkspaceGitBinding): void {
    const reachSettled = binding.lastError === null || isReachFailure(binding.lastError)
    if (binding.state === "merging") {
      if (reachSettled) this.repositories.workspaceGit.setState(workspaceId, "merging", null)
    } else if (reachSettled && binding.state !== "diverged") {
      this.settleIdle(workspaceId)
    }
  }

  /** A failed fetch's outcome: `diverged` and `merging` keep their state, since a fetch cannot change either; anything else becomes `error`. */
  private recordFetchFailure(workspaceId: string, error: unknown): void {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    // That the history was made again is said once, by the start: a remote out of reach must not replace it.
    if (binding?.lastError?.message === REMADE_MESSAGE) return
    const state = binding?.state
    this.recordFailure(workspaceId, state === "diverged" || state === "merging" ? state : "error", error)
  }

  /**
   * Stop auto commits and wait for what is running, but at most
   * {@link DISPOSE_WAIT_MS}: a cycle blocked on a network timeout, or an open
   * still cloning, must not hold the app open. Giving up leaves it running —
   * an open gives up by itself once its clone is done — and the next
   * startup's reconcile repairs or removes what it left behind. What auto
   * mode had pending is committed by that reconcile.
   */
  public async dispose(): Promise<void> {
    this.disposed = true
    for (const workspaceId of this.refreshes.keys()) this.cancelRefresh(workspaceId)
    if (this.passTimer !== undefined) {
      clearInterval(this.passTimer)
      this.passTimer = undefined
    }
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    let settled = false
    await awaitWithin(this.settled().then(() => {
      settled = true
    }), this.disposeWaitMs)
    if (!settled) {
      log.warn(`gave up waiting ${this.disposeWaitMs} ms for running sync calls to settle; they carry on in the background`)
    }
    this.treeWork.dispose()
  }

  private inOpenQueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.openQueue.then(work)
    this.openQueue = result.then(() => undefined, () => undefined)
    return result
  }

  private async openNow(url: string, account: GitAccountRef | null, branch: string | undefined): Promise<OpenWorkspaceFromGitResult> {
    // An open queued behind one that dispose waited for must not start a clone the quit will not wait for.
    this.assertNotDisposed()
    const remoteUrl = assertWorkspaceRemoteUrl(url)
    assertAccountFitsRemote(remoteUrl, account)
    if (branch !== undefined) assertRefName(branch)
    // Already connected here: no clone can tell the caller more than the row it holds.
    const known = this.workspaceOnRemote(remoteUrl)
    if (known !== undefined) return { kind: "duplicate", workspaceId: known.workspaceId, slug: known.slug, name: known.name }
    // The scratch clone lives under the clone root so that moving it into place stays on one volume.
    await mkdir(this.options.cloneRoot, { recursive: true })
    const scratch = path.join(this.options.cloneRoot, `${OPEN_SCRATCH_PREFIX}${randomUUID()}`)
    try {
      return await this.openFromScratch(remoteUrl, account, scratch, branch)
    } finally {
      // Gone already when the clone was moved into place. A scratch clone that
      // will not go is the startup sweep's, and must not hide how the open ended.
      await this.removeClone(scratch).catch((cleanupError: unknown) => {
        log.warn("could not remove the scratch clone of an open", cleanupError)
      })
    }
  }

  /**
   * The workspace here whose remote is `remoteUrl`, if any, matched across the
   * https, ssh:// and user@host:path spellings of one repository. An address
   * that has none of them, such as a path, matches only itself.
   */
  public workspaceOnRemote(remoteUrl: string): Workspace | undefined {
    const identity = remoteIdentity(remoteUrl) ?? remoteUrl
    for (const binding of this.repositories.workspaceGit.listAll()) {
      if (binding.remoteUrl === null || (remoteIdentity(binding.remoteUrl) ?? binding.remoteUrl) !== identity) continue
      const workspace = this.repositories.workspaces.getById(binding.workspaceId)
      if (workspace !== undefined) return workspace
    }
    return undefined
  }

  /**
   * The clone directory, once nothing but an unfinished open of this workspace
   * is there. A repository another history or an unclaimed workspace holds
   * refuses before anything is touched.
   */
  private async prepareOpenDirectory(workspaceId: string, directory: string): Promise<void> {
    if (this.repositories.workspaceGit.get(workspaceId) !== undefined) {
      throw new ConflictError(`The database holds version history for workspace ${workspaceId} but not the workspace itself; refusing to replace its repository.`)
    }
    if (!(await exists(directory))) return
    // No workspace row claims it, so unless it is marked it is not this open's
    // to replace: it may be a database restored from a backup that predates the
    // row, holding the only copy of that history. Refuse before touching it.
    if (!(await exists(openMarker(directory)))) {
      throw new ConflictError(
        `A repository is already at ${directory} for workspace ${workspaceId}, and no workspace in this app claims it. ` +
          "It may hold commits that are not on the remote, so it was left alone. " +
          "Restore the workspace it belongs to, or move that folder away and try again.",
      )
    }
    // An earlier open of this id that never finished: nothing in it but what was downloaded.
    await this.removeClone(directory)
  }

  private async openRepositoryNow(url: string, branch: string | undefined): Promise<OpenedRepository> {
    this.assertNotDisposed()
    const remoteUrl = assertWorkspaceRemoteUrl(url)
    if (branch !== undefined) assertRefName(branch)
    const known = this.workspaceOnRemote(remoteUrl)
    if (known !== undefined) return this.reopen(known, branch)
    // Asked first: a clone of a repository with no branch can name none.
    const heads = await this.listRemoteBranches(remoteUrl)
    if (heads.branches.length === 0) return this.openEmpty(remoteUrl, branch ?? heads.defaultBranch ?? "main")
    const result = await this.openNow(remoteUrl, null, branch)
    // The same workspace id from another address, such as a fork: opening the one here would push to the wrong place.
    if (result.kind === "duplicate") throw new ConflictError(otherRemoteMessage(result.name))
    const { workspaceId, slug, name, warnings } = result
    return { workspaceId, slug, name, branch: this.trackedBinding(workspaceId).branch, warnings }
  }

  /** The workspace here that is connected to the repository, on `branch` when it can be. */
  private async reopen({ workspaceId, slug, name }: Workspace, branch: string | undefined): Promise<OpenedRepository> {
    return this.exclusive(workspaceId, async () => {
      const binding = this.trackedBinding(workspaceId)
      const open = { workspaceId, slug, name, branch: binding.branch, warnings: [] }
      if (branch === undefined || branch === binding.branch) return open
      const moved = await this.moveWithoutCommit(binding, branch)
      return "stayed" in moved ? { ...open, stayed: moved.stayed } : { ...open, branch: moved.branch }
    })
  }

  /** Opens `branch` in place of the open one when that loses nothing and commits nothing. */
  private async moveWithoutCommit(
    binding: WorkspaceGitBinding,
    branch: string,
  ): Promise<{ readonly branch: string } | { readonly stayed: NonNullable<OpenedRepository["stayed"]> }> {
    const { workspaceId } = binding
    const directory = this.cloneDir(workspaceId)
    this.options.settleEdits?.(workspaceId)
    const writes = this.writeCount(workspaceId)
    if (await this.holdsOwnWork(directory, binding)) return { stayed: "own_work" }
    // What the database held at that count is what HEAD holds, so the move below needs no commit.
    this.committedWrites.set(workspaceId, writes)
    const target = await this.remoteSpelling(binding, directory, branch)
    // A failure of git or of the app's own rules leaves the workspace usable where it is; a bug is thrown.
    const stay = (error: unknown, stayed: "branch_gone" | "no_answer" | "unusable") => {
      if (!(error instanceof GitError || error instanceof AppError)) throw error
      log.warn(`workspace ${workspaceId} stays on ${binding.branch}: ${target} could not be opened`, error)
      return { stayed }
    }
    let tip: string
    try {
      tip = await this.branchTip(binding, directory, target)
    } catch (error) {
      return stay(error, error instanceof ConflictError ? "branch_gone" : "no_answer")
    }
    try {
      await this.assertNewLocalName(workspaceId, directory, target)
      await this.assertSameWorkspaceAt(workspaceId, directory, tip)
      this.assertNotBusy(workspaceId)
      this.options.settleEdits?.(workspaceId)
      // Not openAt, which commits what waits for a commit: here an edit that just landed keeps the branch as it is.
      if (!(await this.moveOnto(workspaceId, directory, target, tip))) return { stayed: "own_work" }
    } catch (error) {
      return stay(error, "unusable")
    }
    await this.settleOpened(workspaceId, directory, target, tip)
    await this.announce(workspaceId)
    return { branch: target }
  }

  /** Whether the open branch holds something no other copy has. What cannot be told counts as held. */
  private async holdsOwnWork(directory: string, binding: WorkspaceGitBinding): Promise<boolean> {
    if (binding.state === "merging") return true
    const { tree, head } = await this.treeAgainstHead(binding.workspaceId, directory, binding.branch)
    if (diffTrees(tree, head).length > 0) return true
    const divergence = await this.divergence(directory, binding)
    return divergence === undefined || divergence.ahead > 0
  }

  /** A new workspace for a repository with no branch: its first commit and push are the user's. */
  private async openEmpty(url: string, branch: string): Promise<OpenedRepository> {
    const { workspaces, collections, workspaceGit } = this.repositories
    const name = repositoryName(url)
    const workspaceId = generateId()
    const directory = this.cloneDir(workspaceId)
    const scratch = path.join(this.options.cloneRoot, `${OPEN_SCRATCH_PREFIX}${randomUUID()}`)
    let slug: string
    // As a clone that is opened: whole, in its place and marked before a row names it, so that
    // a failure or a crash leaves no workspace, and nothing that is not swept at the next start.
    try {
      await this.git.init(scratch, { initialBranch: branch })
      await this.git.remoteAdd(scratch, ORIGIN, url)
      await writeFile(openMarker(scratch), "")
      await this.statusFacts.write(() => moveIntoPlace(scratch, directory))
      this.assertNotDisposed()
      slug = uniqueWorkspaceSlug(workspaces, name)
      workspaces.transaction(() => {
        workspaces.create({ workspaceId, name, slug })
        collections.create({ workspaceId, name })
        workspaceGit.insert(workspaceId, this.startMode)
        workspaceGit.setRemote(workspaceId, url, branch, null)
        workspaceGit.setBaseBranch(workspaceId, branch)
      })
    } catch (error) {
      for (const left of [scratch, directory]) {
        await this.removeClone(left).catch((cleanupError: unknown) => {
          log.warn(`could not remove ${left} after a failed open`, cleanupError)
        })
      }
      throw error
    }
    await this.exclusive(workspaceId, () => this.seedUncommitted(workspaceId, directory, branch))
    await this.finishOpen(workspaceId, directory)
    return { workspaceId, slug, name, branch, warnings: [] }
  }

  /** Once rows claim the clone at `directory`: the observer hears of the open, and the marker goes. */
  private async finishOpen(workspaceId: string, directory: string): Promise<void> {
    try {
      this.options.onOpened?.(workspaceId)
    } catch (error) {
      log.error("open observer failed for workspace", workspaceId, error)
    }
    // A marker that will not go is removed by the next reconcile.
    await rm(openMarker(directory), { force: true }).catch((cleanupError: unknown) => {
      log.warn(`could not remove the open marker from the clone of workspace ${workspaceId}`, cleanupError)
    })
  }

  private async openFromScratch(remoteUrl: string, account: GitAccountRef | null, scratch: string, branch: string | undefined): Promise<OpenWorkspaceFromGitResult> {
    const { workspaces, collections, workflows, environments, presets, workspaceGit } = this.repositories
    const credential = await this.credentialFor(account, async () => [await this.git.resolvedUrl(remoteUrl, this.options.cloneRoot)])
    await this.git.clone(remoteUrl, scratch, { credential, ...(branch === undefined ? {} : { branch }) })
    this.assertNotDisposed()
    await this.assertCheckedOut(scratch)
    const snapshot = await this.treeWork.parse(await readWorkspaceTree(scratch))
    const workspaceId = snapshot.workspace.workspaceId
    const existing = workspaces.getById(workspaceId)
    if (existing !== undefined) return { kind: "duplicate", workspaceId, slug: existing.slug, name: existing.name }
    this.assertNoCaseVariantWorkspace(workspaceId)
    // The binding needs a branch to name, and a detached HEAD has none.
    const checkedOut = (await this.git.status(scratch)).branch
    if (checkedOut === undefined) throw new ValidationError(NO_BRANCH_MESSAGE)
    const head = await this.git.revParse(scratch, "HEAD")
    const baseBranch = await this.mainBranchOf(scratch, workspaceId, checkedOut, await this.git.remoteDefaultBranch(scratch, ORIGIN))

    const directory = this.cloneDir(workspaceId)
    await this.prepareOpenDirectory(workspaceId, directory)
    // Marked before it moves, so that from the moment it is at the id until its rows are committed it is recognisably an unfinished open.
    await writeFile(openMarker(scratch), "")
    let movedIntoPlace = false
    try {
      await this.statusFacts.write(() => moveIntoPlace(scratch, directory))
      movedIntoPlace = true
      const name = snapshot.workspace.name
      const slug = uniqueWorkspaceSlug(workspaces, name)
      let warnings: readonly string[] = []
      // Checked again with no await before the transaction: once dispose has returned, the database may be closing.
      this.assertNotDisposed()
      workspaces.transaction(() => {
        workspaces.create({ workspaceId, name, description: snapshot.workspace.description, slug, isPersonal: false })
        warnings = new WorkspaceRepoImporter(workspaces, collections, workflows, environments, presets).apply(workspaceId, snapshot)
        workspaceGit.insert(workspaceId, this.startMode)
        workspaceGit.setRemote(workspaceId, remoteUrl, checkedOut, account)
        workspaceGit.setBaseBranch(workspaceId, baseBranch)
        // The database and the clone hold exactly the remote's tip.
        if (head !== undefined) workspaceGit.recordSynced(workspaceId, head, new Date().toISOString())
      })
      // The import announced its writes; the clone already holds what they wrote.
      this.committedWrites.set(workspaceId, this.writes.get(workspaceId) ?? 0)
      await this.finishOpen(workspaceId, directory)
      return { kind: "opened", workspaceId, slug, name, warnings }
    } catch (error) {
      // Only the clone this call moved into place: another writer may have won the id in the meantime.
      if (movedIntoPlace) {
        await this.removeClone(directory).catch((cleanupError: unknown) => {
          log.warn(`could not remove the clone of workspace ${workspaceId} after a failed open`, cleanupError)
        })
      }
      throw error
    }
  }

  /**
   * The workspace's main branch: `byDefault`, the one the repository calls its
   * default, when that holds this workspace, and otherwise the one opened.
   * A code repository can keep its tests on a branch of their own.
   */
  private async mainBranchOf(directory: string, workspaceId: string, opened: string, byDefault: string | undefined): Promise<string> {
    if (byDefault === undefined || byDefault === opened) return opened
    const held = await this.workspaceAt(directory, `refs/remotes/${ORIGIN}/${byDefault}`).catch(() => undefined)
    return held?.workspaceId === workspaceId ? byDefault : opened
  }

  /**
   * Refuse a repository whose workspace id equals one that is already here
   * ignoring case. SQLite compares ids exactly, but `cloneDir` does not on
   * Windows and default macOS, so the two would share one repository folder.
   */
  private assertNoCaseVariantWorkspace(workspaceId: string): void {
    const lowered = workspaceId.toLowerCase()
    const twin = this.repositories.workspaces
      .listAll()
      .find((workspace) => workspace.workspaceId !== workspaceId && workspace.workspaceId.toLowerCase() === lowered)
    if (twin === undefined) return
    throw new ConflictError(
      `Workspace ${twin.workspaceId} is already here and differs from ${workspaceId} only in letter case, ` +
        "so the two would share one repository folder on this computer. " +
        "Rename the workspace in the repository, or open it in the workspace that is already here instead.",
    )
  }

  private assertNotDisposed(): void {
    if (this.disposed) throw new GitSyncDisposedError()
  }

  /** A clone of a repository with branches whose default branch is not one of them has no files: say so, rather than that the repository is not a workspace. */
  private async assertCheckedOut(directory: string): Promise<void> {
    if ((await this.git.revParse(directory, "HEAD")) !== undefined) return
    if ((await this.git.firstRemoteRef(directory, ORIGIN)) !== undefined) throw new ValidationError(DEFAULT_BRANCH_EMPTY_MESSAGE)
  }

  /**
   * What an open that crashed left: a scratch clone no open is using, or a
   * marked clone no row claims. Never throws, like the rest of {@link reconcile}.
   */
  private async sweepOpenScratch(): Promise<void> {
    try {
      const names = await readdir(this.options.cloneRoot).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
        throw error
      })
      const unfinished = await Promise.all(names.map(async (name) => ((await this.isUnfinishedOpen(name)) ? [name] : [])))
      await Promise.all(unfinished.flat().map((name) => this.removeClone(path.join(this.options.cloneRoot, name))))
    } catch (error) {
      log.warn("could not remove the clones of unfinished opens", error)
    }
  }

  private async isUnfinishedOpen(name: string): Promise<boolean> {
    if (name.startsWith(OPEN_SCRATCH_PREFIX)) return true
    if (!RecordIdSchema.safeParse(name).success || this.repositories.workspaceGit.get(name) !== undefined) return false
    return exists(openMarker(path.join(this.options.cloneRoot, name)))
  }

  private async reconcileOne(binding: WorkspaceGitBinding): Promise<void> {
    const directory = this.cloneDir(binding.workspaceId)
    const missing = !(await isRepository(directory))
    if (!missing) {
      // Safe here and nowhere else. Every git command that takes this lock file
      // is this service's, run behind this workspace's lock, which this holds,
      // and reconcile runs once per process; the single-instance lock rules out
      // a second app. So a lock file now was left by a git process that died,
      // and would refuse every later commit until someone found and deleted it
      // by hand.
      await rm(path.join(directory, ".git", "index.lock"), { force: true })
      // The row claims this clone, so a marker an open left on it is stale, and must not later get the clone swept.
      await rm(openMarker(directory), { force: true })
    }
    // A merge the app quit under is repaired rather than committed: its
    // conflicts are recomputed, and the edits made meanwhile stay uncommitted
    // for the resolve that redoes it.
    const merging = binding.state === "merging" && (await this.reconcileMerge(binding, directory))
    if (!merging) {
      // Where history starts by hand, a clone that is gone is made again without a commit.
      if (binding.mode === "auto" || (missing && this.startMode === "auto")) {
        try {
          // Moves a clone an import never caught up with back to the database first.
          await this.commitCycle(binding.workspaceId, directory, missing ? { message: recreateMessage() } : {})
        } catch (error) {
          // The edits are still waiting, and the status must say so.
          await this.seedUncommitted(binding.workspaceId, directory, binding.branch)
          await this.announce(binding.workspaceId).catch(() => undefined)
          throw error
        }
      } else {
        await this.reconcileManual(binding, directory, missing)
      }
    }
    // The row is the truth about the remote: a clone that was recreated or adopted gets it back. Local git only, no network.
    if (binding.remoteUrl !== null) await this.pointOriginAt(directory, binding.remoteUrl)
  }

  /**
   * A merge the app quit under. The clone goes back to this device's own
   * commit (a finalize that never imported is undone), and the commits the
   * merge names must still be readable, or the merge is dropped and the
   * workspace is idle. A clone whose commits are merely gone still shares the
   * remote's history, so the next cycle merges again. A clone that is gone
   * altogether is recreated from the database as a history of its own, which
   * shares no commit with the remote: the next cycle merges the two ways and
   * stops for the user. The conflicts themselves are never stored — the row's
   * trees and picks recompute them — so nothing else needs repairing. Returns
   * false when the workspace is no longer merging and the ordinary startup
   * applies.
   */
  private async reconcileMerge(binding: WorkspaceGitBinding, directory: string): Promise<boolean> {
    const workspaceId = binding.workspaceId
    try {
      await this.returnToDatabase(workspaceId, directory)
      // A merge git itself was holding — the crash came between `merge --no-commit`
      // and the abort — is cancelled before the merge is recomputed.
      if (await isRepository(directory)) await this.abortGitMerge(directory)
      const merge = this.repositories.workspaceGit.getMerge(workspaceId)
      if (merge === undefined || !(await isRepository(directory)) || !(await this.holdsCommits(directory, merge))) {
        log.warn(`workspace ${workspaceId} was merging, but the commits of the merge are gone; the merge is dropped`)
        this.repositories.workspaceGit.endMerge(workspaceId, "idle", null)
        return false
      }
      // The clone may be on a commit the merge row has not caught up with: a
      // resolve that committed local edits and then quit. Ours is HEAD.
      const current = await this.moveMergeToHead(workspaceId, merge, directory)
      await this.computeMerge(current, directory)
      // Edits made while the merge waited are not committed — that is the
      // resolve's job, which redoes the merge on top of them.
      await this.seedUncommitted(workspaceId, directory, binding.branch)
      this.repositories.workspaceGit.setState(workspaceId, "merging", null)
    } catch (error) {
      this.recordFailure(workspaceId, "merging", error)
      throw error
    }
    await this.announce(workspaceId)
    return true
  }

  /**
   * A manual workspace's startup: nothing is committed for it, but the clone is made right and its waiting edits
   * are counted. A clone that is `gone` is made again here, and the user is told.
   */
  private async reconcileManual(binding: WorkspaceGitBinding, directory: string, gone: boolean): Promise<void> {
    try {
      // Not left to `seedUncommitted`, which only logs a failure.
      if (gone) await this.prepareClone(binding.workspaceId, directory, binding.branch, {})
      else await this.returnToDatabase(binding.workspaceId, directory)
    } catch (error) {
      this.recordFailure(binding.workspaceId, "error", error)
      await this.announce(binding.workspaceId)
      throw error
    }
    if (gone) this.recordFailure(binding.workspaceId, "error", new Error(REMADE_MESSAGE))
    // The app quit, or crashed, in the middle of a cycle.
    else if (binding.state === "syncing") this.settleIdle(binding.workspaceId)
    // Not committed, as an auto workspace's were just now: still waiting, and the status must say so.
    await this.seedUncommitted(binding.workspaceId, directory, binding.branch)
    await this.announce(binding.workspaceId)
  }

  /** The workspace's binding, or `refusal`: by default, what a remote operation on an untracked workspace says. */
  private trackedBinding(workspaceId: string, refusal = TRACK_FIRST_MESSAGE): WorkspaceGitBinding {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined) throw new ConflictError(refusal)
    return binding
  }

  /**
   * `origin` at `url`, whether or not the clone has an `origin` yet. Only for
   * a URL that is already the row's own (reconcile): a connect starts from no
   * `origin`, because what else an old one carries is not the row's.
   */
  private async pointOriginAt(directory: string, url: string): Promise<void> {
    try {
      await this.git.remoteSetUrl(directory, ORIGIN, url)
    } catch (error) {
      if (!isNoSuchRemote(error)) throw error
      await this.git.remoteAdd(directory, ORIGIN, url)
    }
  }

  /** Fetch `origin`, as the workspace's bound account when it has one. */
  private async fetchOrigin(workspaceId: string, directory: string, signal?: AbortSignal): Promise<void> {
    await this.git.fetch(directory, ORIGIN, { credential: await this.boundCredential(workspaceId, directory, false), signal })
  }

  /** The credential the workspace's account calls for on a fetch, or with `push` a push, of `origin`; none without an account. */
  private async boundCredential(workspaceId: string, directory: string, push: boolean): Promise<GitCredential | undefined> {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined || binding.remoteUrl === null) return undefined
    return this.originCredential(directory, binding.account, push)
  }

  /** {@link credentialFor} for `origin`, at the URLs git will fetch from or, with `push`, push to. */
  private originCredential(directory: string, account: GitAccountRef | null, push: boolean): Promise<GitCredential | undefined> {
    return this.credentialFor(account, () => this.git.remoteUrls(directory, ORIGIN, { push }))
  }

  /**
   * The credential a call carries: the bound account's token, asked for now
   * and for this call alone. None without an account — the user's own
   * helpers answer, as before accounts.
   *
   * With one, the URLs that matter are the ones git will really use, which
   * `resolve` asks git for: a `url.<base>.insteadOf` or `pushInsteadOf` rule
   * can turn the stored `https://` remote into an SSH one, which would push
   * as the SSH key's owner while the status names the account, and a
   * `[remote "origin"]` url or pushurl in the user's own config adds another
   * that a push also goes to. So there must be exactly one, `https://` on the
   * account's own host and port; anything else fails the call with
   * `account_unavailable`, before a token is asked for or a byte is sent. The
   * credential's host is that URL's authority, exactly as git names it to
   * its helper, so the helper answers for that host and port and no other.
   */
  private async credentialFor(account: GitAccountRef | null, resolve: () => Promise<readonly string[]>): Promise<GitCredential | undefined> {
    if (account === null) return undefined
    const urls = await resolve()
    const [url] = urls
    if (url === undefined || urls.length > 1) {
      throw new GitAccountUnavailableError(
        `This workspace's remote resolves to ${urls.length} URLs (${urls.map(describeRemote).join(", ")}), and ${account.login} signs in to one. ` +
          'A [remote "origin"] url or pushurl in your git configuration can add one; remove it, or choose no account.',
      )
    }
    const host = HTTPS_AUTHORITY.exec(url)?.[1]
    if (host === undefined || authorityOf(host) !== authorityOf(account.host) || url.includes("=")) {
      throw new GitAccountUnavailableError(
        `This workspace's remote resolves to ${describeRemote(url)}, which ${account.login} cannot sign in to: an account signs in over https:// to ${account.host} only. ` +
          "A url.insteadOf or pushInsteadOf rule in your git configuration can cause this; remove it, or choose no account.",
      )
    }
    if (this.options.credentials === undefined) {
      throw new GitAccountUnavailableError(`no account service is available to sign in to ${account.host} as ${account.login}`)
    }
    return { ...(await this.options.credentials(account)), protocol: "https", host, url }
  }

  /** The clone with no `origin`: one that has none is already there. */
  private async removeOrigin(directory: string): Promise<void> {
    try {
      await this.git.remoteRemove(directory, ORIGIN)
    } catch (error) {
      if (!isNoSuchRemote(error)) throw error
    }
  }

  /**
   * Fetch the remote and settle how this workspace relates to it. A remote
   * with no branch at all is pushed to, and shared history is left alone.
   * A branch of its own that holds this same workspace — tracked again and
   * pushed over the old history — comes back as its tip, for a two-way merge.
   * Anything else throws: a remote with branches but not this one holds
   * someone else's project, which an empty-looking `origin/<branch>` must not
   * hide, and another workspace's history is refused by name.
   */
  private async joinRemote(
    workspaceId: string,
    directory: string,
    url: string,
    branch: string,
    account: GitAccountRef | null,
  ): Promise<string | null> {
    await this.git.fetch(directory, ORIGIN, { credential: await this.originCredential(directory, account, false) })
    await this.assertNoRemoteTwin(directory, branch, url, account)
    const remoteBranch = `refs/remotes/${ORIGIN}/${branch}`
    const remoteSha = await this.git.revParse(directory, remoteBranch)
    if (remoteSha === undefined) {
      if ((await this.git.firstRemoteRef(directory, ORIGIN)) !== undefined) throw new ConflictError(missingBranchMessage(branch))
      await this.pushFirstTime(directory, branch, account)
      return null
    }
    if ((await this.git.mergeBase(directory, "HEAD", remoteBranch)) !== undefined) return null
    const remote = await this.workspaceAt(directory, remoteBranch)
    if (remote === undefined) throw new ConflictError(UNRELATED_HISTORY_MESSAGE)
    if (remote.workspaceId !== workspaceId) throw new ConflictError(differentWorkspaceMessage(remote, workspaceId))
    return remoteSha
  }

  /**
   * Record the merge of a remote tip this workspace shares no commit with, and
   * leave the workspace `merging`. Both trees are read now, so a remote copy
   * APIWeave cannot read is the status's error rather than a surprise at the
   * first Resolve. A merge with nothing to ask still waits: the user finishes
   * it, which commits and pushes it like any other merge.
   */
  private async startTwoWayMerge(workspaceId: string, directory: string, theirCommit: string): Promise<void> {
    try {
      const head = await this.git.revParse(directory, "HEAD")
      if (head === undefined) throw new ConflictError(NO_COMMIT_MESSAGE)
      await this.computeMerge({ workspaceId, baseCommit: null, ourCommit: head, theirCommit, fromBase: false, picks: [] }, directory)
      this.repositories.workspaceGit.startMerge(workspaceId, null, head, theirCommit, [])
      this.repositories.workspaceGit.setState(workspaceId, "merging", null)
    } catch (error) {
      this.recordFailure(workspaceId, "error", error)
      if (!(error instanceof GitError || error instanceof AppError)) throw error
      log.warn(`the two-way merge of workspace ${workspaceId} could not be prepared`, error)
    }
  }

  /**
   * The workspace a commit says it holds: its id and name, or undefined when
   * its `workspace.json` is missing or is not one {@link WorkspaceFileSchema}
   * reads. It only tells one workspace's history from another's.
   *
   * The format file is read first: a repository a newer APIWeave wrote, or one
   * that is not a workspace repository at all, says so here — in the format's
   * own words — rather than being sent to Open, which would refuse it later
   * and less clearly.
   */
  private async workspaceAt(directory: string, rev: string): Promise<{ readonly workspaceId: string; readonly name: string } | undefined> {
    await this.assertWorkspaceFormat(directory, rev)
    const text = await this.fileAt(directory, rev, WORKSPACE_FILE)
    if (text === undefined) return undefined
    const value = parseJsonValue(text)
    if (value === undefined) return undefined
    const checked = WorkspaceFileSchema.safeParse(value)
    return checked.success ? { workspaceId: checked.data.workspaceId, name: checked.data.name } : undefined
  }

  /** Refuse a commit whose `.apiweave/format.json` is not this format's, in the format's own words; an absent one is left to the workspace file. */
  private async assertWorkspaceFormat(directory: string, rev: string): Promise<void> {
    const text = await this.fileAt(directory, rev, FORMAT_FILE)
    if (text === undefined) return
    const value = parseJsonValue(text)
    const parsed = value === undefined ? undefined : FormatFileSchema.safeParse(value)
    if (parsed !== undefined && parsed.success) return
    throw new ValidationError(`${FORMAT_FILE} at ${rev} cannot be read: ${parsed === undefined ? "it is not valid JSON" : issueText(parsed.error)}`)
  }

  /** One file of a commit as text, or undefined when the commit has none; over the format's one-file cap it is refused unread. */
  private async fileAt(directory: string, rev: string, path: string): Promise<string | undefined> {
    const text = await this.git.show(directory, rev, path)
    if (text === undefined) return undefined
    const bytes = Buffer.byteLength(text, "utf8")
    if (bytes > MAX_FILE_BYTES) {
      throw new ValidationError(`${path} at ${rev} is ${bytes} bytes, over the ${MAX_FILE_BYTES}-byte limit for one workspace file, so this repository cannot be read as this workspace.`)
    }
    return text
  }

  private async pushFirstTime(directory: string, branch: string, account: GitAccountRef | null): Promise<void> {
    const credential = await this.originCredential(directory, account, true)
    try {
      await this.git.push(directory, ORIGIN, branch, { setUpstream: true, credential })
    } catch (error) {
      // An empty non-bare repository looks empty to a fetch and then refuses the push; the original error is git's own wording of it.
      if (isCheckedOutBranchRefusal(error)) throw new ConflictError(WORKING_COPY_MESSAGE)
      throw error
    }
  }

  /**
   * A cycle's clone, ready to commit in: back where the database is, a
   * repository again if it was gone, and with the author the caller named.
   * A failure here is the cycle's `error` whatever the histories did — above
   * all a clone that cannot be moved back.
   */
  private async prepareClone(workspaceId: string, directory: string, branch: string, request: WorkspaceGitCommitRequest): Promise<void> {
    await this.returnToDatabase(workspaceId, directory)
    if (!(await isRepository(directory))) {
      // A lost clone's branches are gone with it, and the remote's are not fetched yet: what was set aside may be
      // on any of them. Kept before the repository exists, so that a crash cannot come between the two.
      const { workspaceGit } = this.repositories
      workspaceGit.keepRecords(workspaceId, workspaceGit.listParked(workspaceId))
      await this.git.init(directory, { initialBranch: branch })
    }
    if (request.identity !== undefined) await this.git.setIdentity(directory, request.identity)
  }

  /**
   * One cycle: (re)create the repository if it is gone, write the tree,
   * commit. Its outcome is the workspace's state — except that a local commit
   * does not change where the histories stand, so a diverged workspace stays
   * diverged, with a failure's message when there is one.
   */
  private async commitCycle(
    workspaceId: string,
    directory: string,
    request: WorkspaceGitCommitRequest = {},
    // A step of a longer call, which announces once when it is done: each announce costs three git processes.
    quiet = false,
  ): Promise<string | undefined> {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined) throw notTracked(workspaceId)
    this.assertNotMerging(workspaceId)
    let diverged = false
    this.markSyncing(workspaceId)
    if (!quiet) await this.announce(workspaceId)
    try {
      await this.prepareClone(workspaceId, directory, binding.branch, request)
      diverged = binding.state === "diverged"
      const sha = await this.writeAndCommit(workspaceId, directory, request.message)
      if (diverged) this.repositories.workspaceGit.setState(workspaceId, "diverged", binding.lastError)
      else this.settleIdle(workspaceId)
      return sha
    } catch (error) {
      this.recordFailure(workspaceId, diverged ? "diverged" : "error", error)
      throw error
    } finally {
      if (!quiet) await this.announce(workspaceId)
    }
  }

  /**
   * One full cycle under the workspace's lock: (re)create the repository if it
   * is gone, write the tree, commit, then sync with the remote — steps 1–5 of
   * §3.1. Its outcome is recorded as the workspace's state. Thrown to the
   * caller: an untracked workspace, and a failure that is neither git's nor
   * the app's own classified error — a bug.
   *
   * `push` says whether this cycle may push: an automatic pass leaves the
   * commits of a read-only workspace local, while a caller-initiated cycle
   * still tries, because that is how the flag is cleared.
   *
   * A diverged workspace whose cycle fails before integrating — offline, say —
   * stays diverged: where the histories stand is unchanged, so only the
   * message is the failure's, as in {@link fetchOnly}.
   */
  private async syncCycle(
    workspaceId: string,
    directory: string,
    request: WorkspaceGitCommitRequest,
    push: boolean,
  ): Promise<void> {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (binding === undefined) throw notTracked(workspaceId)
    // A waiting merge is the user's to settle; no pass commits under it.
    if (binding.state === "merging") return
    let stillDiverged = false
    this.markSyncing(workspaceId)
    await this.announce(workspaceId)
    try {
      await this.prepareClone(workspaceId, directory, binding.branch, request)
      stillDiverged = binding.state === "diverged"
      await this.writeAndCommit(workspaceId, directory, request.message)
      if (binding.remoteUrl !== null) {
        const integrated = await this.integrate(workspaceId, directory, binding.branch)
        // A merge the user has to settle stops the cycle before the push; the
        // workspace stays `merging` and Sync now waits for the resolve.
        if (!integrated) return
        stillDiverged = false
        if (push && !(await this.pushToRemote(workspaceId, directory, binding.branch))) return
      }
      this.settleIdle(workspaceId)
    } catch (error) {
      this.recordCycleFailure(workspaceId, error, stillDiverged)
    } finally {
      await this.announce(workspaceId)
    }
  }

  /**
   * A cycle's failure, as the workspace's state. A classified one — git's, or
   * the app's own, such as a remote file that does not validate — is the
   * cycle's outcome, which callers read from the status. Anything else is a
   * bug: recorded too, and thrown.
   */
  private recordCycleFailure(workspaceId: string, error: unknown, stillDiverged: boolean): void {
    if (error instanceof PushRefusedError) {
      // The host refuses this user's pushes: local commits keep working, and
      // pulling continues, so the workspace is not in error — it is read-only.
      this.repositories.workspaceGit.setReadOnly(workspaceId, true)
      this.repositories.workspaceGit.setState(workspaceId, "idle", describeError(error.refusal))
      log.warn(`the host refused the push of workspace ${workspaceId}`, error.refusal)
      return
    }
    this.recordFailure(workspaceId, stillDiverged ? "diverged" : "error", error)
    if (!(error instanceof GitError || error instanceof AppError)) throw error
    log.warn(`the sync cycle of workspace ${workspaceId} failed`, error)
  }

  /**
   * Step 5, past {@link integrate}: push what is local, and retry once when
   * the remote moved during the cycle. A remote branch that does not exist yet
   * is the push's to create; a HEAD the remote already holds is not pushed at
   * all, since `git push` with nothing to send succeeds without asking the
   * host anything. False when the retry found a divergence the merge stops on:
   * the workspace is `merging` and the push must not run. Throws
   * {@link PushRefusedError} when the host refuses this user, and the push's
   * own classified error for anything else — a second non-fast-forward
   * included: the remote moved again under the retry, which is a race the next
   * cycle settles by fetching and merging once more, so it ends as `error`,
   * never as the `diverged` only an abandoned merge leaves.
   */
  private async pushToRemote(workspaceId: string, directory: string, branch: string): Promise<boolean> {
    const rejection = await this.pushUnlessHeld(workspaceId, directory, branch)
    if (rejection === undefined) return true
    // The remote moved while this cycle was running: fetch it again, take what
    // is new, and push once more. Integrating may itself find a divergence.
    const integrated = await this.integrate(workspaceId, directory, branch)
    if (!integrated) return false
    const second = await this.pushUnlessHeld(workspaceId, directory, branch)
    if (second === undefined) return true
    throw second
  }

  /**
   * One attempt at step 5: push unless the remote already holds HEAD, and
   * record a push that went through. Undefined means the remote holds HEAD or
   * took the push; a non-fast-forward rejection is returned for the caller to
   * settle and retry.
   */
  private async pushUnlessHeld(workspaceId: string, directory: string, branch: string): Promise<GitNonFastForwardError | undefined> {
    if (await this.remoteHoldsHead(directory, branch)) return undefined
    const rejection = await this.pushOnce(workspaceId, directory, branch)
    if (rejection === undefined) await this.recordPushed(workspaceId, directory)
    return rejection
  }

  /**
   * Fetch the tracked branch and bring it in (§3.1 step 4). A remote that is
   * ahead is fast-forwarded over and its tree imported as one transaction; a
   * remote that is behind is left for the push; one that has diverged is
   * merged by node and field ({@link mergeFetched}). False when that merge has
   * conflicts: they are recorded, the workspace is `merging`, and the caller
   * must not push. Importing announces the writes it made, which would
   * schedule a commit that has nothing to write: the cycle cancels it.
   */
  private async integrate(workspaceId: string, directory: string, branch: string): Promise<boolean> {
    await this.fetchOrigin(workspaceId, directory)
    return this.integrateFetched(workspaceId, directory, branch)
  }

  /**
   * {@link integrate} past its fetch. A write that landed while the fetch was
   * in flight is in the database but not in the clone: it is committed first,
   * before the remote is read, so a remote that moved is no longer a
   * fast-forward and the merge reads the edit as ours. A write that lands
   * later, while the clone is moving, is caught just before the import: the
   * clone goes back and the decision is taken again with that write committed.
   */
  private async integrateFetched(workspaceId: string, directory: string, branch: string): Promise<boolean> {
    if (this.uncommittedWrites(workspaceId)) await this.writeAndCommit(workspaceId, directory)
    const binding = this.trackedBinding(workspaceId)
    if (binding.remoteUrl !== null) await this.assertNoRemoteTwin(directory, branch, binding.remoteUrl, binding.account)
    const remoteRef = `refs/remotes/${ORIGIN}/${branch}`
    const remoteSha = await this.git.revParse(directory, remoteRef)
    // No branch on the remote yet: the push creates it.
    if (remoteSha === undefined) return true
    const head = await this.git.revParse(directory, "HEAD")
    if (head === remoteSha) {
      this.recordSynced(workspaceId, remoteSha)
      return true
    }
    // An unborn HEAD or a remote descendant is a fast-forward; a sibling is ours to merge.
    const base = head === undefined ? undefined : await this.git.mergeBase(directory, "HEAD", remoteRef)
    if (base === head) {
      if (await this.fastForward(workspaceId, directory, remoteRef, head)) this.recordSynced(workspaceId, remoteSha)
      else return this.integrateFetched(workspaceId, directory, branch)
      return true
    }
    // Ours already contains theirs: the push carries it.
    if (base === remoteSha) return true
    return this.mergeFetched(workspaceId, directory, branch, base, head, remoteSha)
  }

  /**
   * Both sides hold commits since the ancestor: merge them by record, node and
   * field. A clean result is committed as a real two-parent merge (with the
   * notes of what the merge settled in its message), imported, and pushed by
   * the caller. Conflicts record the commits on the row and leave the
   * workspace `merging`; nothing is written over either side, and false tells
   * the caller to stop before the push.
   *
   * Histories that share no ancestor are merged two ways when the remote holds
   * this same workspace — nothing is a change from anything, so every
   * difference is a conflict and nothing either copy has is lost. A remote
   * holding another workspace there is an `error` with
   * {@link UNRELATED_REMOTE_MESSAGE}, which says what to do instead.
   *
   * A write that lands under the commit makes the import refuse; the merge
   * commit is then dropped and the decision is taken again, so the edit is
   * committed as part of ours and never imported over.
   */
  private async mergeFetched(
    workspaceId: string,
    directory: string,
    branch: string,
    base: string | undefined,
    head: string | undefined,
    theirs: string,
  ): Promise<boolean> {
    if (head === undefined) throw new ConflictError(UNRELATED_REMOTE_MESSAGE)
    if (base === undefined) await this.assertSameWorkspaceAt(workspaceId, directory, theirs)
    const merge = { workspaceId, baseCommit: base ?? null, ourCommit: head, theirCommit: theirs, fromBase: false, picks: [] }
    const outcome = await this.computeMerge(merge, directory)
    if (outcome.result.conflicts.length > 0) {
      this.repositories.workspaceGit.startMerge(workspaceId, merge.baseCommit, head, theirs, [])
      // Waiting for picks is not a failure, so no `lastError`: that is for what stopped a resolve.
      this.repositories.workspaceGit.setState(workspaceId, "merging", null)
      return false
    }
    const imported = await this.commitMerge(workspaceId, directory, merge, outcome)
    // A write landed under the commit: the merge was dropped and the edit is
    // ours now, so decide again rather than import over it.
    if (!imported) return this.integrateFetched(workspaceId, directory, branch)
    return true
  }

  /** Refuse a remote commit that is not this same workspace's tree, with the sync-time wording. */
  private async assertSameWorkspaceAt(workspaceId: string, directory: string, rev: string): Promise<void> {
    const remote = await this.workspaceAt(directory, rev)
    if (remote?.workspaceId !== workspaceId) throw new ConflictError(UNRELATED_REMOTE_MESSAGE)
  }

  /**
   * Move the clone from `head` to the remote's tip and import that tree. False
   * when a write landed while the clone was moving: the clone is back on
   * `head`, nothing was imported, and the caller decides again.
   */
  private async fastForward(
    workspaceId: string,
    directory: string,
    remoteRef: string,
    head: string | undefined,
    requireIdle = false,
  ): Promise<boolean> {
    // Durable before the clone moves: a crash, a kill or a quit from here until
    // the import commits leaves the commit to go back to on the row.
    if (head !== undefined) this.repositories.workspaceGit.setIntegratingFrom(workspaceId, head)
    let imported: boolean
    try {
      await this.git.mergeFastForward(directory, remoteRef)
      const replaceable = head === undefined ? undefined : this.committedCount(workspaceId)
      imported = await this.importRemoteTree(workspaceId, directory, replaceable, undefined, { requireIdle })
    } catch (error) {
      // The clone moved to the remote's tip but the database kept its own
      // tree. Left there, a later cycle would serialize that tree and push a
      // revert of the remote's change, so put the clone back where it was and
      // report the import's own failure.
      await this.rollBackTo(workspaceId, directory, head)
      throw error
    }
    if (!imported && head !== undefined) {
      // Not best effort: the caller commits next, which must never happen over a moved clone.
      await this.returnTo(workspaceId, directory, head)
      return false
    }
    this.cancelAutoCommit(workspaceId)
    return true
  }

  /**
   * One merge's trees and what the merge makes of them. A merge with no
   * ancestor — `baseCommit` null — reads only the two copies, and the merge is
   * two ways. Links and submodules are settled as tree entries by
   * {@link settleTreeEntries} and kept out of the file merge, so it neither
   * writes nor deletes one.
   */
  private async computeMerge(merge: WorkspaceMerge, directory: string): Promise<MergeComputation> {
    const [[ourTree, theirTree], baseTree] = await Promise.all([
      Promise.all([
        readWorkspaceTreeAt(this.git, directory, merge.ourCommit),
        readWorkspaceTreeAt(this.git, directory, merge.theirCommit),
      ]),
      merge.baseCommit === null ? null : readWorkspaceTreeAt(this.git, directory, merge.baseCommit),
    ])
    const entries = settleTreeEntries({ base: baseTree, ours: ourTree, theirs: theirTree }, merge)
    const base = baseTree === null ? null : withoutPaths(baseTree.files, entries.paths)
    const ours = withoutPaths(ourTree.files, entries.paths)
    const theirs = withoutPaths(theirTree.files, entries.paths)
    // A tree APIWeave cannot read is never merged over: the merge reports which
    // copy and which file, rather than committing a guess.
    const unread = new Map([...(baseTree?.unread ?? []), ...ourTree.unread, ...theirTree.unread])
    const result = await this.treeWork.merge(base, ours, theirs, merge.picks)
    const commits = { base: merge.baseCommit, ours: merge.ourCommit, theirs: merge.theirCommit }
    return {
      result: { ...result, conflicts: await describeFileConflicts(this.git, directory, result.conflicts, unread, commits) },
      copies: base === null ? [ours, theirs] : [base, ours, theirs],
      entryRemovals: entries.removals,
      unread,
      held: ours,
    }
  }

  /**
   * The merge a resolve is about to finish, with `ourCommit` moved to HEAD
   * when the clone is on a commit the row has not caught up with — a resolve
   * that committed local edits and quit before writing them down. A merge is
   * between the two commits' trees, so the row has to name the one the clone
   * holds or the redo would merge from a stale "ours".
   */
  private async moveMergeToHead(workspaceId: string, merge: WorkspaceMerge, directory: string): Promise<WorkspaceMerge> {
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined || head === merge.ourCommit) return merge
    const moved: WorkspaceMerge = { ...merge, ourCommit: head }
    this.repositories.workspaceGit.startMerge(workspaceId, moved.baseCommit, moved.ourCommit, moved.theirCommit, moved.picks, moved.fromBase)
    return moved
  }

  /**
   * Finish a waiting merge: commit the edits made since it began, recompute it
   * from the row's three commits and the stored picks, and commit the result
   * as a two-parent merge. True while conflicts are still unpicked — the merge
   * stays recorded with the picks, and the workspace is `merging`.
   *
   * The loop is what keeps an import from overwriting an edit: a write that
   * lands while the merge commit is being made makes the import refuse, the
   * commit is dropped, and the next turn commits the edit and redoes the merge
   * on top of it. Its bound leaves the merge for another Resolve rather than
   * spinning on a workspace someone is typing into.
   */
  private async settleMerge(
    workspaceId: string,
    directory: string,
    request: WorkspaceGitCommitRequest,
    requireIdle: boolean,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_MERGE_ATTEMPTS; attempt++) {
      const stored = this.repositories.workspaceGit.getMerge(workspaceId)
      if (stored === undefined) throw new ConflictError(NOT_MERGING_MESSAGE)
      // Always: right after a start the write counters may not have seen the edits yet. A clean tree commits nothing.
      await this.writeAndCommit(workspaceId, directory)
      const merge = await this.moveMergeToHead(workspaceId, stored, directory)
      const computation = await this.computeMerge(merge, directory)
      if (computation.result.conflicts.length > 0) {
        this.repositories.workspaceGit.startMerge(workspaceId, merge.baseCommit, merge.ourCommit, merge.theirCommit, merge.picks, merge.fromBase)
        this.repositories.workspaceGit.setState(workspaceId, "merging", null)
        return true
      }
      if (await this.commitMerge(workspaceId, directory, merge, computation, request.message, requireIdle)) return false
    }
    this.repositories.workspaceGit.setState(workspaceId, "merging", { code: null, message: MERGE_RETRY_MESSAGE })
    return true
  }

  /**
   * Commit `computation` as the merge of `merge.theirCommit` into HEAD, write
   * its tree, and import it. False when an edit landed while the commit was
   * being made: the clone is back on `head`, the merge is not imported, and
   * the caller has to decide again with that edit committed. `subject` names
   * the commit instead of the default; the notes follow it either way.
   *
   * `integratingFrom` is written before the clone moves, so a crash here is
   * repaired at the next start; the import clears it in its own transaction.
   */
  private async commitMerge(
    workspaceId: string,
    directory: string,
    merge: WorkspaceMerge,
    computation: MergeComputation,
    subject?: string,
    requireIdle = false,
  ): Promise<boolean> {
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined) throw new ConflictError(NO_COMMIT_MESSAGE)
    this.repositories.workspaceGit.setIntegratingFrom(workspaceId, head)
    try {
      // A real two-parent commit: `-s ours` leaves the checkout to us, and
      // git records MERGE_HEAD, so `git merge --abort` is still the cancel.
      // Two copies with no ancestor need git told that the merge is meant.
      await this.git.mergeNoCommit(directory, merge.theirCommit, { allowUnrelated: merge.baseCommit === null })
      await this.writeMergedTree(directory, computation)
      await this.git.add(directory, ["."])
      const { branch, baseBranch } = this.trackedBinding(workspaceId)
      // The format's files only: a README someone typed a value for may have its line endings changed by `.gitattributes`.
      const texts = [...splitMerged(directory, computation).texts].filter(([file]) => isFormatPath(file))
      await this.assertStaged(directory, texts, merge.fromBase ? baseBranch : "the remote branch")
      const sides = merge.fromBase ? { ours: branch, theirs: baseBranch } : undefined
      await this.git.commit(directory, mergeCommitMessage(computation.result.notes, subject, sides))
      const imported = await this.importRemoteTree(workspaceId, directory, this.committedCount(workspaceId), undefined, { requireIdle })
      if (!imported) await this.returnTo(workspaceId, directory, head)
      return imported
    } catch (error) {
      await this.abortGitMerge(directory)
      await this.rollBackTo(workspaceId, directory, head)
      throw error
    }
  }

  /**
   * The merged tree over the checkout: every file the merge keeps is written
   * where the serializer would put it, and every path any of the three copies
   * held that the merge does not — a deleted record, a README one side
   * removed — goes. Files outside all three trees (`.git`, a stray download)
   * are not the merge's to touch.
   *
   * The trees come from another device, so this does not lean on the merge
   * having refused a bad path: every path written or deleted is checked with
   * {@link treeTarget} — inside the clone, and never git's own `.git` folder in
   * any spelling — before anything on disk changes, and one that fails stops
   * the merge with nothing written.
   *
   * A link or submodule the remote copy removed goes first, so a folder the
   * remote put in its place can be written. Every other one is in no copy's
   * files, so nothing here touches it: the checkout keeps the plain file git
   * wrote it as, and `git add` — under `core.symlinks=false` — keeps the
   * entry's mode and blob as our commit has them.
   */
  private async writeMergedTree(directory: string, computation: MergeComputation): Promise<void> {
    const { texts, blobs } = splitMerged(directory, computation)
    const gone = gonePaths(computation)
    const removals = [...gone].map((relative) => treeTarget(directory, relative))
    blobs.push(...caseTwins(computation, gone))
    const entryRemovals = computation.entryRemovals.map((relative) => treeTarget(directory, relative))
    for (const target of entryRemovals) await removeCheckedOutEntry(target)
    // Out of the index by name, and off the disk before anything is written: a file may be becoming a folder.
    if (gone.size > 0) await this.git.removeFromIndex(directory, [...gone])
    for (const target of removals) await rm(target, { force: true })
    await writeWorkspaceTree(directory, texts)
    for (const blob of blobs) await this.git.checkoutBlob(directory, blob)
  }

  /** `git merge --abort`, for a merge git still knows about; the reset that follows is what clears anything else. */
  private async abortGitMerge(directory: string): Promise<void> {
    try {
      await this.git.mergeAbort(directory)
    } catch (error) {
      if (!(error instanceof GitError)) throw error
      // "There is no merge to abort": the commit never started one.
    }
  }

  /** Whether the clone still holds every commit the merge is between; a two-way merge has no base to hold. */
  private async holdsCommits(directory: string, merge: WorkspaceMerge): Promise<boolean> {
    const commits = [merge.baseCommit, merge.ourCommit, merge.theirCommit].filter((rev): rev is string => rev !== null)
    const revs = await Promise.all(commits.map((rev) => this.git.revParse(directory, rev)))
    return revs.every((rev) => rev !== undefined)
  }

  /** A commit or a merge that would move HEAD while the user's merge is waiting: refuse, and keep the merge. */
  private assertNotMerging(workspaceId: string): void {
    if (this.repositories.workspaceGit.get(workspaceId)?.state === "merging") throw new ConflictError(COMMIT_WHILE_MERGING_MESSAGE)
  }

  /**
   * A failure, as the workspace's state. Not once disposed: a call the quit cut
   * off did not fail. `diverged` is still put back, because losing it would let
   * the next start merge a workspace that only the user may merge.
   */
  private recordFailure(workspaceId: string, state: WorkspaceGitState, error: unknown): void {
    if (!this.disposed || state === "diverged") this.repositories.workspaceGit.setState(workspaceId, state, describeError(error))
  }

  private get startMode(): WorkspaceGitMode {
    return this.options.startMode ?? "auto"
  }

  /** Whether the workspace's repositories announced a write its last commit did not include. */
  private uncommittedWrites(workspaceId: string): boolean {
    return this.writeCount(workspaceId) !== this.committedCount(workspaceId)
  }

  private writeCount(workspaceId: string): number {
    return this.writes.get(workspaceId) ?? 0
  }

  /** The write count the last commit holds. */
  private committedCount(workspaceId: string): number {
    return this.committedWrites.get(workspaceId) ?? 0
  }

  /**
   * Put a clone that was moved past its database back where the database
   * still is, without masking the error that called for it. A rollback that
   * fails leaves `integratingFrom` set, so the next call that would serialize
   * the workspace retries it first. An unborn local history has nothing to go
   * back to.
   */
  private async rollBackTo(workspaceId: string, directory: string, rev: string | undefined): Promise<void> {
    if (rev === undefined) {
      log.warn(`workspace ${workspaceId} has no commit to move its clone back to after a failed import`)
      return
    }
    try {
      await this.returnTo(workspaceId, directory, rev)
    } catch (error) {
      log.warn(`could not move the clone of workspace ${workspaceId} back to ${rev} after a failed import; the next cycle retries`, error)
    }
  }

  /**
   * A clone an integration moved and whose import never committed — the app
   * crashed or quit in between, or a rollback failed — goes back to the commit
   * the database holds before anything is serialized over it. Throws when
   * that fails: the caller must stop, and the next attempt retries. A clone
   * that is gone has nothing to go back; the next commit recreates it from
   * the database.
   */
  private async returnToDatabase(workspaceId: string, directory: string): Promise<void> {
    const from = this.repositories.workspaceGit.get(workspaceId)?.integratingFrom ?? null
    if (from === null) return
    if (!(await isRepository(directory))) {
      this.repositories.workspaceGit.setIntegratingFrom(workspaceId, null)
      return
    }
    log.warn(`the clone of workspace ${workspaceId} moved without its import; moving it back to ${from}`)
    await this.returnTo(workspaceId, directory, from)
  }

  /**
   * The clone back on `rev`, where the database is; the mark goes only once it
   * is there. `reset --hard` keeps what git does not track, and a merge that
   * stopped between writing its tree and staging it leaves the remote's files
   * untracked — a README the next `add` would commit as this device's change.
   * So every untracked file goes too. That loses nothing: the clone is the
   * app's own, `.git` is never touched, and the only other files ever written
   * there are the database's records, which every commit writes afresh from
   * the database before it stages anything.
   *
   * A switch that stopped halfway left the clone on the other branch, which
   * may hold commits that are nowhere else: the clone goes back to the
   * workspace's own branch first, so that is the one `rev` is put on.
   */
  private async returnTo(workspaceId: string, directory: string, rev: string): Promise<void> {
    const branch = this.repositories.workspaceGit.get(workspaceId)?.branch
    if (branch !== undefined && (await this.git.status(directory)).branch !== branch) {
      await this.git.resetHard(directory, "HEAD")
      await this.git.clean(directory, ["."])
      await this.git.checkout(directory, branch, rev)
    }
    await this.git.resetHard(directory, rev)
    await this.git.clean(directory, ["."])
    if (branch !== undefined) await this.dropNewBranch(directory, branch)
    this.repositories.workspaceGit.setIntegratingFrom(workspaceId, null)
  }

  /** Whether HEAD is already the remote branch's tip (or there is no HEAD): then there is nothing to push. */
  private async remoteHoldsHead(directory: string, branch: string): Promise<boolean> {
    const head = await this.git.revParse(directory, "HEAD")
    return head === undefined || head === (await this.git.revParse(directory, `refs/remotes/${ORIGIN}/${branch}`))
  }

  /**
   * Push, coming back with the error only for a non-fast-forward: that
   * rejection is the one a retry can settle. A permission refusal comes out as
   * {@link PushRefusedError}, the one failure that makes a workspace read-only.
   */
  private async pushOnce(workspaceId: string, directory: string, branch: string): Promise<GitNonFastForwardError | undefined> {
    const credential = await this.boundCredential(workspaceId, directory, true)
    try {
      await this.git.push(directory, ORIGIN, branch, { credential })
      return undefined
    } catch (error) {
      if (error instanceof GitNonFastForwardError) return error
      if (error instanceof GitPermissionDeniedError) throw new PushRefusedError(error)
      throw error
    }
  }

  /** The remote now holds our HEAD, so the push is what made the two agree; having sent commits, it also proves the host accepts this user again. */
  private async recordPushed(workspaceId: string, directory: string): Promise<void> {
    const head = await this.git.revParse(directory, "HEAD")
    if (head === undefined) return
    this.repositories.workspaceGit.setReadOnly(workspaceId, false)
    this.recordSynced(workspaceId, head)
    // Until the push, the remote's copy still held what this branch deleted.
    await this.dropUnheld(workspaceId, directory)
  }

  /** Where the two last agreed: the remote commit this cycle integrated or pushed, and when. */
  private recordSynced(workspaceId: string, commit: string): void {
    this.repositories.workspaceGit.recordSynced(workspaceId, commit, new Date().toISOString())
  }

  /**
   * Apply the tree the clone holds now to the database, in one transaction —
   * what a fast-forward or a discard left there. Warnings are the importer's
   * withheld-credential notes, which only an open surfaces to the user.
   *
   * `replaceable` is the write count the import may replace: with any write since,
   * it applies nothing and resolves false. Parsing the tree is the last await, so nothing
   * can land between that check and the transaction; the writes the import
   * announces are then the clone's tree, and count as committed.
   *
   * The transaction also clears `integratingFrom`: the database and the clone
   * agree again at the same instant the import commits.
   */
  private async importRemoteTree(
    workspaceId: string,
    directory: string,
    replaceable?: number,
    branch?: string,
    { requireIdle = false, alongside }: { readonly requireIdle?: boolean; readonly alongside?: (() => void) | undefined } = {},
  ): Promise<boolean> {
    const snapshot = await this.treeWork.parse(await readWorkspaceTree(directory))
    if (replaceable !== undefined && this.writeCount(workspaceId) !== replaceable) return false
    // A switch, checked again here: a run can have started since it began, and nothing awaits before the import.
    if (branch !== undefined || requireIdle) this.assertNotBusy(workspaceId)
    const { workspaces, collections, workflows, environments, presets, workspaceGit } = this.repositories
    const warnings = workspaces.transaction(() => {
      workspaceGit.restoreParked(workspaceId, recordIdsOf(snapshot))
      const applied = new WorkspaceRepoImporter(workspaces, collections, workflows, environments, presets).apply(workspaceId, snapshot)
      workspaceGit.setIntegratingFrom(workspaceId, null)
      // A switch moves the binding in the same transaction as the tree it imported.
      if (branch !== undefined) workspaceGit.openBranch(workspaceId, branch)
      // What must change exactly when this tree lands, in its transaction.
      alongside?.()
      // Any import lands the tree the merge was waiting on (or a discard's):
      // whatever a merge row said about conflicts no longer has a subject.
      workspaceGit.clearMerge(workspaceId)
      return applied
    })
    this.committedWrites.set(workspaceId, this.writes.get(workspaceId) ?? 0)
    for (const warning of warnings) log.warn(`import of workspace ${workspaceId}: ${warning}`)
    this.announceImported(workspaceId)
    await this.dropUnheld(workspaceId, directory)
    return true
  }

  /**
   * Delete for good the records set aside that no branch holds any more,
   * neither one on this device nor one last seen on the remote. An import and
   * the user's own delete only set a record aside, because whether another
   * branch still has it is git's to say; with a single branch, a record a pull
   * or a commit deleted goes here, right after. Runs, versions and secrets go
   * with the record, so nothing is deleted on doubt: not when git cannot read
   * every branch, not while the main branch is unknown or not among them, not
   * while a connected clone has fetched nothing, and never a record kept for a
   * branch out of sight ({@link WorkspaceGitRepository.listKept}), which is
   * released once a branch of the remote holds it. Never the caller's failure: what
   * is left waits for the next import or commit.
   */
  private async dropUnheld(workspaceId: string, directory: string): Promise<void> {
    const { workspaceGit } = this.repositories
    const parked = workspaceGit.listParked(workspaceId)
    const binding = workspaceGit.get(workspaceId)
    if (parked.length === 0 || binding?.baseBranchKnown !== true) return
    const base = binding.baseBranch
    try {
      const { tips, damaged } = await this.git.refTips(directory, ORIGIN)
      if (damaged || !(tips.has(`refs/heads/${base}`) || tips.has(`refs/remotes/${ORIGIN}/${base}`))) {
        log.warn(`keeping the set-aside records of workspace ${workspaceId}: not all of its branches can be read`)
        return
      }
      // Nothing fetched, as in a clone just recreated: what the remote's branches hold is not known.
      const remote = remoteTips(tips)
      if (binding.remoteUrl !== null && remote.size === 0) return
      const unheld = new Set(parked)
      await this.strikeHeld(directory, new Set(tips.values()), unheld)
      const kept = workspaceGit.listKept(workspaceId)
      const unseen = new Set(kept)
      await this.strikeHeld(directory, remote, unseen)
      workspaceGit.releaseKept(workspaceId, kept.filter((id) => !unseen.has(id)))
      for (const id of unseen) unheld.delete(id)
      workspaceGit.deleteParked(workspaceId, [...unheld])
    } catch (error) {
      log.warn(`could not tell which records of workspace ${workspaceId} its branches still hold`, error)
    }
  }

  /** Take out of `unheld` every record one of `tips` still holds. */
  private async strikeHeld(directory: string, tips: ReadonlySet<string>, unheld: Set<string>): Promise<void> {
    for (const tip of tips) {
      if (unheld.size === 0) return
      // The whole tree, not {@link FORMAT_PATHS}: a folder spelled `Workflows/` is read where the disk ignores case,
      // and a pathspec would not match it, taking its records for ones the branch does not hold.
      for (const { path: file } of await this.git.lsTree(directory, tip, ["."])) {
        const id = recordIdOfFile(file)
        if (id !== undefined) unheld.delete(id)
      }
    }
  }

  /** Tell the import observer; one that throws is logged, never the import's failure. */
  private announceImported(workspaceId: string): void {
    try {
      this.options.onImported?.(workspaceId)
    } catch (error) {
      log.error("import observer failed for workspace", workspaceId, error)
    }
  }

  /**
   * Serialize the workspace into its clone and commit what changed; undefined
   * when nothing did. Either way, the write count it serialized is recorded:
   * what arrives after that read is what {@link uncommittedWrites} reports.
   * Refused in a repository a newer APIWeave has written: this one would write
   * its own, older format over it and drop what only the newer one knows.
   */
  private async writeAndCommit(workspaceId: string, directory: string, message?: string): Promise<string | undefined> {
    if ((await this.git.revParse(directory, "HEAD")) !== undefined) await this.assertWorkspaceFormat(directory, "HEAD")
    // The count and the rows are read together, with no await between them, and
    // `serialize` copies the rows before it yields: the commit holds one
    // consistent state of the database, and a later edit stays uncommitted.
    const seen = this.writes.get(workspaceId) ?? 0
    const edited = seen !== this.committedCount(workspaceId)
    const files = await this.treeWork.serialize(this.records(workspaceId))
    await writeWorkspaceTree(directory, files)
    await this.git.add(directory, ["."])
    await this.assertStaged(directory, [...files])
    const { entries } = await this.git.status(directory)
    const subject = message?.trim() ?? ""
    const changed = entries.filter(({ path }) => !isAppWritten(path))
    const sha = changed.length === 0 ? undefined : await this.git.commit(directory, subject === "" ? describeChanges(changed) : subject)
    // Nobody asked for a commit of the app's own files alone: they are put back, and written again before the next one.
    if (changed.length === 0 && entries.length > 0) await this.git.resetHard(directory)
    this.committedWrites.set(workspaceId, seen)
    // A deletion only sets its record aside. This branch no longer holds it now, so it goes unless another one does.
    if (edited || sha !== undefined) await this.dropUnheld(workspaceId, directory)
    return sha
  }

  /**
   * Stops unless the index holds each of `files` as it was written. `git add`
   * leaves an ignored file out without a word: committed around, its edit would
   * count as kept and be overwritten by the next switch. An ignored file is
   * also taken off the disk, where `clean` would leave it for an import to
   * read back; the database still holds what it said.
   */
  private async assertStaged(directory: string, files: readonly (readonly [string, string])[], theirs?: string): Promise<void> {
    const index = await this.git.listIndex(directory)
    const staged = new Map(index.map(({ path: file, oid }) => [file, oid]))
    // Where the disk ignores case, git keeps its own spelling of a folder renamed only in case, and stores ours under it.
    const folded = (await exists(path.join(directory, ".GIT"))) ? new Map(index.map(({ path: file, oid }) => [file.toLowerCase(), oid])) : undefined
    const algorithm = index[0]?.oid.length === 64 ? "sha256" : "sha1"
    const left = files.filter(([file, text]) => (staged.get(file) ?? folded?.get(file.toLowerCase())) !== blobId(text, algorithm)).map(([file]) => file)
    const [first] = left
    if (first === undefined) return
    const rules = await this.git.ignoreRules(directory, left)
    await Promise.all([...rules.keys()].map((file) => rm(treeTarget(directory, file), { force: true })))
    const [file, rule] = [...rules][0] ?? [first, undefined]
    const others = left.length === 1 ? "" : ` (and ${left.length - 1} more)`
    throw new ValidationError(
      rule === undefined
        ? `Git did not store ${file}${others} as ${appName()} wrote it, so nothing was committed. Your edits are still in ${appName()}. ` +
            "A git attribute or filter that rewrites the file, or an assume-unchanged or skip-worktree mark on it, can cause this. Remove it, then try again."
        : `Git ignores ${file}${others}, so nothing was committed. Your edits are still in ${appName()}. ` +
            `Remove the rule "${rule.pattern}" ${await this.whereIsRule(directory, rule, theirs)}, then try again.`,
    )
  }

  /**
   * Where the user finds `rule`. One a merge brought in with the other side's
   * `.gitignore` leaves the clone when the merge is undone, so it is named on
   * that side.
   */
  private async whereIsRule(directory: string, { source, line, pattern }: GitIgnoreRule, theirs: string | undefined): Promise<string> {
    const inTree = !path.isAbsolute(source) && !source.startsWith(".git/")
    if (theirs !== undefined && inTree && !(await this.git.show(directory, "HEAD", source))?.split(/\r?\n/).includes(pattern)) {
      return `from ${source} on ${theirs}`
    }
    return `on line ${line} of ${path.resolve(directory, source)}`
  }

  /**
   * What a commit would hold, set against what HEAD holds, with nothing
   * written: the clone moved back to the database first, as every cycle does
   * before it serializes, then the database serialized exactly as a commit
   * would and the files of HEAD listed. The clone, its index and the write
   * counters are not touched. An unborn HEAD holds no files.
   */
  private async treeAgainstHead(
    workspaceId: string,
    directory: string,
    branch: string,
  ): Promise<{ readonly tree: ReadonlyMap<string, string>; readonly head: readonly GitTreeEntry[] }> {
    await this.prepareClone(workspaceId, directory, branch, {})
    const born = (await this.git.revParse(directory, "HEAD")) !== undefined
    if (born) await this.assertWorkspaceFormat(directory, "HEAD")
    const tree = await this.treeWork.serialize(this.records(workspaceId))
    const head = born ? await this.git.lsTree(directory, "HEAD", FORMAT_PATHS) : []
    return { tree, head }
  }

  /**
   * After a restart the write counters say nothing about edits made before the
   * quit — a manual workspace's wait for a commit, and so do an automatic
   * one's when its startup commit failed — so ask whether the database holds
   * any the last commit does not, and count them as writes the last commit
   * lacks. Compared in memory, writing nothing. A report, never a failure of
   * the startup.
   */
  private async seedUncommitted(workspaceId: string, directory: string, branch: string): Promise<void> {
    try {
      if (this.uncommittedWrites(workspaceId)) return
      const { tree, head } = await this.treeAgainstHead(workspaceId, directory, branch)
      if (diffTrees(tree, head).length > 0) this.writes.set(workspaceId, (this.writes.get(workspaceId) ?? 0) + 1)
    } catch (error) {
      log.warn(`could not tell whether workspace ${workspaceId} has uncommitted edits`, error)
    }
  }

  /** A cycle is starting: `syncing`, keeping a read-only workspace's refusal — the cycle's outcome may replace it, starting does not. */
  private markSyncing(workspaceId: string): void {
    this.repositories.workspaceGit.setState(workspaceId, "syncing", this.keptRefusal(workspaceId))
  }

  /** The workspace came to rest: `idle`, with `lastError` cleared but for a read-only workspace's refusal. */
  private settleIdle(workspaceId: string): void {
    if (this.repositories.workspaceGit.get(workspaceId) === undefined) return
    this.repositories.workspaceGit.setState(workspaceId, "idle", this.keptRefusal(workspaceId))
  }

  /**
   * The refusal a read-only workspace's message explains, which only a
   * successful push can clear (§3.5): that push is what proves the host
   * accepts this user again. Any other message — a failed fetch that replaced
   * it — is about one cycle, and goes when a later one succeeds.
   */
  private keptRefusal(workspaceId: string): WorkspaceGitError | null {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    return binding?.readOnly === true && binding.lastError?.code === "permission_denied" ? binding.lastError : null
  }

  private records(workspaceId: string): WorkspaceRecords {
    const { workspaces, collections, workflows, environments, presets } = this.repositories
    const workspace = workspaces.getById(workspaceId)
    if (workspace === undefined) throw new NotFoundError(`workspace ${workspaceId} not found`)
    return {
      workspace: { ...workspace, ...workspaces.getListOrder(workspaceId) },
      projects: collections.listByWorkspace(workspaceId).items,
      workflows: workflows.listByWorkspace(workspaceId, true).items,
      environments: environments.listByWorkspace(workspaceId).items,
      presets: presets.listByWorkspace(workspaceId).items,
    }
  }

  private scheduleAutoCommit(workspaceId: string): void {
    this.cancelAutoCommit(workspaceId)
    this.timers.set(workspaceId, setTimeout(() => {
      this.timers.delete(workspaceId)
      void this.autoSync(workspaceId)
    }, this.delayMs))
  }

  private cancelAutoCommit(workspaceId: string): void {
    const timer = this.timers.get(workspaceId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.timers.delete(workspaceId)
  }

  /**
   * After a merge ends — resolved, abandoned, dropped with its remote — the
   * edits it held back are no longer anyone's to commit: auto mode schedules
   * the commit their own writes could not while the workspace was `merging`.
   */
  private resumeAutoCommit(workspaceId: string): void {
    const binding = this.repositories.workspaceGit.get(workspaceId)
    if (this.disposed || binding?.mode !== "auto" || binding.state === "merging" || !this.uncommittedWrites(workspaceId)) return
    this.scheduleAutoCommit(workspaceId)
  }

  /**
   * The timer's cycle. Its failure is already the workspace's `lastError`;
   * there is no caller to throw to. A waiting merge commits nothing over it,
   * and an abandoned one still commits locally — only merging again and
   * pushing wait for Sync now.
   */
  private async autoSync(workspaceId: string): Promise<void> {
    try {
      await this.queued(workspaceId, async () => {
        // The mode can have changed, or the workspace been untracked, while this waited for the lock.
        const binding = this.repositories.workspaceGit.get(workspaceId)
        if (this.disposed || binding?.mode !== "auto" || binding.state === "merging") return
        const directory = this.cloneDir(workspaceId)
        if (binding.state === "diverged") await this.commitCycle(workspaceId, directory)
        else await this.syncCycle(workspaceId, directory, {}, !binding.readOnly)
      })
    } catch (error) {
      log.warn(`auto sync failed for workspace ${workspaceId}`, error)
    }
  }

  /** The workspace was deleted: its row went with it (ON DELETE CASCADE), and its clone goes now. */
  private forget(workspaceId: string): void {
    this.cancelAutoCommit(workspaceId)
    this.writes.delete(workspaceId)
    this.committedWrites.delete(workspaceId)
    if (!RecordIdSchema.safeParse(workspaceId).success) return
    const directory = this.cloneDir(workspaceId)
    void this.exclusive(workspaceId, () => this.removeClone(directory)).catch((error: unknown) => {
      log.warn(`could not delete the repository of deleted workspace ${workspaceId}`, error)
    })
  }

  /** The clone's newest commit, null when it has none, or undefined when git failed. */
  private async lastCommit(directory: string): Promise<WorkspaceGitCommit | null | undefined> {
    try {
      const [head] = await this.git.log(directory, { maxCount: 1 })
      return head === undefined ? null : { sha: head.sha, subject: head.subject, authorDate: head.authorDate }
    } catch (error) {
      if (error instanceof GitError) return undefined
      throw error
    }
  }

  /** Remove a directory under the clone root. A clone may go with it, so it counts as a write to the cached status facts. */
  private removeClone(directory: string): Promise<void> {
    return this.statusFacts.write(() => removeDirectory(directory))
  }

  /**
   * Compute the workspace's status and tell the observer. Announces of one
   * workspace run one at a time, in the order they were asked for, each
   * computing its status when its turn comes: a slower one can never emit
   * after a later one with the older picture, so the last status emitted is
   * the latest row's. They take no workspace lock, so one waits only for
   * another announce, never for a cycle.
   */
  private announce(workspaceId: string): Promise<WorkspaceGitStatus> {
    return enqueue(this.announceChains, workspaceId, async () => {
      const status = await this.status(workspaceId)
      try {
        this.options.onStatusChanged?.(status)
      } catch (error) {
        log.error("status observer failed for workspace", workspaceId, error)
      }
      return status
    })
  }

  /**
   * {@link queued}, for what someone asked for: a branch list refresh ahead of
   * it is stopped, so a slow or silent host does not hold it up. The app's own
   * background work and the list itself use {@link queued}, and leave it be.
   */
  private exclusive<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
    this.cancelRefresh(workspaceId)
    return this.queued(workspaceId, work)
  }

  /** Run `work` after everything already queued for the workspace, and before anything queued after it. */
  private queued<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
    return enqueue(this.locks, workspaceId, work)
  }

  /**
   * Runs `work` under the workspace's lock with its tracked binding, after
   * stopping auto mode, for a call that rewrites the clone. A workspace with no
   * remote is refused with `notConnected` before anything is touched.
   */
  private async exclusiveConnected<T>(
    workspaceId: string,
    notConnected: string,
    work: (binding: WorkspaceGitBinding, directory: string) => Promise<T>,
  ): Promise<T> {
    const directory = this.cloneDir(workspaceId)
    this.cancelAutoCommit(workspaceId)
    return this.exclusive(workspaceId, async () => {
      const binding = this.trackedBinding(workspaceId)
      if (binding.remoteUrl === null) throw new ConflictError(notConnected)
      return work(binding, directory)
    })
  }

  /** The workspace's clone. The id becomes a path, so it must be an id and nothing path-like. */
  private cloneDir(workspaceId: string): string {
    if (!RecordIdSchema.safeParse(workspaceId).success) throw new ValidationError(`'${workspaceId}' is not a workspace id`)
    return path.join(this.options.cloneRoot, workspaceId)
  }
}

/**
 * A push the host refused for this user: what makes a workspace read-only
 * (§3.5). The same refusal from a fetch is an ordinary error — it says the
 * remote cannot be read, not that it cannot be written.
 */
class PushRefusedError extends Error {
  readonly refusal: GitPermissionDeniedError

  constructor(refusal: GitPermissionDeniedError) {
    super(refusal.message)
    this.name = new.target.name
    this.refusal = refusal
  }
}

/** A branch as a deletion warning saw it: its name and the commit of each copy. */
function judgementOf(name: string, local: string | undefined, remote: string | undefined): string {
  return createHash("sha256").update(`${name}\0${local ?? ""}\0${remote ?? ""}`).digest("hex")
}

/** The merged files as texts to write and blobs to check out; a blob the checkout already holds is neither. */
function splitMerged(directory: string, { result, unread, held }: MergeComputation): { readonly texts: Map<string, string>; readonly blobs: GitTreeListing[] } {
  const texts = new Map<string, string>()
  const blobs: GitTreeListing[] = []
  for (const [relative, content] of result.files) {
    // A value the user typed for a whole file is its text; everything else unread is a reference.
    const entry = isFormatPath(relative) ? undefined : unread.get(content)
    if (entry === undefined) texts.set(relative, content)
    else if (held.get(relative) !== content) {
      treeTarget(directory, relative)
      blobs.push({ ...entry, path: relative })
    }
  }
  return { texts, blobs }
}

/** Every path some copy holds and the merge does not. */
function gonePaths({ result, copies }: MergeComputation): Set<string> {
  const gone = new Set<string>()
  for (const copy of copies) {
    for (const relative of copy.keys()) if (!result.files.has(relative)) gone.add(relative)
  }
  return gone
}

/**
 * The kept blobs to write again. Where the disk ignores letter case, removing
 * `logo.png` takes a kept `Logo.png` with it.
 */
function caseTwins({ result, unread, held }: MergeComputation, gone: ReadonlySet<string>): GitTreeListing[] {
  const goneNames = new Set([...gone].map((relative) => relative.toLowerCase()))
  return [...result.files].flatMap(([relative, content]) => {
    const entry = unread.get(content)
    const kept = entry !== undefined && held.get(relative) === content && goneNames.has(relative.toLowerCase())
    return kept ? [{ ...entry, path: relative }] : []
  })
}

/**
 * Run `work` after everything already queued under `key`, and before anything
 * queued after it. `queues` holds each key's tail, which never rejects, and
 * drops it once nothing follows.
 */
function enqueue<T>(queues: Map<string, Promise<void>>, key: string, work: () => Promise<T>): Promise<T> {
  const result = (queues.get(key) ?? Promise.resolve()).then(work)
  const tail = result.then(() => undefined, () => undefined)
  queues.set(key, tail)
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })
  return result
}

/** What an untracked workspace reports: the defaults a track would start from. */
function untrackedStatus(workspaceId: string): WorkspaceGitStatus {
  return {
    workspaceId,
    tracked: false,
    mode: "auto",
    remoteUrl: null,
    branch: "main",
    baseBranch: "main",
    account: null,
    state: "idle",
    lastError: null,
    readOnly: false,
    incoming: 0,
    outgoing: 0,
    uncommitted: false,
    lastSyncedAt: null,
    lastCommit: null,
    unrelatedHistory: false,
  }
}

/** The branch that rules out a new local one called `branch`: strictly among this device's, less so among the remote's. */
function newNameClash(branch: string, branches: readonly WorkspaceBranch[]): string | undefined {
  const names = (local: boolean): string[] => branches.filter((other) => other.local === local).map(({ name }) => name)
  return clashingRefName(branch, names(true)) ?? clashingRemoteName(branch, names(false))
}

/** A name for a new branch, refused in the user's words rather than git's. */
function assertNewBranchName(branch: string): void {
  try {
    assertRefName(branch)
  } catch (error) {
    if (!(error instanceof GitInvalidArgumentError)) throw error
    throw new ValidationError(invalidBranchMessage(branch))
  }
  // Valid ref names that `git branch` refuses, or that would pass for something else: a full ref, and a name with
  // characters that cannot be seen or that reorder what is around them.
  if (branch === "HEAD" || branch.startsWith("refs/") || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(branch)) {
    throw new ValidationError(invalidBranchMessage(branch))
  }
}

/** Refuses once another branch than the one an agent saw is open; the user's own calls are not checked. */
function assertOpen({ branch }: WorkspaceGitBinding, agent: AgentGitCall | undefined): void {
  if (agent === undefined || branch === agent.expected) return
  throw new ConflictError(
    `${JSON.stringify(branch)} was opened while this ran, so nothing was changed. Call branches_use with the branch your task belongs on, then retry.`,
  )
}

function pushUnknownMessage(baseBranch: string): string {
  return `The remote did not confirm the push within ${AGENT_PUSH_WAIT_MS / 1000} seconds, so the merge may or may not have reached ${baseBranch}. Call branches_merge again: it finishes a merge that got there, and merges otherwise. If this happens again, ask the user to merge in ${appName()}.`
}

/** The ids of every record a snapshot holds. */
function recordIdsOf(snapshot: WorkspaceSnapshot): string[] {
  return [
    ...snapshot.projects.map((project) => project.projectId),
    ...snapshot.workflows.map((workflow) => workflow.workflowId),
    ...snapshot.environments.map((environment) => environment.environmentId),
    ...snapshot.presets.map((preset) => preset.presetId),
  ]
}

function refuse(code: GitBranchRefusalCode, message: string, details?: string): GitBranchRefusal {
  return details === undefined ? { ok: false, code, message } : { ok: false, code, message, details }
}

/** Without accounts no `gh` or `glab` is ever asked, so signing in would change nothing. */
function unknownPullRequestHost(hasAccounts: boolean): GitBranchRefusal {
  const how = hasAccounts ? "Sign in to it with gh or glab, or open the page yourself." : "Open the page yourself."
  return refuse("unknown_host", `${appName()} does not know this host's pull request page. ${how}`)
}

/** A push the host turned down, as a refusal the caller can act on; anything else is thrown as it is. */
function pushRefusal(error: unknown, branch: string, advice = ""): GitBranchRefusal {
  if (error instanceof GitPermissionDeniedError) {
    return refuse("push_refused", `The remote does not allow this push to ${branch}.${advice}`, error.message)
  }
  if (error instanceof GitNonFastForwardError || (error instanceof GitCommandError && /stale info|\[rejected\]/i.test(error.details.stderr))) {
    return refuse("remote_moved", `${branch} changed on the remote while this ran. Try again.`, error.message)
  }
  if (error instanceof GitCommandError && /\[remote rejected\]/i.test(error.details.stderr)) {
    return refuse("push_refused", `The remote refused this push to ${branch}.${advice}`, error.message)
  }
  throw error
}

/** A failure the caller can act on, as a refusal; anything else is thrown as it is. */
function failureRefusal(error: unknown): GitBranchRefusal {
  if (error instanceof WorkspaceBusyError) return refuse("busy", error.message)
  if (error instanceof GitNetworkError || error instanceof GitTimeoutError) return refuse("offline", OFFLINE_MESSAGE, error.message)
  if (error instanceof GitIdentityMissingError) return refuse("author_needed", AUTHOR_NEEDED_MESSAGE, error.message)
  throw error
}

/** Why a sync left the open branch unpushed, as the cycle recorded it. */
function pushFailure(failure: WorkspaceGitError | null, branch: string): GitBranchRefusal {
  if (failure?.code === "network_error" || failure?.code === "timeout") return refuse("offline", OFFLINE_MESSAGE, failure.message)
  if (failure?.code === "identity_missing") return refuse("author_needed", AUTHOR_NEEDED_MESSAGE, failure.message)
  return refuse("push_failed", `${branch} could not be pushed.`, failure?.message)
}

function notTracked(workspaceId: string): NotFoundError {
  return new NotFoundError(`workspace ${workspaceId} has no version history; track it first`)
}

function otherRemoteMessage(name: string): string {
  return `This repository holds the workspace "${name}", which is already here and not connected to it.`
}

/** The repository's own name, as its address ends: `tests` of `git@host:team/tests.git`. */
function repositoryName(url: string): string {
  return url.replace(/[/\\]+$/, "").replace(/\.git$/i, "").split(/[/\\:]/).pop() || "workspace"
}

function openMarker(directory: string): string {
  return path.join(directory, ".git", OPEN_MARKER)
}

async function isRepository(directory: string): Promise<boolean> {
  try {
    return (await stat(path.join(directory, ".git"))).isDirectory()
  } catch {
    return false
  }
}

/** git marks its objects read-only, and Windows can briefly hold a file git just closed: `rm` handles the first and retries the second. */
function removeDirectory(directory: string): Promise<void> {
  return rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** A pick's record and place as one key: what a listed conflict and a value pick are matched on. */
function pickPlaceOf(recordId: string, path: string): string {
  return JSON.stringify([recordId, path])
}

/** Refuse a value of the user's own that no workspace file may hold, in a sentence the dialog can show. */
function assertMergeValueFits(pick: GitMergeValuePick, kind: GitMergeConflict["kind"]): void {
  const bytes = Buffer.byteLength(JSON.stringify(pick.value), "utf8")
  if (bytes > MAX_MERGE_VALUE_BYTES) {
    throw new ValidationError(`That value is ${bytes} bytes, and one merge decision may carry at most ${MAX_MERGE_VALUE_BYTES}. Keep one copy instead, or shorten it.`)
  }
  try {
    assertNoSecretValues(pick.value)
  } catch {
    throw new ValidationError("That value holds secret storage (ciphertext or another vault field), which no workspace file may. Keep one copy instead.")
  }
  if (kind === "file") {
    if (typeof pick.value !== "string") throw new ValidationError(`That value is not text, and the conflict in ${pick.recordId} is on a whole file: give the file's text, or keep one copy.`)
    return
  }
  if (pick.path === "") assertWholeRecordIdFits(pick, kind)
}

/** A whole record is written where the record it replaces is: one that renames itself would land under another id's file. */
function assertWholeRecordIdFits(pick: GitMergeValuePick, kind: Exclude<GitMergeConflict["kind"], "file">): void {
  const written = canonicalizeRecord(kind, pick.value)
  if (!("document" in written)) return
  const id = recordIdOf(kind, written.document)
  if (id !== pick.recordId) {
    throw new ValidationError(`That value is ${kind} ${id}, not ${pick.recordId}: a whole-record value must keep the record's own id.`)
  }
}

/** The subject an auto commit gets: the one file it changed, or how many. */
function describeChanges(entries: readonly GitStatusEntry[]): string {
  const [only] = entries
  return entries.length === 1 && only !== undefined ? `Update ${only.path}` : `Update ${entries.length} files`
}

/** Text as the JSON it holds, or undefined when it is not JSON. */
function parseJsonValue(text: string): JsonValue | undefined {
  try {
    return JSON.parse(text) as JsonValue
  } catch {
    return undefined
  }
}

/**
 * The merge commit's message. Its subject says what happened; the body names
 * what the merge settled by itself — positions both copies moved, a dropped
 * edge — so the user can see why the result is not either copy.
 */
function mergeCommitMessage(notes: readonly GitMergeNote[], named?: string, sides?: { readonly ours: string; readonly theirs: string }): string {
  const subject = named?.trim() || "Merge the remote's changes"
  if (notes.length === 0) return subject
  return [subject, "", "Settled by the merge:", ...notes.map((note) => `- ${describeMergeNote(note, sides)}`)].join("\n")
}

/**
 * The failures that say only that the remote could not be reached or read —
 * what a later good fetch proves over. A push can fail these ways too; its
 * commits then still show as outgoing, and the next push retries them.
 */
const REACH_FAILURES: ReadonlySet<GitErrorCode> = new Set<GitErrorCode>([
  "network_error",
  "auth_failed",
  "account_unavailable",
  "timeout",
  "permission_denied",
  "git_not_installed",
])

/** An `https://` URL's authority — host, and port when it has one — as git hands it to a credential helper. The URL never carries user info. */
const HTTPS_AUTHORITY = /^https:\/\/([^/]+)/i

const SCP_LIKE = /^[^@\s/]+@([^:/\s]+):/
const SSH_URL = /^ssh:\/\//i

/**
 * A host and port as an HTTPS account and remote are compared by: lower
 * case, and `:443` — HTTPS's own port — the same as none. `github.com:8443`
 * is another server, not `github.com`.
 */
function authorityOf(host: string): string {
  return host.toLowerCase().replace(/:443$/, "")
}

/**
 * A remote URL as host and repository path, so the https, ssh:// and scp-like
 * spellings of one repository compare equal. Undefined for a URL that is not a
 * host remote (a `file://` one), which has no other spelling to match.
 */
// fallow-ignore-next-line complexity -- every branch is one spelling of a remote URL; the CRAP estimate is a coverage artifact, and git_sync_open.test.ts's duplicate table covers https, ssh://, scp and case variants.
function remoteIdentity(url: string): string | undefined {
  const trimmed = url.trim().replace(/\/+$/, "")
  if (trimmed === "") return undefined
  // The scp-like form first: `github.com:acme/tests` also parses as a URL whose "scheme" is `github.com:`.
  // A drive letter (`C:\…`, `C:/…`) is a local path, as git reads it too.
  if (!trimmed.includes("://")) {
    if (/^[a-z]:[\\/]/i.test(trimmed)) return undefined
    const scpLike = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(trimmed)
    return scpLike === null ? undefined : `${scpLike[1]!.toLowerCase()}/${repositoryPath(scpLike[2]!)}`
  }
  if (!URL.canParse(trimmed)) return undefined
  const { protocol, hostname, port, pathname } = new URL(trimmed)
  // `https:` drops `:443` itself; `ssh:` is not a special scheme to URL, so `:22` is dropped here.
  if (protocol === "https:") return `${authorityOf(port === "" ? hostname : `${hostname}:${port}`)}/${repositoryPath(pathname)}`
  if (protocol === "ssh:") return `${(port === "" || port === "22" ? hostname : `${hostname}:${port}`).toLowerCase()}/${repositoryPath(pathname)}`
  return undefined
}

/** A repository's path as the host names it: no leading or trailing slash, no `.git`, in one case. */
function repositoryPath(pathname: string): string {
  return pathname.replace(/^\/+/, "").replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase()
}

/** A remote URL as scheme and host (and port) only — `ssh://github.com`, `https://gitlab.com:8443` — for a message that must not repeat a whole URL. */
function describeRemote(url: string): string {
  const scpLike = SCP_LIKE.exec(url)?.[1]
  if (scpLike !== undefined) return `ssh://${scpLike.toLowerCase()}`
  if (!URL.canParse(url)) return "a local path"
  const { protocol, host } = new URL(url)
  return host === "" ? "a local path" : `${protocol}//${host.toLowerCase()}`
}

/**
 * An account signs in over HTTPS to one host, so it is bound to an
 * `https://` remote on that host and nothing else: an SSH remote signs in
 * with the user's SSH key whichever account is named, a local one needs no
 * sign-in, and an HTTPS remote elsewhere would be offered a token it is not
 * for. A URL with `=` is refused too: it cannot key the per-call reset of
 * URL-scoped settings (`credentialConfigArgs`).
 */
function assertAccountFitsRemote(remoteUrl: string, account: GitAccountRef | null): void {
  if (account === null) return
  const authority = HTTPS_AUTHORITY.exec(remoteUrl)?.[1]
  if (authority === undefined) {
    throw new ValidationError(
      SSH_URL.test(remoteUrl) || SCP_LIKE.test(remoteUrl)
        ? `SSH remotes sign in with your SSH key, not an account. Connect without ${account.login}, or use the repository's https:// URL.`
        : `This remote is not on a git host, so it needs no account. Connect it without ${account.login}.`,
    )
  }
  const host = authorityOf(authority)
  if (host !== authorityOf(account.host)) {
    throw new ValidationError(`${account.login} signs in to ${account.host}, but this remote is on ${host}. Choose an account on ${host}, or none.`)
  }
  if (remoteUrl.includes("=")) throw new ValidationError(`${appName()} cannot sign in as ${account.login} to a remote URL with '=' in it. Connect without an account.`)
}

function isReachFailure(error: WorkspaceGitError): boolean {
  return error.code !== null && REACH_FAILURES.has(error.code)
}

function describeError(error: unknown): WorkspaceGitError {
  return {
    code: error instanceof GitError ? error.code : null,
    message: error instanceof Error ? error.message : String(error),
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}
