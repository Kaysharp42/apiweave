import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";

export interface RunWorkflowPanelProps {
  readonly workspaceId: string;
  /** The overview's row; its marks show at once while the detail loads. */
  readonly workflow: RunOverviewWorkflow;
  /** The overview's environment filter; null covers every environment. */
  readonly environmentId: string | null;
  /** How many runs a strip holds, so the chart has the strip's slots. */
  readonly slots: number;
  readonly environmentName: (environmentId: string | null) => string | null;
  /** Opens a run on the canvas, with the Runs panel on it. */
  readonly onOpenRun: (runId: string) => void;
}
