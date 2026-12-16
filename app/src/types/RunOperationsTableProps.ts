import type { RunOperation } from "@shared/types/RunOperation";

export interface RunOperationsTableProps {
  readonly operations: readonly RunOperation[];
  /** Open a workflow that calls an operation on the canvas. */
  readonly onOpenWorkflow: (workflowId: string) => void;
}
