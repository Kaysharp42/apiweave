import type { Collection } from "@shared/types/Collection"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { RunOverview } from "@shared/types/RunOverview"
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup"
import type { RunOverviewMark } from "@shared/types/RunOverviewMark"
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow"
import type {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RecentRunRow,
  RunRepository,
  WorkflowIdentity,
  WorkflowRepository,
} from "../repositories"
import { NotFoundError } from "../ipc/errors"
import {
  computeRunPace,
  RUN_OVERVIEW_MAX_RUNS,
  RUN_OVERVIEW_PACE_RECENT_RUNS,
  RUN_OVERVIEW_PACE_WINDOW_MS,
} from "./run_pace"
import type { ScopeResolver } from "./scope_resolver"

export {
  RUN_OVERVIEW_MAX_RUNS,
  RUN_OVERVIEW_PACE_FLAKY_FLIPS,
  RUN_OVERVIEW_PACE_MIN_PASSES,
  RUN_OVERVIEW_PACE_RECENT_RUNS,
  RUN_OVERVIEW_PACE_SLOWER_MIN_DELTA_MS,
  RUN_OVERVIEW_PACE_SLOWER_RATIO,
  RUN_OVERVIEW_PACE_WINDOW_MS,
} from "./run_pace"

/** How far back the default environment is chosen from: the one with the most runs in this window. */
const DEFAULT_ENVIRONMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface RunOverviewRequest {
  /** Filter to one environment; null covers every environment; omitted uses the default environment. */
  readonly environmentId?: string | null
  /** Marks per strip, 1 to {@link RUN_OVERVIEW_MAX_RUNS}; omitted is the maximum. */
  readonly runsPerWorkflow?: number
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
    const environmentIds = new Set(this.deps.environments.listByWorkspace(workspaceId).items.map((environment) => environment.environmentId))
    const defaultEnvironmentId = this.defaultEnvironment(workspaceId, environmentIds, now)
    const environmentId = request.environmentId === undefined ? defaultEnvironmentId : request.environmentId
    if (environmentId !== null && !environmentIds.has(environmentId)) {
      throw new NotFoundError(`environment ${environmentId} not found`)
    }
    const runsPerWorkflow = Math.min(RUN_OVERVIEW_MAX_RUNS, Math.max(1, request.runsPerWorkflow ?? RUN_OVERVIEW_MAX_RUNS))
    const filter = environmentId ?? undefined
    const paceSince = new Date(now.getTime() - RUN_OVERVIEW_PACE_WINDOW_MS).toISOString()

    const recent = groupBy(this.deps.runs.listRecentRunsByWorkflow(workspaceId, runsPerWorkflow, filter), (row) => row.workflowId)
    const passing = groupBy(
      this.deps.runs.listPassingDurations(workspaceId, paceSince, RUN_OVERVIEW_PACE_RECENT_RUNS),
      (row) => row.workflowId,
    )
    const projects = this.deps.collections.listByWorkspace(workspaceId).items
    const projectRuns = groupBy(
      this.deps.projectRuns.listRecentByProjects(projects.map((project) => project.collectionId), runsPerWorkflow, filter),
      (projectRun) => projectRun.projectId,
    )
    const identities = this.deps.workflows.listIdentities(workspaceId)
    const projectIds = new Set(projects.map((project) => project.collectionId))

    const workflowOf = (identity: WorkflowIdentity, skipped: readonly RunOverviewMark[]): RunOverviewWorkflow => {
      const runMarks = (recent.get(identity.workflowId) ?? []).map(runMark)
      const marks = [...runMarks, ...skipped].sort(byTime).slice(-runsPerWorkflow)
      const pace = computeRunPace({
        marks,
        passing: passing.get(identity.workflowId) ?? [],
        environmentId,
        now,
      })
      return { workflowId: identity.workflowId, name: identity.name, lastRunAt: newest(runMarks), marks, pace }
    }

    const groups: RunOverviewGroup[] = projects.map((project) => {
      const runs = projectRuns.get(project.collectionId) ?? []
      const members = identities.filter((identity) => identity.collectionId === project.collectionId)
      const workflows = sortLatestFirst(
        inProjectOrder(project, members).map((identity) => workflowOf(identity, skippedMarks(runs, identity.workflowId))),
      )
      const marks = runs.map(projectRunMark).sort(byTime)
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

    return { workspaceId, environmentId, defaultEnvironmentId, runsPerWorkflow, groups: sortLatestFirst(groups, (group) => group.name ?? "") }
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
  )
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
