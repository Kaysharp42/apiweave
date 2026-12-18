import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface LastPassCompareDialogProps {
  readonly workspaceId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  /** The workflow's marks, oldest first: the last pass is looked for before `runId`. */
  readonly marks: readonly RunOverviewMark[];
  /** The run being explained, usually a failure. */
  readonly runId: string;
  readonly onClose: () => void;
}
