import { PromptDialog } from "../../molecules/PromptDialog";
import { MoveToProjectDialog } from "../../organisms/MoveToProjectDialog";
import { MoveToWorkspaceDialog } from "../../organisms/MoveToWorkspaceDialog";
import {
  projectMoveWarnings,
  workflowMoveWarnings,
} from "../../../utils/workspaceMoveWarnings";
import { apiweave } from "../../../utils/apiweaveClient";
import type { SidebarRowDialogsProps } from "../../../types";

/**
 * The dialogs behind a sidebar row's rename and move actions.
 *
 * Mounted once by `Sidebar` and driven entirely by `useSidebarRowActions`, so a
 * row only has to say which action the user picked. The two move dialogs are
 * gated on a workspace being known because both send it as the source scope.
 */
export function SidebarRowDialogs({
  actions,
  workspaceId,
  projects,
  environments,
  allWorkflows,
}: SidebarRowDialogsProps) {
  const { targets, close, submit } = actions;
  const movingProjectId =
    targets.moveProjectToWorkspace === null
      ? null
      : targets.moveProjectToWorkspace.collectionId;

  return (
    <>
      <PromptDialog
        open={!!targets.renameProject}
        workspaceId={workspaceId}
        onClose={close.renameProject}
        onSubmit={submit.renameProject}
        title="Rename project"
        message="Enter a new name for this project."
        placeholder="My project"
        defaultValue={targets.renameProject?.name ?? ""}
        readCurrent={async () => {
          const { items } = await apiweave.projects.list(workspaceId ?? "");
          return items.find(
            (p) => p.collectionId === targets.renameProject?.collectionId,
          )?.name;
        }}
        submitLabel="Rename"
      />

      <PromptDialog
        open={!!targets.renameWorkflow}
        workspaceId={workspaceId}
        onClose={close.renameWorkflow}
        onSubmit={submit.renameWorkflow}
        title="Rename workflow"
        message="Enter a new name for this workflow."
        placeholder="My workflow"
        defaultValue={targets.renameWorkflow?.name ?? ""}
        readCurrent={async () =>
          (
            await apiweave.workflows.get(
              workspaceId ?? "",
              targets.renameWorkflow?.workflowId ?? "",
            )
          ).name
        }
        submitLabel="Rename"
      />

      {targets.moveWorkflowToProject && workspaceId && (
        <MoveToProjectDialog
          open={true}
          workflowName={targets.moveWorkflowToProject.name}
          workspaceId={workspaceId}
          currentProjectId={targets.moveWorkflowToProject.collectionId ?? null}
          onClose={close.moveWorkflowToProject}
          onConfirm={submit.moveWorkflowToProject}
        />
      )}

      {targets.moveWorkflowToWorkspace && workspaceId && (
        <MoveToWorkspaceDialog
          open={true}
          itemKind="workflow"
          itemName={targets.moveWorkflowToWorkspace.name}
          currentWorkspaceId={workspaceId}
          warnings={workflowMoveWarnings(
            targets.moveWorkflowToWorkspace,
            projects,
            environments,
          )}
          onClose={close.moveWorkflowToWorkspace}
          onConfirm={submit.moveWorkflowToWorkspace}
        />
      )}

      {targets.moveProjectToWorkspace && workspaceId && (
        <MoveToWorkspaceDialog
          open={true}
          itemKind="project"
          itemName={targets.moveProjectToWorkspace.name}
          currentWorkspaceId={workspaceId}
          warnings={projectMoveWarnings(
            allWorkflows.filter(
              (workflow) => workflow.collectionId === movingProjectId,
            ),
            environments,
          )}
          onClose={close.moveProjectToWorkspace}
          onConfirm={submit.moveProjectToWorkspace}
        />
      )}
    </>
  );
}
