export interface WorkflowJsonEditorProps {
  open: boolean;
  workflowJson: Record<string, unknown> | null;
  onApply: (json: Record<string, unknown>) => void;
  onClose: () => void;
  /** The workspace whose workflow is being edited. */
  readonly workspaceId?: string | null;
  /** The workflow being edited. */
  readonly workflowId?: string | undefined;
}
