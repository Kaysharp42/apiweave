import type { BranchReviewChange } from "./BranchReviewChange"
import type { BranchReviewFile } from "./BranchReviewFile"
import type { BranchReviewSecret } from "./BranchReviewSecret"

/** The open branch set against the main branch, as last fetched. */
export interface BranchReview {
  readonly workspaceId: string
  readonly branch: string
  readonly baseBranch: string
  /** The content this review describes, uncommitted edits included, and the main branch it was set against; `mergeIntoBase` takes it back. */
  readonly fingerprint: string
  /** What the branch changed since it last met the main branch, uncommitted edits included. */
  readonly changes: readonly BranchReviewChange[]
  readonly secrets: readonly BranchReviewSecret[]
  /** Commits the main branch has that this one lacks; above 0, "Update from main" comes before a merge. */
  readonly behind: number
  /** The branch holds something the main branch does not. */
  readonly canMerge: boolean
  /** The branch's work is already on the main branch, however it was merged. */
  readonly merged: boolean
  /** What the branch changed outside the workspace's records: a README, CI config, an image. */
  readonly files: readonly BranchReviewFile[]
  /** Merging moves the main branch to a newer repository format, which older builds cannot open. */
  readonly upgradesBase: boolean
}
