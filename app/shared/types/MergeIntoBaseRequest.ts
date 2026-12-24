import type { GitIdentity } from "./GitIdentity"

export interface MergeIntoBaseRequest {
  /** Delete the merged branch, here and on the remote. */
  readonly deleteBranch: boolean
  /** `BranchReview.fingerprint` of the content the user reviewed. */
  readonly fingerprint: string
  /** The author to write into the workspace's repository first, after `author_needed`. */
  readonly identity?: GitIdentity | undefined
}
