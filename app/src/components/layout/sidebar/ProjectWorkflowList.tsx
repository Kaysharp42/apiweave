import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { ChevronDown, FilePlus, Plus } from "lucide-react";
import { IconButton } from "../../atoms/IconButton";
import { WorkflowItem } from "./WorkflowItem";
import { useRowReorder } from "../../../hooks/useRowReorder";
import type { ProjectWorkflowListProps } from "../../../types";

export function ProjectWorkflowList({
  projectId,
  workflows,
  unassignedWorkflows,
  selectedWorkflowId,
  onAddWorkflowToProject,
  onAssignWorkflowToProject,
  onReorderProjectWorkflows,
  loadFailed,
  ...workflowHandlers
}: ProjectWorkflowListProps) {
  const { listProps, rowReorder } = useRowReorder(
    workflows.map((workflow) => workflow.workflowId),
    onReorderProjectWorkflows &&
      ((ids) => onReorderProjectWorkflows(projectId, ids)),
  );

  return (
    <ul
      className="relative ml-3 mt-0.5 space-y-1 overflow-x-hidden pl-3 before:absolute before:bottom-0 before:left-0 before:top-0 before:w-px before:bg-border"
      {...listProps}
    >
      {workflows.map((workflow) => (
        <WorkflowItem
          key={workflow.workflowId}
          workflow={workflow}
          isActive={selectedWorkflowId === workflow.workflowId}
          reorder={rowReorder(workflow.workflowId)}
          {...workflowHandlers}
        />
      ))}

      {/* One row whether or not the project has workflows: an empty-project
          message above a separate Add row said the same thing twice. */}
      <li className="flex min-w-0 items-center gap-1 py-1">
        {workflows.length === 0 && (
          <>
            <span className="min-w-0 truncate text-xs text-text-secondary">
              {loadFailed ? "Could not load" : "No workflows yet"}
            </span>
            <span
              aria-hidden="true"
              className="shrink-0 text-xs text-text-secondary"
            >
              ·
            </span>
          </>
        )}

        {workflows.length > 0 && (
          <IconButton
            variant="ghost"
            size="xs"
            tooltip="Create a new workflow in this project"
            onClick={() => onAddWorkflowToProject(projectId)}
          >
            <Plus className="w-3.5 h-3.5" />
          </IconButton>
        )}

        <button
          type="button"
          className="shrink-0 cursor-pointer whitespace-nowrap rounded-(--aw-radius-sm) text-xs text-text-secondary transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2"
          onClick={() => onAddWorkflowToProject(projectId)}
        >
          Add workflow
        </button>

        {unassignedWorkflows.length > 0 && (
          <Menu as="div" className="relative ml-auto">
            <MenuButton className="flex shrink-0 cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-(--aw-radius-sm) text-xs text-text-secondary transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2">
              <FilePlus className="w-3 h-3" />
              Assign
              <ChevronDown className="w-2.5 h-2.5" />
            </MenuButton>

            <MenuItems
              anchor={{ to: "bottom end", gap: 4, padding: 8 }}
              className="z-50 w-56 overflow-y-auto p-1 [--anchor-max-height:10rem] focus:outline-hidden rounded-(--aw-radius-lg) bg-surface-float shadow-float"
            >
              {unassignedWorkflows.map((wf) => (
                <MenuItem key={wf.workflowId}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-left text-xs text-text-primary transition-colors data-focus:bg-surface-hover"
                    onClick={() =>
                      onAssignWorkflowToProject(projectId, wf.workflowId)
                    }
                  >
                    <FilePlus className="w-3 h-3 shrink-0 text-text-muted" />
                    <span className="truncate">{wf.name}</span>
                  </button>
                </MenuItem>
              ))}
            </MenuItems>
          </Menu>
        )}
      </li>
    </ul>
  );
}
