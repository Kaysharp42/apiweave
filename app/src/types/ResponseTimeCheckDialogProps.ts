import type { RunOperation } from "@shared/types/RunOperation";

export interface ResponseTimeCheckDialogProps {
  readonly operation: RunOperation;
  readonly workspaceId: string;
  readonly onClose: () => void;
}
