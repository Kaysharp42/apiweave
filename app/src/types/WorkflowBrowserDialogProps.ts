import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";

export interface WorkflowBrowserDialogProps {
  readonly open: boolean;
  readonly settings: WorkflowBrowserSettings;
  readonly onClose: () => void;
  readonly onApply: (settings: WorkflowBrowserSettings) => void;
}
