import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";

/** One workspace's branch list as the switcher shows it. */
export interface WorkspaceBranchesFeed {
  /** Null until the first answer. */
  readonly branches: readonly WorkspaceBranch[] | null;
  /** Why the list could not be read; a failed refresh is not one. */
  readonly error: string | null;
}
