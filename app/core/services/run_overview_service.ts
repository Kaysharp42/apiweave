import type { Collection } from "@shared/types/Collection"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { RunOverview } from "@shared/types/RunOverview"
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup"
import type { RunOverviewMark } from "@shared/types/RunOverviewMark"
import type { RunOperations } from "@shared/types/RunOperations"
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow"
import type { RunWorkflowDetail } from "@shared/types/RunWorkflowDetail"
import type { RunWorkflowEditMarker } from "@shared/types/RunWorkflowEditMarker"
import type { RunWorkflowRun } from "@shared/types/RunWorkflowRun"
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary"
import type {
  CollectionRepository,
  EnvironmentRepository,
  PassingNodeDurationRow,
  ProjectRunRepository,
  RecentRunRow,
  RunNodeTimingRow,
  RunRepository,
  WorkflowIdentity,
  WorkflowRepository,
} from "../repositories"
import { NotFoundError } from "../ipc/errors"
import {
  computeRunPace,
  latestRunEnvironment,
  median,
  RUN_OVERVIEW_MAX_RUNS,
  RUN_OVERVIEW_PACE_MIN_PASSES,
  RUN_OVERVIEW_PACE_RECENT_RUNS,
  RUN_OVERVIEW_PACE_WINDOW_MS,
} from "./run_pace"
import { aggregateOperations } from "./run_operations"
import type { ScopeResolver } from "./scope_resolver"

export { RUN_OVERVIEW_MAX_RUNS } from "./run_pace"

/** How far back the default environment is chosen from: the one with the most runs in this window. */
const DEFAULT_ENVIRONMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface RunOverviewRequest {
  /** Filter to one environment; null covers every environment; omitted uses the default environment. */
  readonly environmentId?: string | null
  /** Marks per strip, 1 to {@link RUN_OVERVIEW_MAX_RUNS}; omitted is the maximum. */
  readonly runsPerWorkflow?: number
  /**
   * Read only these workflows (those that exist in the workspace): every query
   * is scoped to them, so the cost follows their runs, not the workspace's.
   * Only their groups are returned, each listing just the named workflows.
   */
  readonly workflowIds?: readonly string[]
}

export interface RunOverviewDeps {
  readonly runs: RunRepository
  readonly workflows: WorkflowRepository
  readonly collections: CollectionRepository
  readonly projectRuns: ProjectRunRepository
  readonly environments: EnvironmentRepository
  readonly scopeResolver: ScopeResolver
  /** The clock the default environment's 7-day window is measured from. */
  readonly now?: () => Date
}

/**
 * A workspace's recent runs by project and workflow, latest run first: the
 * Home page, and the agent tool that answers "what is failing here".
 *
 * Reads only summary columns — never node results, variables or bodies — in a
 * fixed number of queries whatever the workspace holds: one for workflow
 * names, one for every workflow's recent runs, one for every project's.
 *
 * Plain Node, no Electron, like every service the CLI may share.
 */
export class RunOverviewService {
  public constructor(private readonly deps: RunOverviewDeps) {}

  public async get(workspaceId: string, request: RunOverviewRequest = {}): Promise<RunOverview> {
    await this.deps.scopeResolver.assertWorkspaceVisible(workspaceId)
    const now = this.deps.now?.() ?? new Date()
    const environmentId = this.resolveEnvironment(workspaceId, request.environmentId, now)
    const runsPerWorkflow = Math.min(RUN_OVERVIEW_MAX_RUNS, Math.max(1, request.runsPerWorkflow ?? RUN_OVERVIEW_MAX_RUNS))
    const filter = environmentId ?? undefined
    const paceSince = new Date(now.getTime() - RUN_OVERVIEW_PACE_WINDOW_MS).toISOString()
    const scope = request.workflowIds === undefined ? undefined : [...new Set(request.workflowIds)]

    const identities = this.deps.workflows.listIdentities(workspaceId, scope)
    // Only the named workflows are read from here on; a scoped read of ids that
    // do not exist reads no runs at all.
    const readIds = scope === undefined ? undefined : identities.map((identity) => identity.workflowId)

    // Pace (flaky, flips, failingSince) is judged on the full history window,
    // so what a caller asks to see never changes the verdict: only the marks
    // returned are trimmed to `runsPerWorkflow`.
    const recent = groupBy(this.deps.runs.listRecentRunsByWorkflow(workspaceId, RUN_OVERVIEW_MAX_RUNS, filter, readIds), (row) => row.workflowId)
    const passing = groupBy(
      this.deps.runs.listPassingDurations(workspaceId, paceSince, RUN_OVERVIEW_PACE_RECENT_RUNS, filter, readIds),
      (row) => row.workflowId,
    )
    const allProjects = this.deps.collections.listByWorkspace(workspaceId).items
    const projectIds = new Set(allProjects.map((project) => project.collectionId))
    // A scoped read returns only the projects its workflows belong to.
    const scopedCollections = new Set(identities.map((identity) => identity.collectionId))
    const projects = scope === undefined ? allProjects : allProjects.filter((project) => scopedCollections.has(project.collectionId))
    const projectRuns = groupBy(
      this.deps.projectRuns.listRecentByProjects(projects.map((project) => project.collectionId), RUN_OVERVIEW_MAX_RUNS, filter),
      (projectRun) => projectRun.projectId,
    )

    const workflowOf = (identity: WorkflowIdentity, skipped: readonly RunOverviewMark[]): RunOverviewWorkflow => {
      // Reverse newest-first rows before the stable time sort so ties keep history's newest mark last.
      const runMarks = (recent.get(identity.workflowId) ?? []).map(runMark).reverse()
      const allMarks = [...runMarks, ...skipped].sort(byTime).slice(-RUN_OVERVIEW_MAX_RUNS)
      const pace = computeRunPace({
        marks: allMarks,
        passing: passing.get(identity.workflowId) ?? [],
        environmentId,
        now,
      })
      return {
        workflowId: identity.workflowId,
        name: identity.name,
        lastRunAt: newest(runMarks),
        marks: allMarks.slice(-runsPerWorkflow),
        pace,
      }
    }

    const groups: RunOverviewGroup[] = projects.map((project) => {
      const runs = projectRuns.get(project.collectionId) ?? []
      const members = identities.filter((identity) => identity.collectionId === project.collectionId)
      const workflows = sortLatestFirst(
        inProjectOrder(project, members).map((identity) => workflowOf(identity, skippedMarks(runs, identity.workflowId))),
      )
      const marks = runs.map(projectRunMark).reverse().slice(-runsPerWorkflow)
      return {
        projectId: project.collectionId,
        name: project.name,
        lastRunAt: latest([newest(marks), ...workflows.map((workflow) => workflow.lastRunAt)]),
        marks,
        latestProjectRun: runs[0] ?? null,
        workflows,
      }
    })
    const loose = identities.filter((identity) => identity.collectionId === null || !projectIds.has(identity.collectionId))
    if (loose.length > 0) {
      const workflows = sortLatestFirst(loose.map((identity) => workflowOf(identity, [])))
      groups.push({
        projectId: null,
        name: null,
        lastRunAt: latest(workflows.map((workflow) => workflow.lastRunAt)),
        marks: [],
        latestProjectRun: null,
        workflows,
      })
    }

    return { workspaceId, environmentId, runsPerWorkflow, groups: sortLatestFirst(groups, (group) => group.name ?? "") }
  }

  /**
   * Recent API operations by call activity: operation identity, callers,
   * latency per 3-hour slot over the last 7 days, the workflow pace rule per
   * operation and call/failure counts. Same environment defaults and per-
   * workflow run cap as {@link get}; node timings are read without bodies.
   */
  public async operations(workspaceId: string, request: RunOverviewRequest = {}): Promise<RunOperations> {
    await this.deps.scopeResolver.assertWorkspaceVisible(workspaceId)
    const now = this.deps.now?.() ?? new Date()
    const environmentId = this.resolveEnvironment(workspaceId, request.environmentId, now)
    const runsPerWorkflow = Math.min(RUN_OVERVIEW_MAX_RUNS, Math.max(1, request.runsPerWorkflow ?? RUN_OVERVIEW_MAX_RUNS))
    const filter = environmentId ?? undefined
    const workflows = this.deps.workflows.listByWorkspace(workspaceId, true).items
    const timings = this.deps.runs.listOperationNodeTimings(workspaceId, runsPerWorkflow, filter)
    return {
      workspaceId,
      environmentId,
      operations: aggregateOperations({ workflows, timings, environmentId, now }),
    }
  }

  /**
   * The expanded Home row for one workflow, read on demand: the same marks and
   * environment semantics as the overview, per-step timings for the displayed
   * runs (skips excluded) and edit markers between adjacent runs whose
   * workflow revision changed. The overview itself stays summary-only.
   */
  public async workflowDetail(
    workspaceId: string,
    workflowId: string,
    request: RunOverviewRequest = {},
  ): Promise<RunWorkflowDetail> {
    await this.deps.scopeResolver.assertWorkspaceVisible(workspaceId)
    const now = this.deps.now?.() ?? new Date()
    const environmentId = this.resolveEnvironment(workspaceId, request.environmentId, now)
    const runsPerWorkflow = Math.min(RUN_OVERVIEW_MAX_RUNS, Math.max(1, request.runsPerWorkflow ?? RUN_OVERVIEW_MAX_RUNS))
    const workflow = this.deps.workflows.getByIdInWorkspace(workflowId, workspaceId)
    if (workflow === undefined) throw new NotFoundError("workflow not found")
    const filter = environmentId ?? undefined

    const recent = this.deps.runs
      .listRecentRunsByWorkflow(workspaceId, runsPerWorkflow, filter, [workflowId])
      .map(runMark)
      .reverse()
    const project =
      workflow.collectionId == null ? undefined : this.deps.collections.getById(workflow.collectionId)
    const skipped =
      project === undefined || project.workspaceId !== workspaceId
        ? []
        : skippedMarks(this.deps.projectRuns.listRecentByProjects([project.collectionId], runsPerWorkflow, filter), workflowId)
    const marks = [...recent, ...skipped].sort(byTime).slice(-runsPerWorkflow)
    const displayedMarks = marks.filter(
      (mark): mark is RunOverviewMark & { readonly runId: string } =>
        mark.runId !== null && mark.status !== "skipped",
    )
    const timings =
      displayedMarks.length === 0
        ? []
        : this.deps.runs.listNodeTimings(
            workspaceId,
            workflowId,
            displayedMarks.map((mark) => mark.runId),
          )
    const targetEnvironmentId = environmentId ?? latestRunEnvironment(marks)
    const since = new Date(now.getTime() - RUN_OVERVIEW_PACE_WINDOW_MS).toISOString()
    const until = now.toISOString()
    const passingNodeRows =
      timings.length === 0
        ? []
        : this.deps.runs.listPassingNodeDurations(workspaceId, workflowId, since, until, targetEnvironmentId)
    const usualByNode = usualStepMedians(passingNodeRows)
    const timingsByRun = groupBy(timings, (row) => row.runId)

    const runs: RunWorkflowRun[] = displayedMarks.map((mark) => ({
      runId: mark.runId,
      steps: (timingsByRun.get(mark.runId) ?? [])
        .slice()
        .sort((left, right) => left.order - right.order)
        .map((row: RunNodeTimingRow) => ({
          nodeId: row.nodeId,
          status: row.status,
          durationMs: row.durationMs,
          order: row.order,
          usualMs: usualByNode.get(row.nodeId) ?? null,
        })),
    }))

    const revisions = this.deps.workflows.revisions.list(workflowId)
    const nodeLabels: Record<string, string> = {}
    for (const node of workflow.nodes) {
      if (node.label) nodeLabels[node.nodeId] = node.label
    }
    return {
      workspaceId,
      workflowId,
      name: workflow.name,
      environmentId,
      runsPerWorkflow,
      marks,
      runs,
      editMarkers: editMarkersOf(marks, revisions),
      nodeLabels,
    }
  }

  /**
   * The environment a read is filtered to: the requested one, which must exist;
   * null for every environment; the default only when none was requested, so
   * a caller that names its environment never pays for the 7-day run count.
   */
  private resolveEnvironment(workspaceId: string, requested: string | null | undefined, now: Date): string | null {
    const environmentIds = new Set(
      this.deps.environments.listByWorkspace(workspaceId).items.map((environment) => environment.environmentId),
    )
    const environmentId = requested === undefined ? this.defaultEnvironment(workspaceId, environmentIds, now) : requested
    if (environmentId !== null && !environmentIds.has(environmentId)) {
      throw new NotFoundError(`environment ${environmentId} not found`)
    }
    return environmentId
  }

  /** The workspace environment with the most runs in the last 7 days; null when none ran against one. */
  private defaultEnvironment(workspaceId: string, environmentIds: ReadonlySet<string>, now: Date): string | null {
    const since = new Date(now.getTime() - DEFAULT_ENVIRONMENT_WINDOW_MS).toISOString()
    return this.deps.runs.countRunsByEnvironment(workspaceId, since).find((entry) => environmentIds.has(entry.environmentId))?.environmentId ?? null
  }
}

function runMark(row: RecentRunRow): RunOverviewMark {
  return {
    runId: row.runId,
    projectRunId: row.startedBy?.kind === "project" ? row.startedBy.projectRunId : null,
    status: row.status,
    trigger: row.trigger,
    at: row.startedAt ?? row.createdAt,
    durationMs: row.duration,
    environmentId: row.environmentId,
    startedBy: row.startedBy,
    failureMessage: row.status === "failed" ? row.failureMessage : null,
    workflowRev: row.workflowRev,
    iterationCount: Math.max(1, row.iterationCount),
  }
}

function projectRunMark(projectRun: ProjectRun): RunOverviewMark {
  return {
    runId: null,
    projectRunId: projectRun.projectRunId,
    status: projectRun.status,
    trigger: projectRun.trigger,
    at: projectRun.startedAt,
    durationMs: projectRun.finishedAt === null ? null : Math.max(0, Date.parse(projectRun.finishedAt) - Date.parse(projectRun.startedAt)),
    environmentId: projectRun.environmentId,
    startedBy: null,
    failureMessage: null,
    workflowRev: null,
    iterationCount: 1,
  }
}

/** A mark for each project run that stopped before reaching `workflowId`: it has no run of its own to show. */
function skippedMarks(projectRuns: readonly ProjectRun[], workflowId: string): RunOverviewMark[] {
  return projectRuns.flatMap((projectRun) =>
    projectRun.items
      .filter((item) => item.workflowId === workflowId && item.status === "skipped")
      .map((): RunOverviewMark => ({ ...projectRunMark(projectRun), status: "skipped", durationMs: null })),
  ).reverse()
}

/** A project's members in its saved run order, then any not in that order by name. */
function inProjectOrder(project: Collection, members: readonly WorkflowIdentity[]): WorkflowIdentity[] {
  const position = new Map(project.workflowOrder.map((entry) => [entry.workflowId, entry.order]))
  return [...members].sort((left, right) => (position.get(left.workflowId) ?? Infinity) - (position.get(right.workflowId) ?? Infinity))
}

/**
 * Newest run first; what never ran goes last, keeping the order it came in.
 * `name` breaks ties between things that never ran, when the caller has no order of its own.
 */
function sortLatestFirst<T extends { readonly lastRunAt: string | null }>(items: readonly T[], name?: (item: T) => string): T[] {
  return [...items].sort((left, right) => {
    if (left.lastRunAt !== null && right.lastRunAt !== null) return right.lastRunAt.localeCompare(left.lastRunAt)
    if (left.lastRunAt !== null) return -1
    if (right.lastRunAt !== null) return 1
    return name === undefined ? 0 : name(left).localeCompare(name(right))
  })
}

function byTime(left: RunOverviewMark, right: RunOverviewMark): number {
  return left.at.localeCompare(right.at)
}

function newest(marks: readonly RunOverviewMark[]): string | null {
  return latest(marks.map((mark) => mark.at))
}

function latest(times: readonly (string | null)[]): string | null {
  return times.reduce<string | null>((best, time) => (time !== null && (best === null || time > best) ? time : best), null)
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const list = groups.get(key(item))
    if (list === undefined) groups.set(key(item), [item])
    else list.push(item)
  }
  return groups
}

/** Per-node median over passing samples, with the same minimum sample count as the workflow's usualMs. */
function usualStepMedians(rows: readonly PassingNodeDurationRow[]): ReadonlyMap<string, number> {
  const byNode = groupBy(rows, (row) => row.nodeId)
  const medians = new Map<string, number>()
  for (const [nodeId, samples] of byNode) {
    if (samples.length >= RUN_OVERVIEW_PACE_MIN_PASSES) {
      medians.set(nodeId, median(samples.map((sample) => sample.durationMs)))
    }
  }
  return medians
}

/**
 * Edit markers between adjacent workflow runs whose recorded revision differs.
 * A revision row is the workflow just before a write, so the writer of a
 * change into `afterRev` is a row with `beforeRev <= workflowRev < afterRev`.
 * Only revisions inside that interval can name the writer; when none is
 * retained, or the revisions go backwards, the marker stays unknown. Partial
 * interval coverage keeps the latest in-interval writer and time but marks the
 * marker approximate rather than exact.
 */
function editMarkersOf(
  marks: readonly RunOverviewMark[],
  revisions: readonly WorkflowRevisionSummary[],
): RunWorkflowEditMarker[] {
  const runMarks = marks.filter(
    (mark): mark is RunOverviewMark & { readonly runId: string } =>
      mark.runId !== null && mark.status !== "skipped",
  )
  const markers: RunWorkflowEditMarker[] = []
  for (let index = 1; index < runMarks.length; index += 1) {
    const previous = runMarks[index - 1]
    const current = runMarks[index]
    if (previous === undefined || current === undefined) continue
    const beforeRev = previous.workflowRev
    const afterRev = current.workflowRev
    if (beforeRev === null || afterRev === null) continue
    if (beforeRev === afterRev) continue

    const base = {
      beforeRunId: previous.runId,
      afterRunId: current.runId,
      beforeRev,
      afterRev,
    }
    if (afterRev < beforeRev) {
      markers.push({ ...base, source: null, at: null, approximate: true })
      continue
    }
    const intervalSize = afterRev - beforeRev
    const inRange = revisions.filter((revision) => revision.workflowRev >= beforeRev && revision.workflowRev < afterRev)
    const latest = latestRevision(inRange)
    if (latest === null) {
      markers.push({ ...base, source: null, at: null, approximate: true })
      continue
    }
    const covered = new Set(inRange.map((revision) => revision.workflowRev)).size
    markers.push({
      ...base,
      source: latest.source,
      at: latest.createdAt,
      approximate: covered < intervalSize,
    })
  }
  return markers
}

function latestRevision(revisions: readonly WorkflowRevisionSummary[]): WorkflowRevisionSummary | null {
  let latest: WorkflowRevisionSummary | null = null
  for (const revision of revisions) {
    if (
      latest === null ||
      revision.workflowRev > latest.workflowRev ||
      (revision.workflowRev === latest.workflowRev && revision.createdAt > latest.createdAt)
    ) {
      latest = revision
    }
  }
  return latest === null ? null : latest
}
