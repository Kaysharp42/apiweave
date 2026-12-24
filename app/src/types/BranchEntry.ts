import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";

/** One row of the switcher's branch column. */
export type BranchEntry =
  | { readonly kind: "branch"; readonly branch: WorkspaceBranch }
  | { readonly kind: "create"; readonly name: string };
