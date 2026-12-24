import type { GitIdentity } from "@shared/types/GitIdentity";
import type { BranchActionKind } from "./BranchActionKind";

/** One call on the open branch, with what it needs. */
export interface BranchAction {
  readonly kind: BranchActionKind;
  readonly workspaceId: string;
  readonly branch: string;
  readonly baseBranch: string;
  /** With `merge`: the fingerprint of the review on screen. */
  readonly fingerprint?: string;
  /** With `merge`: delete the branch once it is merged. */
  readonly deleteBranch?: boolean;
  /** The author to write, after `author_needed`. */
  readonly identity?: GitIdentity;
}
