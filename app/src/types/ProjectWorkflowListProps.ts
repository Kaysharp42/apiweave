import type { ProjectItemProps } from "./ProjectItemProps";
import type { WorkflowListItem } from "./WorkflowListItem";

/** The workflows under an expanded project row, and the ways to add one. */
export interface ProjectWorkflowListProps
  extends Pick<
    ProjectItemProps,
    | "environments"
    | "selectedWorkflowId"
    | "loadFailed"
    | "onWorkflowClick"
    | "onExportWorkflow"
    | "onDeleteWorkflow"
    | "onRenameWorkflow"
    | "onDuplicateWorkflow"
    | "onMoveWorkflowToProject"
    | "onMoveWorkflowToWorkspace"
    | "onAddWorkflowToProject"
    | "onAssignWorkflowToProject"
    | "onReorderProjectWorkflows"
  > {
  projectId: string;
  /** The project's own workflows, in run order. */
  workflows: WorkflowListItem[];
  /** Workflows the Assign menu can move into the project. */
  unassignedWorkflows: WorkflowListItem[];
}
