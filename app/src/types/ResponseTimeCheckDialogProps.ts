import type { RunOperation } from "@shared/types/RunOperation";

export interface ResponseTimeCheckDialogProps {
  readonly operation: RunOperation;
  readonly workspaceId: string;
  /** Where the times were measured, when the environment has a name. */
  readonly environmentName: string | null;
  readonly onClose: () => void;
}
