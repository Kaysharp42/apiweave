import { isCanvasOnlyNode } from "@shared/graph/frames"
import type { Run } from "@shared/types/Run"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { ProjectRunItem } from "@shared/types/ProjectRunItem"
import type { RunFilm } from "@shared/types/RunFilm"
import type { RunFilmPart } from "@shared/types/RunFilmPart"
import type { RunFilmStep } from "@shared/types/RunFilmStep"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { NotFoundError, ValidationError } from "../ipc/errors"
import { downstreamOf } from "../runner/resume"
import type { WorkflowRepository } from "../repositories"
import type { ProjectRunService } from "./project_run_service"
import { executedStep, filmStepId, hasRun, stepName } from "./run_film_steps"
import type { RunService } from "./run_service"

export interface RunFilmDeps {
  readonly runs: Pick<RunService, "get">
  readonly workflows: Pick<WorkflowRepository, "getByIdInWorkspace"> & { readonly revisions: Pick<WorkflowRepository["revisions"], "list" | "get"> }
  readonly environments: Named
  readonly projectRuns: Pick<ProjectRunService, "get">
  readonly collections: Named
}

interface Named {
  getById(id: string): { readonly name: string } | undefined
}

type Graph = Pick<Workflow, "name" | "nodes" | "edges">

/** Points on the graph, never steps of a test. */
const NOT_STEPS: ReadonlySet<string> = new Set(["start", "end"])

/** Refuses a run that has no video: one still going, or a load run, which keeps only figures. */
export function requireVideo<R extends Pick<Run, "status" | "iteration">>(run: R): asserts run is R & { readonly status: RunFilm["status"] } {
  if (run.status === "pending" || run.status === "running") throw new ValidationError("This run has not finished yet.")
  if (run.iteration?.load === true) throw new ValidationError("A load run has no video.")
}

/** What the end of a run says: the film's own note, and the outcome, note and code of its one workflow. */
export function runEnding(
  run: Pick<Run, "failureMessage" | "error"> & { readonly status: RunFilm["status"] },
  failed: RunFilmStep | undefined,
): { readonly note: string | null; readonly part: Pick<RunFilmPart, "outcome" | "note" | "noteCode"> } {
  // The film says why at its end only when no step does.
  const note = run.status === "completed" || failed !== undefined ? null : (run.failureMessage ?? run.error ?? null)
  const part = {
    outcome: OUTCOMES[run.status],
    note: failed === undefined ? note : failureLine(failed),
    ...(run.status === "cancelled" || run.status === "interrupted" ? { noteCode: run.status } : {}),
  }
  return { note, part }
}

/** Whether a node is a step of a test. A result whose node the graph no longer has is one. */
export function isStep(node: WorkflowNode | undefined): boolean {
  return node === undefined || (!NOT_STEPS.has(node.type) && !isCanvasOnlyNode(node))
}

/** A call adds no step once the called workflow's steps are shown, unless it failed for a reason of its own. */
export function callAddsStep(status: RunResult["status"], called: readonly Pick<RunFilmStep, "outcome">[]): boolean {
  return called.length === 0 || (status !== "passed" && !called.some((step) => step.outcome === "failed"))
}

/** Why a project's workflow never ran, or did not run to its end. Undefined when its own run tells it. */
export function whyNotRun(
  projectStatus: ProjectRun["status"],
  item: Pick<ProjectRunItem, "status" | "runId">,
): Pick<RunFilmPart, "note" | "noteCode"> | undefined {
  if (item.status === "cancelled") return { note: "Cancelled before the end", noteCode: "cancelled" }
  if (item.status === "interrupted") return { note: "Interrupted before the end", noteCode: "interrupted" }
  if (item.runId !== null) return undefined
  if (item.status === "failed") return { note: "It could not be started" }
  if (projectStatus === "cancelled") return { note: "The project run was cancelled", noteCode: "cancelled" }
  return projectStatus === "interrupted"
    ? { note: "The project run was interrupted", noteCode: "interrupted" }
    : { note: "An earlier workflow stopped the project run", noteCode: "earlier-failure" }
}

/**
 * A finished run, or every workflow of a finished project run, as the list of
 * steps the Watch dialog plays. Built from the stored, masked runs each time it
 * is asked for; nothing is kept.
 */
export class RunFilmService {
  public constructor(private readonly deps: RunFilmDeps) {}

  public async get(workspaceId: string, runId: string): Promise<RunFilm> {
    const run = await this.deps.runs.get(workspaceId, runId)
    requireVideo(run)
    const current = this.deps.workflows.getByIdInWorkspace(run.workflowId, workspaceId)
    const ran = this.graphThatRan(run, current)
    const steps = await this.stepsOf(workspaceId, run, ran, current)
    const title = ran?.name ?? current?.name ?? run.workflowId
    const { note, part } = runEnding(run, steps.find((step) => step.outcome === "failed"))
    return {
      id: runId,
      title,
      project: null,
      parts: [{ workflowId: run.workflowId, name: title, runId, ...part }],
      environmentName: this.environmentName(run.selectedEnvironmentId),
      status: run.status,
      startedAt: run.startedAt ?? null,
      durationMs: run.duration ?? null,
      steps,
      note,
      versionKept: ran !== undefined,
    }
  }

  public async getProject(workspaceId: string, projectRunId: string): Promise<RunFilm> {
    const projectRun = await this.deps.projectRuns.get(workspaceId, projectRunId)
    if (projectRun.status === "pending" || projectRun.status === "running") throw new ValidationError("This project run has not finished yet.")
    const project = this.deps.collections.getById(projectRun.projectId)?.name ?? projectRun.projectId
    const films = await Promise.all(projectRun.items.map((item) => this.itemFilm(workspaceId, item)))
    return {
      id: projectRunId,
      title: project,
      project,
      parts: projectRun.items.map((item, index) => partOf(projectRun, item, films[index])),
      environmentName: this.environmentName(projectRun.environmentId),
      status: projectRun.status,
      startedAt: projectRun.startedAt,
      durationMs: projectRun.finishedAt === null ? null : Math.max(0, Date.parse(projectRun.finishedAt) - Date.parse(projectRun.startedAt)),
      steps: films.flatMap((film, part) => (film?.steps ?? []).map((step) => ({ ...step, part }))),
      note: null,
      versionKept: films.every((film) => film?.versionKept !== false),
    }
  }

  /** One workflow's film; undefined when it never ran or its run is no longer in the history. */
  private async itemFilm(workspaceId: string, item: ProjectRunItem): Promise<RunFilm | undefined> {
    if (item.runId === null) return undefined
    try {
      return await this.get(workspaceId, item.runId)
    } catch (error) {
      if (error instanceof NotFoundError) return undefined
      throw error
    }
  }

  private environmentName(environmentId: string | null | undefined): string | null {
    return environmentId ? (this.deps.environments.getById(environmentId)?.name ?? null) : null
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

  /** `callerId` is the calling node on the watched canvas; undefined for the watched run itself. */
  private async stepsOf(
    workspaceId: string,
    run: Run,
    ran: Graph | undefined,
    current: Workflow | undefined,
    callerId?: string,
  ): Promise<RunFilmStep[]> {
    // An edited workflow still names the steps it kept; what it checks may have changed.
    const names = new Map((ran ?? current)?.nodes.map((node) => [node.nodeId, ran === undefined ? withoutConfig(node) : node]))
    const executed = inStartOrder(run.results.filter(hasRun))
    const steps: RunFilmStep[] = []
    for (const result of executed) {
      const node = names.get(result.nodeId)
      if (!isStep(node)) continue
      const nodeId = callerId ?? result.nodeId
      const called = await this.calledSteps(workspaceId, result, nodeId)
      steps.push(...called)
      if (!callAddsStep(result.status, called)) continue
      steps.push({
        id: filmStepId(run.runId, result.nodeId),
        part: 0,
        nodeId,
        ...executedStep(run, result, node),
      })
    }
    return ran === undefined ? steps : [...steps, ...notRunSteps(run, ran, executed, callerId)]
  }

  /** A called workflow's own steps, when its run is still kept. A for-each call stays one step. */
  private async calledSteps(workspaceId: string, result: RunResult, nodeId: string): Promise<RunFilmStep[]> {
    const childRunId = result.subWorkflow?.forEach === undefined ? result.subWorkflow?.runId : undefined
    if (childRunId === undefined) return []
    try {
      const child = await this.deps.runs.get(workspaceId, childRunId)
      const current = this.deps.workflows.getByIdInWorkspace(child.workflowId, workspaceId)
      const ran = this.graphThatRan(child, current)
      return await this.stepsOf(workspaceId, child, ran, current, nodeId)
    } catch (error) {
      if (error instanceof NotFoundError) return []
      throw error
    }
  }
}

const OUTCOMES: Readonly<Record<RunFilm["status"], RunFilmPart["outcome"]>> = {
  completed: "passed",
  failed: "failed",
  cancelled: "not-run",
  interrupted: "not-run",
}

/** `Check order: total equals 42, received 41`; without a value to show, the step's own note. */
function failureLine(step: RunFilmStep): string {
  const check = step.checks.find((candidate) => candidate.outcome === "failed" && candidate.received !== undefined)
  const reason = check === undefined ? step.note : `${check.text}, received ${check.received}`
  return [step.name, reason].filter(Boolean).join(": ")
}

/** A project's workflow by the name and result the project run recorded; its own film says why it failed. */
function partOf(projectRun: ProjectRun, item: ProjectRunItem, film: RunFilm | undefined): RunFilmPart {
  const outcome = item.status === "completed" || item.status === "failed" ? OUTCOMES[item.status] : "not-run"
  return { workflowId: item.workflowId, name: item.workflowName || item.workflowId, runId: film === undefined ? null : item.runId, outcome, ...partNote(projectRun, item, film) }
}

function partNote(projectRun: ProjectRun, item: ProjectRunItem, film: RunFilm | undefined): Pick<RunFilmPart, "note" | "noteCode"> {
  const notRun = whyNotRun(projectRun.status, item)
  if (notRun !== undefined) return notRun
  if (film === undefined) return { note: "Its run is no longer in the history" }
  if (item.status === "failed") return { note: film.parts[0]!.note }
  const passed = film.steps.filter((step) => step.outcome === "passed").length
  return { note: `${passed} step${passed === 1 ? "" : "s"} passed` }
}

/** Results by start time; a result without one keeps the place it was stored in. */
function inStartOrder(results: readonly RunResult[]): RunResult[] {
  return [...results].sort((left, right) => (left.startedAt && right.startedAt ? left.startedAt.localeCompare(right.startedAt) : 0))
}

function withoutConfig(node: WorkflowNode): WorkflowNode {
  // A browser step's name is read from its config, and names only its target.
  return node.type === "browser" ? node : ({ ...node, config: undefined } as WorkflowNode)
}

function notRunSteps(
  run: Run,
  graph: Graph,
  executed: readonly RunResult[],
  callerId: string | undefined,
): RunFilmStep[] {
  const ran = new Set(executed.map((result) => result.nodeId))
  const nodes = new Map(graph.nodes.map((node) => [node.nodeId, node]))
  const blockers = executed
    .filter((result) => result.status === "failed")
    .map((result) => ({ name: stepName(nodes.get(result.nodeId), result.nodeId), blocks: downstreamOf(graph.edges, [result.nodeId]) }))
  // A rerun keeps the results of the steps before it from the run it reused.
  const entries = run.resumeFromNodeIds ?? []
  const inRerun = run.resumeFromRunId && entries.length > 0 ? downstreamOf(graph.edges, entries) : undefined
  const reasonFor = (nodeId: string): { note: string; noteCode: RunFilmStep["noteCode"] } => {
    const blocker = blockers.find((candidate) => candidate.blocks.has(nodeId))
    if (blocker !== undefined) return { note: `${blocker.name} failed`, noteCode: "earlier-failure" }
    if (inRerun !== undefined && !inRerun.has(nodeId)) return { note: "Not part of this rerun", noteCode: "not-in-rerun" }
    if (run.status === "cancelled") return { note: "The run was cancelled", noteCode: "cancelled" }
    if (run.status === "interrupted") return { note: "The run was interrupted", noteCode: "interrupted" }
    return { note: "Not on the path this run took", noteCode: "not-on-path" }
  }
  return graph.nodes
    .filter((node) => !ran.has(node.nodeId) && isStep(node))
    .map((node): RunFilmStep => {
      const name = stepName(node, node.nodeId)
      const { note, noteCode } = reasonFor(node.nodeId)
      return {
        id: filmStepId(run.runId, node.nodeId),
        part: 0,
        nodeId: callerId ?? node.nodeId,
        name,
        type: node.type,
        outcome: "not-run",
        durationMs: 0,
        caption: `${name} did not run: ${note}`,
        request: null,
        statusCode: null,
        statusText: null,
        attempts: 1,
        page: null,
        checks: [],
        saved: [],
        note,
        noteCode,
        screenshotId: null,
        footageId: null,
      }
    })
}
