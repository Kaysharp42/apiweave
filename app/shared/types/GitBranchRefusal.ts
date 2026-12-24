import type { GitBranchRefusalCode } from "./GitBranchRefusalCode"

/** A branch call that did not do what was asked, and why. `message` is ready to show. */
export interface GitBranchRefusal {
  readonly ok: false
  readonly code: GitBranchRefusalCode
  readonly message: string
  /** What git itself said, for a disclosure; never needed to understand `message`. */
  readonly details?: string
  /** With `unmerged`: send it back to delete the branch as it was when warned. Opaque. */
  readonly confirm?: string
}
