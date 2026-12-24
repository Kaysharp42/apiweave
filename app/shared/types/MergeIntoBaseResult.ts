import type { GitBranchRefusal } from "./GitBranchRefusal"
import type { WorkspaceGitStatus } from "./WorkspaceGitStatus"

/** The main branch holds the merge (and the remote does, when there is one). */
export interface MergedIntoBase {
  readonly ok: true
  readonly status: WorkspaceGitStatus
  /** The main branch is now the open one; false when it could not be switched to, and `notice` says why. */
  readonly opened: boolean
  /** The merged branch was deleted, here and on the remote. */
  readonly deleted: boolean
  /**
   * What did not happen after the merge, ready to show: the switch, the delete,
   * or an edit made while it ran, which stays on the branch. Null when all did.
   */
  readonly notice: string | null
}

export type MergeIntoBaseResult = MergedIntoBase | GitBranchRefusal
