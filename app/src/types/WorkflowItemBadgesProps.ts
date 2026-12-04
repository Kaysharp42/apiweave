import type { WorkflowRowLabels } from "./WorkflowRowLabels";

export interface WorkflowItemBadgesProps {
  readonly nodeCount: number;
  readonly labels: WorkflowRowLabels;
}
