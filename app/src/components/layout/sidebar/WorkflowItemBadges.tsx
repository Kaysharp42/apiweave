import { Badge } from "../../atoms/Badge";
import type { WorkflowItemBadgesProps } from "../../../types";

/** The node-count badge under a workflow row's name. */
export function WorkflowItemBadges({ nodeCount }: WorkflowItemBadgesProps) {
  return (
    // One line, always: wrapping made some cards taller than their neighbours.
    <div className="mt-0.5 flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-2xs text-text-secondary">
      <Badge variant="ghost" size="xs" className="shrink-0">
        {nodeCount} nodes
      </Badge>
    </div>
  );
}
