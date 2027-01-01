import type { WorkflowDiagnosis } from "../types/WorkflowDiagnosis"
import type { WorkflowNode } from "../types/WorkflowNode"

export interface LeftOutStep {
  readonly id: string
  readonly label: string
}

export interface LeftOutSteps {
  readonly leftOut: readonly LeftOutStep[]
  /** True when at least one step was left out and no step that does anything can be reached. */
  readonly nothingRuns: boolean
}

/**
 * Node kinds that are not steps the user expects to run: the endpoints, the
 * routing and pacing helpers, and the purely visual notes and frames. Listed
 * as those that do NOT count so a kind added later counts by default.
 */
const NOT_STEPS: ReadonlySet<WorkflowNode["type"]> = new Set([
  "start",
  "end",
  "merge",
  "delay",
  "note",
  "group",
])

/**
 * The steps `analyzeWorkflowGraph` found unreachable from Start, named for the
 * user, and whether nothing can run because of it. Reads the analyzer's
 * `unreachable_nodes` diagnostic rather than walking the graph again.
 */
export function leftOutSteps(
  diagnosis: WorkflowDiagnosis,
  nodes: readonly WorkflowNode[],
): LeftOutSteps {
  const unreachableIds = new Set(
    diagnosis.diagnostics
      .filter((diagnostic) => diagnostic.code === "unreachable_nodes")
      .flatMap((diagnostic) => diagnostic.nodeIds),
  )
  const nodesById = new Map(nodes.map((node) => [node.nodeId, node]))
  const leftOut: LeftOutStep[] = []
  for (const id of unreachableIds) {
    const node = nodesById.get(id)
    if (node === undefined || NOT_STEPS.has(node.type)) continue
    const label = typeof node.label === "string" && node.label.trim() ? node.label.trim() : node.nodeId
    leftOut.push({ id, label })
  }
  const anyStepRuns = nodes.some(
    (node) => !NOT_STEPS.has(node.type) && !unreachableIds.has(node.nodeId),
  )
  return {
    leftOut,
    nothingRuns: leftOut.length > 0 && !anyStepRuns,
  }
}
