import type { RunOperation } from "@shared/types/RunOperation";

export interface RunOperationsTableProps {
  readonly operations: readonly RunOperation[];
  /**
   * True when the table covers every environment: each row's trend and times
   * then come from its newest call's environment, so the row names it.
   */
  readonly allEnvironments: boolean;
  /** An environment's name by id; null when it is not known. */
  readonly environmentName: (environmentId: string | null) => string | null;
  /** Open a workflow that calls an operation on the canvas. */
  readonly onOpenWorkflow: (workflowId: string) => void;
  /** Open the response-time check dialog for an operation that got slower. */
  readonly onAddCheck: (operation: RunOperation) => void;
}
