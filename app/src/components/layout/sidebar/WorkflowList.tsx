import { FileText } from "lucide-react";
import { Button } from "../../atoms/Button";
import { Skeleton } from "../../atoms/Skeleton";
import { EmptyState } from "../../molecules/EmptyState";
import { SidebarListEmptyState } from "./SidebarListEmptyState";
import { WorkflowItem } from "./WorkflowItem";
import { useRowReorder } from "../../../hooks/useRowReorder";
import type { WorkflowListProps } from "../../../types";

/**
 * Renders the workflow list section of the sidebar.
 * Handles loading skeletons, empty state and the filtered list.
 */
export function WorkflowList({
  workflows,
  selectedWorkflowId,
  isRefreshing,
  searchQuery,
  loadFailed,
  allInProjects,
  onRetry,
  onWorkflowClick,
  onExportWorkflow,
  onDeleteWorkflow,
  onRenameWorkflow,
  onDuplicateWorkflow,
  onMoveWorkflowToProject,
  onMoveWorkflowToWorkspace,
  onCreateWorkflow,
  onReorderWorkflows,
}: WorkflowListProps) {
  const { listProps, rowReorder } = useRowReorder(
    workflows.map((workflow) => workflow.workflowId),
    onReorderWorkflows,
  );

  if (workflows.length === 0 && isRefreshing) {
    return (
      <div className="p-3 space-y-3" aria-label="Loading workflows">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-2">
            <Skeleton variant="circle" width={24} height={24} />
            <Skeleton variant="text" className="flex-1" height={14} />
            <Skeleton variant="text" width={32} height={14} />
          </div>
        ))}
      </div>
    );
  }

  if (workflows.length === 0 && loadFailed) {
    return (
      <EmptyState
        icon={
          <FileText className="w-12 h-12 text-text-muted" strokeWidth={1.5} />
        }
        title="Workflows could not be loaded"
        description="Reading them failed."
        action={
          <Button
            variant="primary"
            intent="default"
            size="sm"
            onClick={onRetry}
          >
            Try again
          </Button>
        }
      />
    );
  }

  if (workflows.length === 0) {
    return (
      <SidebarListEmptyState
        icon={FileText}
        items={allInProjects ? "workflows outside projects" : "workflows"}
        emptyDescription={
          allInProjects
            ? "Your workflows are in projects. Find them under Projects."
            : "Create your first workflow to get started"
        }
        createLabel="Create workflow"
        searchQuery={searchQuery}
        onCreate={onCreateWorkflow}
      />
    );
  }

  return (
    <>
      <ul
        className="w-full list-none space-y-0.5 p-1.5 font-sans"
        {...listProps}
      >
        {workflows.map((workflow) => (
          <WorkflowItem
            key={workflow.workflowId}
            workflow={workflow}
            isActive={selectedWorkflowId === workflow.workflowId}
            reorder={rowReorder(workflow.workflowId)}
            onWorkflowClick={onWorkflowClick}
            onExportWorkflow={onExportWorkflow}
            onDeleteWorkflow={onDeleteWorkflow}
            onRenameWorkflow={onRenameWorkflow}
            onDuplicateWorkflow={onDuplicateWorkflow}
            onMoveWorkflowToProject={onMoveWorkflowToProject}
            onMoveWorkflowToWorkspace={onMoveWorkflowToWorkspace}
          />
        ))}
      </ul>
    </>
  );
}
