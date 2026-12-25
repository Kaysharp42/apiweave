// fallow-ignore-file code-duplication -- a bridge interface is a list of parallel one-line method signatures; the run is the interface's shape, not shared behaviour to extract.
import type { AgentAtWork } from "./AgentAtWork"
import type { AgentBranchChange } from "./AgentBranchChange"
import type { CodeFolder } from "./CodeFolder"
import type { CodePullRequest } from "./CodePullRequest"
import type { BranchReviewResult } from "./BranchReviewResult"
import type { BranchStatusResult } from "./BranchStatusResult"
import type { GitAccountList } from "./GitAccountList"
import type { MergeIntoBaseRequest } from "./MergeIntoBaseRequest"
import type { MergeIntoBaseResult } from "./MergeIntoBaseResult"
import type { PullRequestPageResult } from "./PullRequestPageResult"
import type { GitAccountRef } from "./GitAccountRef"
import type { GitBranchList } from "./GitBranchList"
import type { GitCreatedRepository } from "./GitCreatedRepository"
import type { GitCreateRepositoryRequest } from "./GitCreateRepositoryRequest"
import type { GitProvider } from "./GitProvider"
import type { GitRepositoryList } from "./GitRepositoryList"
import type { GitRepositoryOwnerList } from "./GitRepositoryOwnerList"
import type { GitSignInPrompt } from "./GitSignInPrompt"
import type { GitUntrackLoss } from "./GitUntrackLoss"
import type { OpenWorkspaceFromGitResult } from "./OpenWorkspaceFromGitResult"
import type { GitMergePick } from "./GitMergePick"
import type { GitMergeState } from "./GitMergeState"
import type { MergeRecordCommits } from "./MergeRecordCommits"
import type { WorkspaceBranch } from "./WorkspaceBranch"
import type { WorkspaceGitCommitRequest } from "./WorkspaceGitCommitRequest"
import type { WorkspaceGitMode } from "./WorkspaceGitMode"
import type { WorkspaceGitStatus } from "./WorkspaceGitStatus"
import type { WorkspacePendingChange } from "./WorkspacePendingChange"

/**
 * The `window.__APIWEAVE_GIT__` contract: a workspace's version history.
 * Off the IPC router, so no local agent can reach it over MCP — git writes
 * files and, once a remote is connected, decides where the workspace is pushed.
 * Every call that changes a workspace resolves to its status after it; the
 * read-only `statusAll`, `pendingChanges`, `mergeState`, `listRemoteBranches`
 * and `listBranches` return what they read.
 */
export interface GitBridge {
  readonly status: (workspaceId: string) => Promise<WorkspaceGitStatus>
  /**
   * Every tracked workspace's status, for the switcher's icon on each row; an
   * untracked workspace is not in the list. Read-only: nothing is committed or
   * fetched.
   */
  readonly statusAll: () => Promise<readonly WorkspaceGitStatus[]>
  /** Like `syncNow`, a missing author resolves: the workspace is tracked, and its status asks for one. */
  readonly track: (workspaceId: string) => Promise<WorkspaceGitStatus>
  /** What `untrack` would delete that only another branch can bring back, to be shown and confirmed; null when nothing. */
  readonly untrackLoss: (workspaceId: string) => Promise<GitUntrackLoss | null>
  /**
   * Delete the workspace's repository and stop tracking it. With records only
   * another branch holds, rejects unless `confirm` is `untrackLoss`'s for the
   * ones there are now.
   */
  readonly untrack: (workspaceId: string, confirm?: string) => Promise<WorkspaceGitStatus>
  readonly setMode: (workspaceId: string, mode: WorkspaceGitMode) => Promise<WorkspaceGitStatus>
  /**
   * Commit what changed and, with a remote, fetch, integrate and push. Resolves
   * to the status the cycle left behind: a missing author, a divergence, a
   * refused push, every other git failure and a remote tree that does not
   * import are that status's `state` and `lastError`, not a rejection. It
   * rejects for an id that is not a workspace id, an untracked workspace, and
   * an unexpected failure. The retry that names an author passes
   * `request.identity`.
   */
  readonly syncNow: (workspaceId: string, request?: WorkspaceGitCommitRequest) => Promise<WorkspaceGitStatus>
  /**
   * What the next commit would add, change or delete, as records with their
   * names. Rejects for an untracked workspace. Read-only for the workspace's
   * history: nothing is committed, and the status does not change.
   */
  readonly pendingChanges: (workspaceId: string) => Promise<readonly WorkspacePendingChange[]>
  /**
   * The waiting merge in one read: every conflict it has (computed with no
   * picks, so the list does not shrink as decisions are made), the decisions
   * stored so far, and what the merge settles by itself with `picks` (the
   * stored set when none are given). Empty when the workspace is not merging.
   * Rejects for an untracked workspace or one whose clone cannot be read.
   */
  readonly mergeState: (workspaceId: string, picks?: readonly GitMergePick[]) => Promise<GitMergeState>
  /**
   * Store decisions without finishing the merge, so closing the view loses
   * nothing. Checked as a resolve's picks are: a value that names no conflict
   * is dropped, a secret or oversized one is refused. Resolves to the merge as
   * it now stands. Rejects for a workspace that is not merging.
   */
  readonly saveMergePicks: (workspaceId: string, picks: readonly GitMergePick[]) => Promise<GitMergeState>
  /**
   * The commit each side last made to each conflicted record or file, from
   * `git log -1 <rev> -- <path>` — who wrote each copy, for the picker. A record
   * a side does not hold has no commit there. Read-only, and display only:
   * nothing is committed or moved. Rejects for an untracked workspace or one
   * that is not merging.
   */
  readonly mergeRecordCommits: (
    workspaceId: string,
    recordIds: readonly string[],
  ) => Promise<readonly MergeRecordCommits[]>
  /**
   * Settle conflicts with picks and, when none are left, commit the merge,
   * import it and push. Resolves to the status afterwards — still `merging`
   * when conflicts remain, which is not an error. Resolves, rather than
   * rejects, for a refused push and every other classified failure; it rejects
   * only for an untracked workspace, one that is not merging, a pick that is
   * not a pick, and an unexpected failure.
   */
  readonly resolveMerge: (
    workspaceId: string,
    picks: readonly GitMergePick[],
    request?: WorkspaceGitCommitRequest,
  ) => Promise<WorkspaceGitStatus>
  /**
   * Give up on the merge: abort it, put the clone back on this device's own
   * commits, import nothing and leave the workspace `diverged`. Every local
   * commit stays.
   */
  readonly abandonMerge: (workspaceId: string) => Promise<WorkspaceGitStatus>
  readonly onStatusChanged: (callback: (status: WorkspaceGitStatus) => void) => () => void
  /**
   * Bind the workspace to a remote: a repository with no branches receives its
   * history, one that already holds this workspace's history is joined as it
   * is, and anything else is refused. Rejects, and leaves the workspace unbound, when
   * the URL is not an accepted form or the remote cannot be reached.
   * `account` is the `gh`/`glab` account to reach it as, from `listAccounts`;
   * null or absent, the user's own credential helper or SSH key. An account
   * on another host than the remote's is refused.
   * `branch` names the remote branch to track; absent, the branch the
   * workspace's history is on. Choosing another puts the local history on a
   * branch of that name, so an empty repository receives it there.
   */
  readonly connectRemote: (workspaceId: string, url: string, account?: GitAccountRef | null, branch?: string) => Promise<WorkspaceGitStatus>
  /**
   * Reach the connected remote as another account, or with null as the user's
   * own credentials. Nothing is fetched: the next sync is the first call made
   * as it. Rejects for a workspace with no remote, or an account on another host.
   */
  readonly setAccount: (workspaceId: string, account: GitAccountRef | null) => Promise<WorkspaceGitStatus>
  /** Remove the connection. Every local commit stays; nothing on the remote is touched. */
  readonly disconnectRemote: (workspaceId: string) => Promise<WorkspaceGitStatus>
  /**
   * Reset the workspace to the remote's branch and re-import it, throwing away
   * every local commit and uncommitted change. The remote is fetched first.
   * Rejects when the workspace has no remote, the remote has no branch for it
   * yet, the fetch fails, or the remote's tree does not import — in the last
   * case the workspace is left as it was.
   */
  readonly discardLocalChanges: (workspaceId: string) => Promise<WorkspaceGitStatus>
  /**
   * Clone the repository at `url`, on `branch` when one is named (else its
   * default), and open the workspace it holds, tracked in auto mode and bound
   * to that remote and branch. Resolves `duplicate`, creating nothing, when the
   * repository's workspace is already in this app; `opened` carries the
   * import's warnings for the caller to show before switching. Rejects, and
   * leaves nothing behind, when the URL is not an accepted form, the repository
   * cannot be reached or has no such branch, or it is not an APIWeave workspace.
   * `account`, as for `connectRemote`, is what the clone and every later sync
   * reach the remote as.
   */
  readonly openFromGit: (url: string, account?: GitAccountRef | null, branch?: string) => Promise<OpenWorkspaceFromGitResult>
  /**
   * The branches the repository at `url` has, and the one its HEAD names, asked
   * of the remote before any clone. `account` reaches it as that account; null
   * or absent, the user's own credential helper or SSH key.
   */
  readonly listRemoteBranches: (url: string, account?: GitAccountRef | null) => Promise<GitBranchList>
  /**
   * The branches this tracked workspace can switch to, the open one included:
   * its own, and the remote's as last seen. With `refresh` the remote is asked
   * first; one that cannot be reached leaves the list as last seen, and is not
   * an error. Read-only: nothing is committed or switched.
   */
  readonly listBranches: (workspaceId: string, refresh?: boolean) => Promise<readonly WorkspaceBranch[]>
  /**
   * Open another branch of the workspace. Edits are committed to the branch
   * being left and its unpushed commits stay there; what the other branch
   * lacks is set aside until it is opened again. Refused while a merge waits,
   * while a run or a recording is in progress, and for a branch that holds
   * another workspace. A switch that fails leaves the workspace where it was.
   * Resolves to the status after the switch.
   */
  readonly switchBranch: (workspaceId: string, branch: string) => Promise<WorkspaceGitStatus>
  /**
   * Start a branch and open it. From the open branch, the default, every
   * record stays as it is and uncommitted edits move to the new branch. From
   * another one it is a `switchBranch` to where that one is now, with the same
   * refusals. Rejects for a name that is taken or that git does not accept.
   */
  readonly createBranch: (workspaceId: string, branch: string, from?: string) => Promise<WorkspaceGitStatus>
  /**
   * The open branch against the main branch: what it changes, each changed
   * workflow's last run on this branch, secrets it needs, and whether it can
   * be merged. With `refresh` the remote is asked first. Read-only.
   */
  readonly branchReview: (workspaceId: string, refresh?: boolean) => Promise<BranchReviewResult>
  /**
   * Merge the main branch into the open one. With conflicts the status is
   * `merging`, settled through `mergeState` (whose `fromBranch` names the other
   * side), `resolveMerge` and `abandonMerge`, which leaves the branch as it was.
   */
  readonly updateFromBase: (workspaceId: string, request?: WorkspaceGitCommitRequest) => Promise<BranchStatusResult>
  /**
   * Merge the open branch into the main branch, push, and open the main branch,
   * if it still holds what was reviewed. A refused push leaves everything as it
   * was; asking again finishes a merge that reached the main branch.
   */
  readonly mergeIntoBase: (workspaceId: string, request: MergeIntoBaseRequest) => Promise<MergeIntoBaseResult>
  /**
   * Delete a branch here and on the remote. One holding work the main branch
   * lacks is refused with `confirm`, which the confirming call sends back.
   */
  readonly deleteBranch: (workspaceId: string, name: string, options?: { readonly confirm?: string }) => Promise<BranchStatusResult>
  /** Push the open branch and open the host's new pull request page for it in the browser. */
  readonly pullRequestPage: (workspaceId: string, request?: WorkspaceGitCommitRequest) => Promise<PullRequestPageResult>
  /** The agent that lately changed or ran something on the open branch and is still connected, or null. */
  readonly agentAtWork: (workspaceId: string) => Promise<AgentAtWork | null>
  /** An agent opened another branch. Pushed to the window only. */
  readonly onAgentBranch: (callback: (change: AgentBranchChange) => void) => () => void
  /**
   * Main asks the window to save its unsaved canvas edits of a workspace before
   * an agent switches or merges its branch; the handler answers true when
   * nothing is left unsaved, and holds its saves until {@link onEditsSettleEnded}.
   * One merge asks several times, one after another.
   */
  readonly onEditsSettleRequested: (handler: (workspaceId: string) => Promise<boolean>) => () => void
  /**
   * Sent exactly once after every request, when the switch has succeeded, failed
   * or been refused, or the answer was false or too late. The window's data
   * refresh events for a successful switch come before it.
   */
  readonly onEditsSettleEnded: (callback: (workspaceId: string) => void) => () => void
  /**
   * Every account `gh` and `glab` are signed in to, and whether each tool is
   * installed. A missing tool lists no accounts rather than rejecting. No
   * token ever crosses this bridge: the tools keep them.
   */
  readonly listAccounts: () => Promise<GitAccountList>
  /**
   * Sign in to `host` with `gh` or `glab`, in the browser: main runs the tool,
   * pushes its one-time code through `onSignInPrompt`, opens the host's page,
   * and resolves with the account once the code has been entered there. One
   * at a time. Rejects with the tool's reason, and when cancelled. gh makes
   * the new account its active one on the host, as `gh auth login` does in a
   * terminal; glab replaces the one account it keeps for the host. Neither
   * changes git's configuration.
   */
  readonly signIn: (provider: GitProvider, host: string) => Promise<GitAccountRef>
  /** Stop the sign-in in progress: its tool is killed, and `signIn` rejects. */
  readonly cancelSignIn: () => Promise<void>
  /** Open the sign-in in progress's page in the browser again. Only main's own copy of it is opened. */
  readonly openSignInPage: () => Promise<void>
  readonly onSignInPrompt: (callback: (prompt: GitSignInPrompt) => void) => () => void
  /**
   * Where `account` can create a repository: itself, and its GitHub
   * organizations or the GitLab groups where it is at least a Developer.
   * Rejects when its tool cannot hand over the account.
   */
  readonly listOwners: (account: GitAccountRef) => Promise<GitRepositoryOwnerList>
  /**
   * Create an empty, `apiweave-workspace`-tagged repository as `account`.
   * Rejects, naming it, for a repository that already exists — it is never
   * adopted — and with the host's reason for any other refusal. Nothing it
   * created is ever deleted; connecting to it is the caller's next call.
   */
  readonly createRepository: (account: GitAccountRef, request: GitCreateRepositoryRequest) => Promise<GitCreatedRepository>
  /**
   * The repositories `account` can reach, none archived, most recently active
   * first; `workspace` marks the ones that hold a workspace or were created
   * for one. What could not be listed, and a list cut at its cap, are each a
   * line in `problems`. Rejects when the account's tool cannot hand it over.
   */
  readonly listRepositories: (account: GitAccountRef) => Promise<GitRepositoryList>
  /**
   * The repositories of `account` that hold a
   * workspace not already here: non-empty, and not the remote of a workspace
   * in this app. Nothing is cloned; each is opened with `openFromGit`.
   * `problems` is `listRepositories`'.
   */
  readonly listTaggedWorkspaces: (account: GitAccountRef) => Promise<GitRepositoryList>
  /** The folder of the user's code the workspace follows, and what it has checked out; null when none is linked. */
  readonly codeFolder: (workspaceId: string) => Promise<CodeFolder | null>
  /** Link a folder picked in the OS dialog, on this computer only. Null when the dialog is cancelled. */
  readonly chooseCodeFolder: (workspaceId: string) => Promise<CodeFolder | null>
  readonly clearCodeFolder: (workspaceId: string) => Promise<void>
  /**
   * The newest pull request of the code branch named like the open branch, or
   * null: for no folder, the main branch open, no account, offline or none.
   * Its `url` is an https page, to open as any external link.
   */
  readonly codePullRequest: (workspaceId: string) => Promise<CodePullRequest | null>
}
