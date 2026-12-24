import type { Collection } from "@shared/types/Collection"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowOrderItem } from "@shared/types/WorkflowOrderItem"

/**
 * A project's workflows in run order: the saved order first, then any member
 * not in it yet (oldest first, enabled, continuing on failure). An entry for a
 * workflow that has left the project is ignored. `members` come newest first,
 * as the repository lists them.
 */
export function projectOrder(project: Collection, members: readonly Workflow[]): WorkflowOrderItem[] {
  const missing = new Set(members.map((workflow) => workflow.workflowId))
  const rows: Omit<WorkflowOrderItem, "order">[] = []
  for (const entry of [...project.workflowOrder].sort((left, right) => left.order - right.order)) {
    if (missing.delete(entry.workflowId)) rows.push(entry)
  }
  for (const workflowId of [...missing].reverse()) rows.push({ workflowId, enabled: true, continueOnFail: true })
  return rows.map((row, order) => ({ ...row, order }))
}