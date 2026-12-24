import { withoutCanvasOnlyNodes } from "@shared/graph/frames";
import type { Workflow } from "../types/Workflow";
import type { WorkflowListItem } from "../types/WorkflowListItem";

/** The list row for a whole workflow — what `workflows.listItems` would return for it. */
export function toWorkflowListItem(workflow: Workflow): WorkflowListItem {
  const nodes = workflow.nodes ?? [];
  return {
    workflowId: workflow.workflowId,
    workspaceId: workflow.workspaceId,
    name: workflow.name,
    description: workflow.description ?? null,
    collectionId: workflow.collectionId ?? null,
    selectedEnvironmentId: workflow.selectedEnvironmentId ?? null,
    rev: workflow.rev,
    nodeCount: withoutCanvasOnlyNodes(nodes).length,
    callTargetIds: nodes.flatMap((node) =>
      node.type === "workflow" &&
      typeof node.config?.targetWorkflowId === "string"
        ? [node.config.targetWorkflowId]
        : [],
    ),
  };
}
