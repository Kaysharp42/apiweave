import { ChevronDown, ChevronRight, FolderKanban, FolderOpen } from "lucide-react";
import { projectOrder } from "@shared/order/project_order";
import { inSavedOrder } from "@shared/order/saved_order";
import { Badge } from "../../atoms/Badge";
import { AgentLaunchButton } from "../../organisms/AgentLaunchButton";
import { SidebarAction } from "./SidebarAction";
import { SidebarContextMenu } from "./SidebarContextMenu";
import { SidebarExportAction } from "./SidebarExportAction";
import { SidebarRowActions } from "./SidebarRowActions";
import { ProjectWorkflowList } from "./ProjectWorkflowList";
import { useContextMenu } from "../../../hooks/useContextMenu";
import { contextMenuKeyPoint, projectRowMenuItems } from "./rowContextMenus";
import {
  ROW_BUTTON_FOCUS,
  ROW_FOCUS_RING,
  rowDragState,
  rowIconColor,
  rowSurface,
} from "./rowStyles";
import { getSidebarItemLabel } from "../../../utils/sidebarItemLabel";
import type { ProjectItemProps } from "../../../types";

export function ProjectItem({
  project,
  isExpanded,
  reorder,
  workflows,
  onToggle,
  onOpenProject,
  onExportProject,
  onDeleteProject,
  onRenameProject,
  onMoveProjectToWorkspace,
  onAddWorkflowToProject,
  ...listProps
}: ProjectItemProps) {
  const contextMenu = useContextMenu();
  const projectId = project.collectionId;
  const members = Array.isArray(workflows)
    ? workflows.filter((wf) => wf.collectionId === projectId)
    : [];
  const projectWorkflows = inSavedOrder(
    members,
    projectOrder(project, members).map((row) => row.workflowId),
    (wf) => wf.workflowId,
  );
  const unassignedWorkflows = Array.isArray(workflows)
    ? workflows.filter(
        (wf) => !wf.collectionId || wf.collectionId !== projectId,
      )
    : [];
  const projectLabel = getSidebarItemLabel(project.name, "Untitled project");

  const handleRowKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    // Shift+F10 and the dedicated ContextMenu key are the keyboard equivalent
    // of a right-click. Anchor the menu to the focused row button: there is no
    // pointer position to use.
    const point = contextMenuKeyPoint(event);
    if (point !== null) contextMenu.openAt(point);
  };

  return (
    <li>
      <div
        {...reorder?.dragProps}
        onContextMenu={contextMenu.openAt}
        className={[
          "group relative flex items-center gap-2 rounded-(--aw-radius-md) border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none",
          rowSurface(false, contextMenu.isOpen),
          ROW_FOCUS_RING,
          rowDragState(reorder),
        ].join(" ")}
      >
        <button
          type="button"
          className={[
            "flex min-w-0 flex-1 items-center gap-2 text-left",
            "cursor-pointer rounded-(--aw-radius-md)",
            ROW_BUTTON_FOCUS,
          ].join(" ")}
          onClick={() => onToggle(projectId)}
          onKeyDown={handleRowKeyDown}
          aria-expanded={isExpanded}
        >
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-text-muted shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-text-muted shrink-0" />
          )}
          <FolderKanban
            className={[
              "w-4 h-4 shrink-0",
              rowIconColor(false),
            ].join(" ")}
          />
          <span
            className="font-medium text-text-primary truncate"
            title={projectLabel}
          >
            {projectLabel}
          </span>
          {/* No count of workflows that were never read. */}
          {!listProps.loadFailed && (
            <Badge variant="ghost" size="xs" className="shrink-0">
              {projectWorkflows.length}
            </Badge>
          )}
        </button>

        {/* Overlaid rather than inline so the project name gets the full row
            width; the gradient keeps long names legible underneath. */}
        <SidebarRowActions menuOpen={contextMenu.isOpen}>
          {/*
            Where the Agents section says agents are launched from. It renders
            nothing outside the desktop app, and `collectionId` rather than the
            `projectId` alias because the local-path table keys on the DB
            primary key — the same id `CollectionManager` passes.

            Compact: the row has room for one icon and the name needs the rest,
            so this is the launch on its own. Choosing another agent or
            repointing the folder stays in the Projects dialog and the canvas
            toolbar.

            ponytail: one path resolution per row on mount (the roster fetch
            beside it is already cached in the service for 30s). Lift it to a
            single batched read if a workspace with many projects makes the
            Projects tab feel slow to open.
          */}
          <AgentLaunchButton
            scopeKind="project"
            scopeId={project.collectionId}
            showLabel={false}
            compact
          />

          {/* Opening is not the row's own activate: a click here must not
              toggle the workflow list as well. */}
          <SidebarAction
            icon={FolderOpen}
            label="Open project"
            onClick={(event) => {
              event.stopPropagation();
              onOpenProject(projectId);
            }}
          />

          <SidebarExportAction
            label="Export project"
            onExport={() => onExportProject(project)}
          />
        </SidebarRowActions>
      </div>

      {contextMenu.origin && (
        <SidebarContextMenu
          menu={contextMenu}
          label={`Project "${project.name}"`}
          items={projectRowMenuItems(project, projectId, {
            onOpenProject,
            onRenameProject,
            onMoveProjectToWorkspace,
            onAddWorkflowToProject,
            onExportProject,
            onDeleteProject,
          }, reorder)}
        />
      )}

      {isExpanded && (
        <ProjectWorkflowList
          projectId={projectId}
          workflows={projectWorkflows}
          unassignedWorkflows={unassignedWorkflows}
          onAddWorkflowToProject={onAddWorkflowToProject}
          {...listProps}
        />
      )}
    </li>
  );
}
