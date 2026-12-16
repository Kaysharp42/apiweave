import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";

/**
 * The version of a workflow its last pass before a run executed, as far as the
 * kept versions can say. A version a run used is always kept; others only
 * every few minutes, and old ones are pruned, so the exact one may be gone.
 */
export type LastPassedVersion =
  /** None of the `searched` runs before this one passed; older runs were not looked at. */
  | { readonly kind: "none"; readonly searched: number }
  /** The pass predates revision tracking on runs. */
  | { readonly kind: "unknown"; readonly pass: RunOverviewMark }
  /** The workflow has not been edited since the pass. */
  | { readonly kind: "current"; readonly pass: RunOverviewMark }
  /** A kept version: the pass's own (`exact`), else the closest one kept after it. */
  | { readonly kind: "kept"; readonly pass: RunOverviewMark; readonly revision: WorkflowRevisionSummary; readonly exact: boolean }
  /** Edited since, and no version from that stretch was kept. */
  | { readonly kind: "lost"; readonly pass: RunOverviewMark };
