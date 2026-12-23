import type { WorkflowListItem } from "./WorkflowListItem";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface WorkflowItemProps {
  workflow: WorkflowListItem;
  isActive: boolean;
  environments: ScopedEnvironment[];
  onWorkflowClick: (workflow: WorkflowListItem) => void;
  onExportWorkflow: (workflow: WorkflowListItem) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onRenameWorkflow: (workflow: WorkflowListItem) => void;
  onDuplicateWorkflow: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToProject: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToWorkspace: (workflow: WorkflowListItem) => void;
}
