import type { BranchReviewRun } from "./BranchReviewRun"
import type { WorkspacePendingChange } from "./WorkspacePendingChange"

/** One record the open branch adds, changes or deletes, against the main branch. */
export interface BranchReviewChange extends WorkspacePendingChange {
  /** The workflow, project, environment or preset's id; null for the workspace itself. */
  readonly recordId: string | null
  /** For an added or changed workflow that this branch has run; otherwise null. */
  readonly lastRun: BranchReviewRun | null
}
