import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface RunMarkSymbolProps {
  /** Any status but a pass, which the chart and the strip draw as a bar as tall as the run took. */
  readonly status: Exclude<RunOverviewMark["status"], "completed">;
}
