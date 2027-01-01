import { NodeToolbar, Position, useStore, type Node } from "@xyflow/react";
import { Button } from "../atoms/Button";
import { isEditableNode } from "../../utils/nodeNavigation";
import type { StepEditToolbarProps } from "../../types/StepEditToolbarProps";
import type { WorkflowCanvasNodeData } from "../../types/WorkflowCanvasNodeData";

/**
 * **Edit** above the one selected step. It stands outside the step on purpose:
 * in the header it would widen a narrow step the moment it is selected, which
 * moves its output handle and edges under the pointer. React Flow also draws
 * this layer at full size, so it stays readable on a canvas that is zoomed out.
 */
export function StepEditToolbar({ onEdit }: StepEditToolbarProps) {
  const id = useStore((state) => {
    const selected = state.nodes.filter((node) => node.selected);
    const only = selected.length === 1 ? selected[0] : undefined;
    // A step in a closed chapter can stay selected, but there is nothing to stand above.
    return only && !only.hidden && isEditableNode(only as Node<WorkflowCanvasNodeData>) ? only.id : null;
  });
  const title = useStore((state) => {
    const label = id === null ? undefined : state.nodeLookup.get(id)?.data.label;
    return typeof label === "string" ? label : "";
  });
  if (id === null) return null;
  return (
    <NodeToolbar nodeId={id} position={Position.Top} align="end" offset={6}>
      <Button
        variant="secondary"
        size="xs"
        title="Open full editor"
        aria-label={title ? `Edit ${title} in the full editor` : "Edit in the full editor"}
        onClick={() => onEdit(id)}
      >
        Edit
      </Button>
    </NodeToolbar>
  );
}
