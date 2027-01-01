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

export interface LeftOutConnection {
  readonly startId: string
  readonly stepId: string
  readonly endId: string
}

/**
 * Where a left-out step can be wired in without asking the user which place
 * they meant: exactly one step was left out, nothing touches it yet, and the
 * only line out of Start goes straight to an End. Returns the three node ids
 * of Start, the step and that End, or null when the graph leaves a choice.
 */
export function connectLeftOut(
  steps: readonly LeftOutStep[],
  nodes: readonly WorkflowNode[],
  edges: readonly { readonly source: string; readonly target: string }[],
): LeftOutConnection | null {
  if (steps.length !== 1) return null
  const stepId = steps[0]!.id
  if (edges.some((edge) => edge.source === stepId || edge.target === stepId)) return null
  const starts = nodes.filter((node) => node.type === "start")
  const endIds = new Set(nodes.filter((node) => node.type === "end").map((node) => node.nodeId))
  if (starts.length !== 1) return null
  const startId = starts[0]!.nodeId
  const fromStart = edges.filter((edge) => edge.source === startId)
  if (fromStart.length !== 1) return null
  const endId = fromStart[0]!.target
  if (!endIds.has(endId)) return null
  return { startId, stepId, endId }
}
