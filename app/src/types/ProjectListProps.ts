import type { WorkflowListItem } from "./WorkflowListItem";
import type { Project } from "./Project";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface ProjectListProps {
  projects: Project[];
  workflows: WorkflowListItem[];
  environments: ScopedEnvironment[];
  selectedWorkflowId: string | null;
  isRefreshing?: boolean;
  searchQuery: string;
  /** Reading the workflows failed. */
  loadFailed: boolean;
  /** Reading the projects failed. */
  projectsFailed: boolean;
  onRetry: () => void;
  expandedProjects: Set<string>;
  onToggleProject: (projectId: string) => void;
  onOpenProject: (projectId: string) => void;
  onWorkflowClick: (workflow: WorkflowListItem) => void;
  onExportWorkflow: (workflow: WorkflowListItem) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onExportProject: (project: Project) => void;
  onDeleteProject: (projectId: string, name: string) => void;
  onRenameProject: (project: Project) => void;
  onMoveProjectToWorkspace: (project: Project) => void;
  onRenameWorkflow: (workflow: WorkflowListItem) => void;
  onDuplicateWorkflow: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToProject: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToWorkspace: (workflow: WorkflowListItem) => void;
  onCreateProject: () => void;
  onAddWorkflowToProject: (projectId: string) => void;
  onAssignWorkflowToProject: (projectId: string, workflowId: string) => void;
  /** Absent while the list is filtered. */
  onReorderProjects?: ((projectIds: string[]) => void) | undefined;
  onReorderProjectWorkflows?:
    | ((projectId: string, workflowIds: string[]) => void)
    | undefined;
}
