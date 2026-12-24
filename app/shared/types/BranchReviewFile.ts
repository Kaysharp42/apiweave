import type { WorkspacePendingChange } from "./WorkspacePendingChange"

/** A file the workspace format does not own that the branch changed. */
export interface BranchReviewFile {
  readonly path: string
  readonly change: WorkspacePendingChange["change"]
}
