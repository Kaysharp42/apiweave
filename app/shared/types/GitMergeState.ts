import type { GitMergeConflict } from "./GitMergeConflict"
import type { GitMergeNote } from "./GitMergeNote"
import type { GitMergePick } from "./GitMergePick"

/**
 * A waiting merge as the view reads it in one call: every conflict it has,
 * computed with no picks, so the list does not shrink as decisions are made;
 * the decisions stored so far; and what the merge settles by itself with the
 * picks the read was asked about (the stored set when it was asked about none).
 */
export interface GitMergeState {
  readonly conflicts: readonly GitMergeConflict[]
  /** Set when the other side is this branch being merged into the open one, not the remote's copy of the open one. */
  readonly fromBranch?: string
  readonly picks: readonly GitMergePick[]
  readonly notes: readonly GitMergeNote[]
  /** What still conflicts with those picks applied, with why where a pick does not fit. Absent when no merge waits. */
  readonly unsettled?: readonly GitMergeConflict[]
}
