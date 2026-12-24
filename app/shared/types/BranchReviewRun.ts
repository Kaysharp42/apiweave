/** The last run the open branch made of a workflow. */
export interface BranchReviewRun {
  readonly runId: string
  readonly status: string
  /** An ISO timestamp. */
  readonly startedAt: string
  /** The workflow has been edited since this run. */
  readonly editedSince: boolean
}
