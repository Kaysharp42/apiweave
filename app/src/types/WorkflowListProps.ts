import type { Workflow } from "./Workflow";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface WorkflowListProps {
  workflows: Workflow[];
  environments: ScopedEnvironment[];
  selectedWorkflowId: string | null;
  isRefreshing: boolean;
  searchQuery: string;
  onWorkflowClick: (workflow: Workflow) => void;
  onExportWorkflow: (workflow: Workflow) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onRenameWorkflow: (workflow: Workflow) => void;
  onDuplicateWorkflow: (workflow: Workflow) => void;
  onMoveWorkflowToProject: (workflow: Workflow) => void;
  onMoveWorkflowToWorkspace: (workflow: Workflow) => void;
  onCreateWorkflow: () => void;
}
