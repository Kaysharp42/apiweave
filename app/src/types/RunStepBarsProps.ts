import type { RunWorkflowStep } from "@shared/types/RunWorkflowStep";

export interface RunStepBarsProps {
  /** In the order the run finished them. */
  readonly steps: readonly RunWorkflowStep[];
  /** The duration the full track stands for, shared by every run in a list so their lengths compare. */
  readonly scaleMs: number;
  /** A step's name from its node id; the id itself when the node has no label. */
  readonly stepLabel: (nodeId: string) => string;
}
