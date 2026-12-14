import type { Workflow } from "./Workflow";
import type { Project } from "./Project";
import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface ProjectListProps {
  projects: Project[];
  workflows: Workflow[];
  environments: ScopedEnvironment[];
  selectedWorkflowId: string | null;
  isRefreshing?: boolean;
  searchQuery: string;
  expandedProjects: Set<string>;
  onToggleProject: (projectId: string) => void;
  onOpenProject: (projectId: string) => void;
  onWorkflowClick: (workflow: Workflow) => void;
  onExportWorkflow: (workflow: Workflow) => void;
  onDeleteWorkflow: (workflowId: string, name: string) => void;
  onExportProject: (project: Project) => void;
  onDeleteProject: (projectId: string, name: string) => void;
  onRenameProject: (project: Project) => void;
  onMoveProjectToWorkspace: (project: Project) => void;
  onRenameWorkflow: (workflow: Workflow) => void;
  onDuplicateWorkflow: (workflow: Workflow) => void;
  onMoveWorkflowToProject: (workflow: Workflow) => void;
  onMoveWorkflowToWorkspace: (workflow: Workflow) => void;
  onCreateProject: () => void;
  onAddWorkflowToProject: (projectId: string) => void;
  onAssignWorkflowToProject: (projectId: string, workflowId: string) => void;
}
