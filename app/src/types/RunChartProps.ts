import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunWorkflowEditMarker } from "@shared/types/RunWorkflowEditMarker";

export interface RunChartProps {
  /** Oldest first: the newest run stands at the right edge. */
  readonly marks: readonly RunOverviewMark[];
  /** How many runs the chart holds; fewer marks leave the left side empty. */
  readonly slots: number;
  /** What the chart belongs to, for its accessible name. */
  readonly label: string;
  /** The workflow's usual time, drawn as a dashed line; null draws none. */
  readonly usualMs: number | null;
  /** Where the workflow changed between two runs. */
  readonly editMarkers: readonly RunWorkflowEditMarker[];
  /** The run shown below the chart, highlighted in it. */
  readonly selectedRunId: string | null;
  /** A run's tooltip and accessible name. */
  readonly describe: (mark: RunOverviewMark) => string;
  /** Chooses a run; marks without a run (a skip) are not clickable. */
  readonly onSelect: (mark: RunOverviewMark) => void;
  /** Opens a mark's run on the canvas (Enter or O). */
  readonly onOpen: (mark: RunOverviewMark) => void;
}
