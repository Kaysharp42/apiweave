import type { RowReorder } from "./RowReorder";
import type { WorkflowListItem } from "./WorkflowListItem";
import type { Project } from "./Project";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface ProjectItemProps {
  project: Project;
  isExpanded: boolean;
  /** Absent where the row cannot be moved: a filtered list, or its only row. */
  reorder?: RowReorder | undefined;
  workflows: WorkflowListItem[];
  environments: ScopedEnvironment[];
  selectedWorkflowId: string | null;
  /** Reading the workflows failed. */
  loadFailed: boolean;
  onToggle: (projectId: string) => void;
  /** Opens the project's page — Run project, its run cards and history. */
  onOpenProject: (projectId: string) => void;
  onWorkflowClick: (workflow: WorkflowListItem) => void;
  onExportProject: (project: Project) => void;
  onDeleteProject: (projectId: string, name: string) => void;
  onRenameProject: (project: Project) => void;
  onMoveProjectToWorkspace: (project: Project) => void;
  onExportWorkflow: (workflow: WorkflowListItem) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onRenameWorkflow: (workflow: WorkflowListItem) => void;
  onDuplicateWorkflow: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToProject: (workflow: WorkflowListItem) => void;
  onMoveWorkflowToWorkspace: (workflow: WorkflowListItem) => void;
  onAddWorkflowToProject: (projectId: string) => void;
  onAssignWorkflowToProject: (projectId: string, workflowId: string) => void;
  onReorderProjectWorkflows?:
    | ((projectId: string, workflowIds: string[]) => void)
    | undefined;
}
