import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { BranchAction } from "./BranchAction";
import type { BranchActionKind } from "./BranchActionKind";
import type { BranchDeletion } from "./BranchDeletion";
import type { BranchOutcome } from "./BranchOutcome";

export interface BranchActionState {
  /** By workspace: the one action under way; a second is not started meanwhile. */
  readonly running: Readonly<Record<string, BranchAction>>;
  /** By workspace: what its last action left to say. */
  readonly outcomes: Readonly<Record<string, BranchOutcome>>;
  /** Counts the actions that ended, so a review is read again. */
  readonly finished: number;
  /** By workspace, counts the user's own changes to the branch's content: the next review is shown as it is. */
  readonly accepted: Readonly<Record<string, number>>;
  /** The workspace whose review page is up, where a refusal is said in place. */
  readonly reviewing: string | null;
  /** A waiting merge whose view is open. */
  readonly conflict: WorkspaceGitStatus | null;
  readonly deleting: BranchDeletion | null;
  /** The workspace whose update's merge view just closed: its review page is next. */
  readonly returnTo: string | null;
  /** Asked for from the switcher; the review page runs it once edits are settled. */
  readonly queued: { readonly workspaceId: string; readonly kind: BranchActionKind } | null;
  readonly run: (action: BranchAction) => Promise<void>;
}
