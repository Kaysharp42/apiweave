import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface RunStatusGlyphProps {
  /** A run's status, `skipped` for a workflow a project run never reached, or `none` when it has never run. */
  readonly status: RunOverviewMark["status"] | "none";
  readonly className?: string;
}
