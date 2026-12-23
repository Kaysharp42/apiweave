import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunWorkflowStep } from "@shared/types/RunWorkflowStep";

export interface RunMarkListProps {
  /** Oldest first, as a strip holds them; the list shows them newest first. */
  readonly marks: readonly RunOverviewMark[];
  /** An environment's name by id; null when the run had none or it was deleted. */
  readonly environmentName: (environmentId: string | null) => string | null;
  /** The run shown under the list. */
  readonly selectedRunId: string | null;
  /** Chooses a mark's run; a skip has no run and is not a button. */
  readonly onSelect: (mark: RunOverviewMark) => void;
  /** Opens a mark's run on the canvas (the O key). */
  readonly onOpen: (mark: RunOverviewMark) => void;
  /** Reruns a failed mark's failed steps (the R key); absent offers no rerun. */
  readonly onRerun?: (mark: RunOverviewMark) => void;
  /** A run's step timings once loaded; undefined draws no bars for it. */
  readonly stepsOf?: (runId: string) => readonly RunWorkflowStep[] | undefined;
  /** The duration a step track stands for, shared by every row. */
  readonly stepScaleMs?: number;
  /** A step's name from its node id. */
  readonly stepLabel?: (nodeId: string) => string;
  /** How many rows show before "Show all". */
  readonly initialCount?: number;
}
