import type { Project } from "./Project";
import type { WorkflowListItem } from "./WorkflowListItem";

/**
 * The rename/move actions a sidebar row offers, as one object.
 *
 * Grouped by verb rather than by row so `SidebarRowDialogs` can render every
 * dialog from `targets` + `close` + `submit` without knowing which row opened
 * it, and the rows only ever need `open`.
 */
export interface SidebarRowActions {
  /**
   * Copy a workflow as "<name> (copy)" and open the copy. It needs no dialog,
   * so it sits beside `targets`/`open`/`close`/`submit` rather than in them.
   */
  readonly duplicateWorkflow: (workflow: WorkflowListItem) => Promise<void>;
  readonly targets: {
    readonly renameProject: Project | null;
    readonly renameWorkflow: WorkflowListItem | null;
    readonly moveWorkflowToProject: WorkflowListItem | null;
    readonly moveWorkflowToWorkspace: WorkflowListItem | null;
    readonly moveProjectToWorkspace: Project | null;
  };
  readonly open: {
    readonly renameProject: (project: Project) => void;
    readonly renameWorkflow: (workflow: WorkflowListItem) => void;
    readonly moveWorkflowToProject: (workflow: WorkflowListItem) => void;
    readonly moveWorkflowToWorkspace: (workflow: WorkflowListItem) => void;
    readonly moveProjectToWorkspace: (project: Project) => void;
  };
  readonly close: {
    readonly renameProject: () => void;
    readonly renameWorkflow: () => void;
    readonly moveWorkflowToProject: () => void;
    readonly moveWorkflowToWorkspace: () => void;
    readonly moveProjectToWorkspace: () => void;
  };
  readonly submit: {
    readonly renameProject: (name: string) => Promise<void>;
    readonly renameWorkflow: (name: string) => Promise<void>;
    readonly moveWorkflowToProject: (
      targetProjectId: string | null,
    ) => Promise<void>;
    readonly moveWorkflowToWorkspace: (
      targetWorkspaceId: string,
      targetProjectId: string | null,
    ) => Promise<void>;
    readonly moveProjectToWorkspace: (
      targetWorkspaceId: string,
    ) => Promise<void>;
  };
}
