import type { WorkflowListItem } from "./WorkflowListItem";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface WorkflowListProps {
  workflows: WorkflowListItem[];
  environments: ScopedEnvironment[];
  selectedWorkflowId: string | null;
  isRefreshing: boolean;
  searchQuery: string;
  onWorkflowClick: (workflow: WorkflowListItem) => void;
  onExportWorkflow: (workflow: WorkflowListItem) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onRenameWorkflow: (workflow: WorkflowListItem) => void;
  onDuplicateWorkflow: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToProject: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToWorkspace: (workflow: WorkflowListItem) => void;
  onCreateWorkflow: () => void;
  /** Absent while the list is filtered. */
  onReorderWorkflows?: ((workflowIds: string[]) => void) | undefined;
}
