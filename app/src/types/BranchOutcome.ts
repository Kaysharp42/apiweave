import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal";
import type { BranchActionKind } from "./BranchActionKind";

/** What the last action on a branch left to say: a refusal, a failure or a notice. */
export interface BranchOutcome {
  readonly workspaceId: string;
  readonly branch: string;
  readonly kind: BranchActionKind;
  readonly refusal?: GitBranchRefusal;
  /** A call that rejected: sign-in and unexpected errors. */
  readonly error?: string;
  /** What did not happen after a merge that did. */
  readonly notice?: string;
}
