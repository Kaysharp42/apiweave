/** One branch a tracked workspace can open. */
export interface WorkspaceBranch {
  readonly name: string
  /** This device has the branch, so opening it needs no network. False for one only the remote has. */
  readonly local: boolean
  /** Who made the branch's newest commit, and when (an ISO timestamp). */
  readonly lastAuthor: string
  readonly lastCommitAt: string
  /** Set once the branch's own work is recognised on the main branch; a refreshed list computes it. */
  readonly merged?: boolean
}
