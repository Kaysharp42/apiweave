import type { Workflow } from "./Workflow";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface WorkflowItemProps {
  workflow: Workflow;
  isActive: boolean;
  environments: ScopedEnvironment[];
  onWorkflowClick: (workflow: Workflow) => void;
  onExportWorkflow: (workflow: Workflow) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onRenameWorkflow: (workflow: Workflow) => void;
  onDuplicateWorkflow: (workflow: Workflow) => void;
  onMoveWorkflowToProject: (workflow: Workflow) => void;
  onMoveWorkflowToWorkspace: (workflow: Workflow) => void;
}
