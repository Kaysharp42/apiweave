import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewFilter } from "./RunOverviewFilter";

export interface RunOverviewTableProps {
  readonly overview: RunOverview;
  /** The active focus filter; when it is not "all", every shown group stays open. */
  readonly filter: RunOverviewFilter;
  /** An environment's name by id; null when there is none or it was deleted. */
  readonly environmentName: (environmentId: string | null) => string | null;
  /** Open a workflow on the canvas with its Runs panel on one run. */
  readonly onOpenRun: (workflowId: string, runId: string) => void;
  readonly onOpenWorkflow: (workflowId: string) => void;
  readonly onOpenProject: (projectId: string) => void;
}
