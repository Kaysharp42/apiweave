import { isCanvasOnlyNode, isFrameNode } from "@shared/graph/frames"
import { findChapters } from "@shared/layout/findChapters"
import type { Run } from "@shared/types/Run"
import type { RunFilm } from "@shared/types/RunFilm"
import type { RunFilmStep } from "@shared/types/RunFilmStep"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { NotFoundError, ValidationError } from "../ipc/errors"
import type { EnvironmentRepository, WorkflowRepository } from "../repositories"
import { executedStep, stepName } from "./run_film_steps"
import type { RunService } from "./run_service"

export interface RunFilmDeps {
  readonly runs: Pick<RunService, "get">
  readonly workflows: WorkflowRepository
  readonly environments: EnvironmentRepository
}

type Graph = Pick<Workflow, "name" | "nodes" | "edges">

/** A film's steps without the called workflow nesting: where one run's steps sit in the film. */
interface Placement {
  /** The caller's node on the watched canvas; undefined for the watched run itself. */
  readonly nodeId?: string
  readonly chapter?: string
}

/** Points on the graph, never steps of a test. */
const NOT_STEPS: ReadonlySet<string> = new Set(["start", "end"])

/**
 * A finished run as the list of steps the Watch dialog plays, built from the
 * stored, masked run each time it is asked for. Nothing is recorded or kept.
 */
export class RunFilmService {
  public constructor(private readonly deps: RunFilmDeps) {}

  public async get(workspaceId: string, runId: string): Promise<RunFilm> {
    const run = await this.deps.runs.get(workspaceId, runId)
    if (run.status === "pending" || run.status === "running") throw new ValidationError("This run has not finished yet.")
    if (run.iteration?.load === true) throw new ValidationError("A load run has no video.")
    const current = this.deps.workflows.getByIdInWorkspace(run.workflowId, workspaceId)
    const ran = this.graphThatRan(run, current)
    const steps = await this.stepsOf(workspaceId, run, ran, current, {})
    const failed = steps.some((step) => step.outcome === "failed")
    const environmentId = run.selectedEnvironmentId
    return {
      runId,
      workflowId: run.workflowId,
      workflowName: ran?.name ?? current?.name ?? run.workflowId,
      environmentName: environmentId ? (this.deps.environments.getById(environmentId)?.name ?? null) : null,
      status: run.status,
      startedAt: run.startedAt ?? null,
      durationMs: run.duration ?? null,
      steps,
      note: run.status === "completed" || failed ? null : (run.failureMessage ?? run.error ?? null),
      versionKept: ran !== undefined,
    }
  }

  /**
   * The graph the run executed. A version that ran is always kept unless its
   * content already is the newest kept one, so the newest revision at or below
   * the run's holds it; with none that old, it has been pruned.
   */
  private graphThatRan(run: Run, current: Workflow | undefined): Graph | undefined {
    const rev = run.workflowRev
    if (rev === null || rev === undefined) return undefined
    if (current?.rev === rev) return current
    const kept = this.deps.workflows.revisions
      .list(run.workflowId)
      .filter((revision) => revision.workflowRev <= rev)
      .reduce<{ revisionId: string; workflowRev: number } | undefined>(
        (best, revision) => (best === undefined || revision.workflowRev > best.workflowRev ? revision : best),
        undefined,
      )
    return kept === undefined ? undefined : this.deps.workflows.revisions.get(run.workflowId, kept.revisionId)?.snapshot
  }

  private async stepsOf(
    workspaceId: string,
    run: Run,
    ran: Graph | undefined,
    current: Workflow | undefined,
    placement: Placement,
  ): Promise<RunFilmStep[]> {
    // An edited workflow still names the steps it kept; what it checks may have changed.
    const names = new Map((ran ?? current)?.nodes.map((node) => [node.nodeId, ran === undefined ? withoutConfig(node) : node]))
    const chapters = placement.chapter === undefined ? chaptersOf(ran) : undefined
    const executed = inStartOrder(run.results.filter(hasRun))
    const steps: RunFilmStep[] = []
    for (const result of executed) {
      const node = names.get(result.nodeId)
      if (NOT_STEPS.has(node?.type ?? "") || (node !== undefined && isCanvasOnlyNode(node))) continue
      const nodeId = placement.nodeId ?? result.nodeId
      const called = await this.calledSteps(workspaceId, result, nodeId)
      steps.push(...called)
      // The call itself adds nothing once its steps are shown, unless it failed for a reason of its own.
      if (called.length > 0 && (result.status === "passed" || called.some((step) => step.outcome === "failed"))) continue
      steps.push({
        id: `${run.runId}:${result.nodeId}`,
        nodeId,
        chapter: placement.chapter ?? chapters?.get(result.nodeId) ?? null,
        ...executedStep(run, result, node),
      })
    }
    return ran === undefined ? steps : [...steps, ...notRunSteps(run, ran, executed, placement, chapters)]
  }

  /** A called workflow's own steps, when its run is still kept. A for-each call stays one step. */
  private async calledSteps(workspaceId: string, result: RunResult, nodeId: string): Promise<RunFilmStep[]> {
    const childRunId = result.subWorkflow?.forEach === undefined ? result.subWorkflow?.runId : undefined
    if (childRunId === undefined) return []
    try {
      const child = await this.deps.runs.get(workspaceId, childRunId)
      const current = this.deps.workflows.getByIdInWorkspace(child.workflowId, workspaceId)
      const ran = this.graphThatRan(child, current)
      return await this.stepsOf(workspaceId, child, ran, current, { nodeId, chapter: ran?.name ?? current?.name ?? "Called workflow" })
    } catch (error) {
      if (error instanceof NotFoundError) return []
      throw error
    }
  }
}

function hasRun(result: RunResult): boolean {
  return result.status === "passed" || result.status === "failed"
}

/** Results by start time; a result without one keeps the place it was stored in. */
function inStartOrder(results: readonly RunResult[]): RunResult[] {
  return [...results].sort((left, right) => (left.startedAt && right.startedAt ? left.startedAt.localeCompare(right.startedAt) : 0))
}

function withoutConfig(node: WorkflowNode): WorkflowNode {
  // A browser step's name is read from its config, and names only its target.
  return node.type === "browser" ? node : ({ ...node, config: undefined } as WorkflowNode)
}

function chaptersOf(graph: Graph | undefined): ReadonlyMap<string, string> {
  if (graph === undefined) return new Map()
  const frames = new Map(graph.nodes.filter(isFrameNode).map((frame) => [frame.nodeId, frame.label?.trim() || "Group"]))
  const found = findChapters(graph.nodes, graph.edges).flatMap((chapter) => chapter.nodeIds.map((id): [string, string] => [id, chapter.name]))
  const framed = graph.nodes.flatMap((node): [string, string][] => {
    const name = node.parentId === undefined ? undefined : frames.get(node.parentId)
    return name === undefined ? [] : [[node.nodeId, name]]
  })
  return new Map([...found, ...framed])
}

/** Every step reachable from `from`, those excluded. */
function downstream(graph: Graph, from: readonly string[]): ReadonlySet<string> {
  const reached = new Set<string>()
  const queue = [...from]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const edge of graph.edges) {
      if (edge.source !== id || reached.has(edge.target)) continue
      reached.add(edge.target)
      queue.push(edge.target)
    }
  }
  return reached
}

function notRunSteps(
  run: Run,
  graph: Graph,
  executed: readonly RunResult[],
  placement: Placement,
  chapters: ReadonlyMap<string, string> | undefined,
): RunFilmStep[] {
  const ran = new Set(executed.map((result) => result.nodeId))
  const nodes = new Map(graph.nodes.map((node) => [node.nodeId, node]))
  const blockers = executed
    .filter((result) => result.status === "failed")
    .map((result) => ({ name: stepName(nodes.get(result.nodeId), result.nodeId), blocks: downstream(graph, [result.nodeId]) }))
  // A rerun keeps the results of the steps before it from the run it reused.
  const entries = run.resumeFromNodeIds ?? []
  const inRerun = run.resumeFromRunId && entries.length > 0 ? downstream(graph, entries) : undefined
  const reasonFor = (nodeId: string): string => {
    const blocker = blockers.find((candidate) => candidate.blocks.has(nodeId))
    if (blocker !== undefined) return `${blocker.name} failed`
    if (inRerun !== undefined && !inRerun.has(nodeId) && !entries.includes(nodeId)) return "Not part of this rerun"
    if (run.status === "cancelled") return "The run was cancelled"
    if (run.status === "interrupted") return "The run was interrupted"
    return "Not on the path this run took"
  }
  return graph.nodes
    .filter((node) => !ran.has(node.nodeId) && !NOT_STEPS.has(node.type) && !isCanvasOnlyNode(node))
    .map((node): RunFilmStep => {
      const name = stepName(node, node.nodeId)
      const note = reasonFor(node.nodeId)
      return {
        id: `${run.runId}:${node.nodeId}`,
        nodeId: placement.nodeId ?? node.nodeId,
        name,
        type: node.type,
        outcome: "not-run",
        durationMs: 0,
        chapter: placement.chapter ?? chapters?.get(node.nodeId) ?? null,
        caption: `${name} did not run: ${note}`,
        request: null,
        statusCode: null,
        checks: [],
        saved: [],
        note,
        screenshotId: null,
        footageId: null,
      }
    })
}
