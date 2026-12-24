import { withoutCanvasOnlyNodes } from "@shared/graph/frames"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import type { ResolvedSubWorkflow, WorkflowGraph } from "./executor"

/** The fields of a workflow the reachability walk reads. */
export interface ReachableWorkflow {
  readonly name: string
  readonly nodes: readonly unknown[]
  readonly edges: readonly unknown[]
  readonly variables: Readonly<Record<string, unknown>>
  readonly rev: number
  readonly browser?: WorkflowBrowserSettings | undefined
}

/** A workflow lookup by id in one workspace. */
export interface WorkflowReader {
  getByIdInWorkspace(workflowId: string, workspaceId: string): ReachableWorkflow | undefined
}

export interface ReachableWorkflows {
  readonly nodes: WorkflowGraph["nodes"]
  readonly workflows: Map<string, ResolvedSubWorkflow>
  readonly revisions: Map<string, number>
}

/**
 * The workflow and every workflow its Call Workflow nodes reach, read once. A
 * sub-execution shares this run's secret map, so the secrets scan must see all
 * of them — and the executor is then served these same snapshots rather than
 * re-reading the database mid-run. Each snapshot's revision is kept too: a
 * sub-run records the graph it executes, which is this one.
 */
export function reachableWorkflows(
  reader: WorkflowReader,
  workflowId: string,
  root: ReachableWorkflow,
  workspaceId: string,
): ReachableWorkflows {
  const revisions = new Map<string, number>()
  const snapshot = (targetId: string, target: ReachableWorkflow): ResolvedSubWorkflow => {
    revisions.set(targetId, target.rev)
    return {
      name: target.name,
      nodes: withoutCanvasOnlyNodes(target.nodes as WorkflowGraph["nodes"]) as unknown as WorkflowGraph["nodes"],
      edges: target.edges as unknown as WorkflowGraph["edges"],
      variables: target.variables as Record<string, unknown>,
      ...(target.browser !== undefined ? { browser: target.browser } : {}),
    }
  }
  const workflows = new Map<string, ResolvedSubWorkflow>([[workflowId, snapshot(workflowId, root)]])
  const nodes: WorkflowGraph["nodes"][number][] = []
  const pending = [workflows.get(workflowId)!.nodes]
  for (let batch = pending.pop(); batch; batch = pending.pop()) {
    for (const node of batch) {
      nodes.push(node)
      // Same lookup the executor's `resolveWorkflow` does, so a target it
      // could not reach contributes nothing here either.
      const target = node.type === "workflow" ? node.config?.["targetWorkflowId"] : undefined
      if (typeof target !== "string" || workflows.has(target)) continue
      const child = reader.getByIdInWorkspace(target, workspaceId)
      if (!child) continue
      const resolved = snapshot(target, child)
      workflows.set(target, resolved)
      pending.push(resolved.nodes)
    }
  }
  return { nodes, workflows, revisions }
}
