import type { WorkflowListItem } from "./WorkflowListItem";

export interface WorkflowListProps {
  workflows: WorkflowListItem[];
  selectedWorkflowId: string | null;
  isRefreshing: boolean;
  searchQuery: string;
  /** Reading the workflows failed. */
  loadFailed: boolean;
  /** There are workflows, all of them in projects. */
  allInProjects: boolean;
  onRetry: () => void;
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
