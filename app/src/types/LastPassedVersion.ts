import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";

/**
 * The version of a workflow its last pass before a run executed, as far as the
 * kept versions can say. Versions are kept at most every few minutes per
 * writer, so the exact one is not always there.
 */
export type LastPassedVersion =
  /** No run passed before this one. */
  | { readonly kind: "none" }
  /** The pass predates revision tracking on runs. */
  | { readonly kind: "unknown"; readonly pass: RunOverviewMark }
  /** The workflow has not been edited since the pass. */
  | { readonly kind: "current"; readonly pass: RunOverviewMark }
  /** A kept version: the pass's own (`exact`), else the closest one kept after it. */
  | { readonly kind: "kept"; readonly pass: RunOverviewMark; readonly revision: WorkflowRevisionSummary; readonly exact: boolean }
  /** Edited since, and no version from that stretch was kept. */
  | { readonly kind: "lost"; readonly pass: RunOverviewMark };
