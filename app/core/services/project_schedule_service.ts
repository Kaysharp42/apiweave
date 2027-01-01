import type { Collection } from "@shared/types/Collection"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { ProjectSchedule } from "@shared/types/ProjectSchedule"
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave"
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse"
import { SCHEDULE_SAVE_CONFLICT_MESSAGE } from "@shared/constants/schedule"
import { nextTime } from "@shared/schedule/next_time"
import type { CollectionRepository, ProjectRunRepository } from "../repositories"
import type { ProjectScheduleRepository, StoredSchedule } from "../repositories/ProjectScheduleRepository"
import type { ProjectRunner } from "../runner/project_runner"
import { readSecretUse, secretUseFingerprint, type SecretUseSources } from "../runner/secret_use"
import { ConflictError, NotFoundError } from "../ipc/errors"
import { getLogger } from "../logging/logger"
import type { ProjectRunService } from "./project_run_service"
import type { ScopeResolver } from "./scope_resolver"

const log = getLogger("schedule")

const TICK_MS = 20_000
/** A time that passed longer ago than this is not run: the app was closed, or the computer asleep. */
const LATE_MS = 5 * 60_000

export interface ProjectScheduleDeps {
  readonly schedules: ProjectScheduleRepository
  readonly projectRuns: Pick<ProjectRunRepository, "listNonTerminal">
  readonly projectRunService: Pick<ProjectRunService, "assertInputs">
  readonly runner: Pick<ProjectRunner, "start" | "planFor">
  readonly collections: Pick<CollectionRepository, "getById">
  readonly scopeResolver: Pick<ScopeResolver, "assertWorkspaceVisible">
  /** What a run's own gate reads, so that a preview says what the gate will find. */
  readonly sources: SecretUseSources
  /** A scheduled run ended `failed`. Nothing is told of one that passed. */
  readonly onFailed?: (projectRun: ProjectRun, projectName: string) => void
}

/**
 * A project's schedule, and the timer that starts it. Only the person's own
 * interfaces reach this, never the router. A time is claimed before its run
 * starts, so none runs twice; one that passed is not caught up.
 */
export class ProjectScheduleService {
  private timer: ReturnType<typeof setInterval> | undefined
  private started = false
  private disposed = false

  constructor(private readonly deps: ProjectScheduleDeps) {}

  async get(workspaceId: string, projectId: string): Promise<ProjectSchedule | null> {
    await this.mustGetProject(workspaceId, projectId)
    const stored = this.deps.schedules.get(projectId)
    if (stored === undefined) return null
    let changed = false
    if (stored.enabled) {
      try {
        const uses = await this.preview(workspaceId, projectId, stored.environmentId)
        changed = uses.some((use) => !isAllowed(use, stored.consent))
      } catch (error) {
        // The card has its own sentence for an environment or workflow it cannot read.
        log.debug("could not compare what the schedule would send", error)
      }
    }
    return shown(stored, changed)
  }

  /** The workflows a scheduled run would send secrets from, with what and where. */
  async preview(workspaceId: string, projectId: string, environmentId: string | null): Promise<ScheduleSecretUse[]> {
    await this.mustGetProject(workspaceId, projectId)
    const uses: ScheduleSecretUse[] = []
    for (const { workflowId, workflowName } of this.deps.runner.planFor(workspaceId, projectId).items) {
      const workflow = this.deps.sources.workflows.getByIdInWorkspace(workflowId, workspaceId)
      if (workflow === undefined) throw new NotFoundError("workflow not found")
      const { use } = await readSecretUse(this.deps.sources, { workflow, workflowId, workspaceId, environmentId })
      if (use.secretNames.length === 0) continue
      uses.push({
        workflowId,
        workflowName,
        secretNames: [...use.secretNames].sort(),
        destinations: [...use.destinations].sort(),
        runsScripts: use.runsScripts,
      })
    }
    return uses
  }

  /** Saving an enabled schedule is the consent for what `shown` lists, and for nothing else. */
  async save(request: ProjectScheduleSave): Promise<ProjectSchedule> {
    const { workspaceId, projectId, environmentId, timing, enabled } = request
    await this.mustGetProject(workspaceId, projectId)
    // Off allows nothing, and must work whatever became of the workflows.
    const uses = enabled ? await this.preview(workspaceId, projectId, environmentId) : []
    if (enabled && comparable(uses) !== comparable(request.shown)) {
      throw new ConflictError(SCHEDULE_SAVE_CONFLICT_MESSAGE)
    }
    this.deps.schedules.save({
      projectId,
      timing,
      environmentId,
      enabled,
      nextAt: enabled ? nextTime(timing, new Date()).toISOString() : null,
      missed: null,
      consent: uses.map(({ workflowName: _, ...use }) => use),
    })
    this.watch()
    return shown(this.deps.schedules.get(projectId)!, false)
  }

  async remove(workspaceId: string, projectId: string): Promise<void> {
    await this.mustGetProject(workspaceId, projectId)
    this.deps.schedules.delete(projectId)
    this.watch()
  }

  start(): void {
    this.started = true
    this.watch()
    if (this.timer !== undefined) void this.tick()
  }

  /** Nothing starts after this. */
  dispose(): void {
    this.disposed = true
    this.watch()
  }

  /** Starts what is due. Never rejects: one schedule's failure stops neither the others nor the timer. */
  async tick(): Promise<void> {
    if (this.disposed) return
    try {
      const now = new Date()
      const due = this.deps.schedules.due(now.toISOString())
      // Claimed before anything is awaited or started: no other tick, and no start of the app after a crash, sees this time again.
      for (const { projectId, timing } of due) this.deps.schedules.markNext(projectId, nextTime(timing, now).toISOString())
      await Promise.all(due.map((schedule) => this.runClaimed(schedule, now)))
      this.watch()
    } catch (error) {
      log.warn("could not look for due schedules", error)
    }
  }

  private async runClaimed(schedule: StoredSchedule, now: Date): Promise<void> {
    const { projectId, environmentId } = schedule
    const at = schedule.nextAt!
    const miss = (reason: NonNullable<ProjectSchedule["missed"]>["reason"]): void => this.deps.schedules.markMissed(projectId, { at, reason })
    try {
      if (now.getTime() - Date.parse(at) > LATE_MS) return miss("closed")
      const project = this.mustBeThere(projectId)
      const { workspaceId } = project
      const running = (): boolean => this.deps.projectRuns.listNonTerminal().some((run) => run.projectId === projectId)
      if (running()) return miss("running")
      await this.deps.projectRunService.assertInputs(workspaceId, projectId, environmentId)
      if (this.disposed) return
      // Again: the person may have started it while the values were read.
      if (running()) return miss("running")
      const { done } = this.deps.runner.start({
        workspaceId,
        projectId,
        environmentId,
        consent: new Map(schedule.consent.map((use) => [use.workflowId, use])),
      })
      this.deps.schedules.markMissed(projectId, null)
      void done.then((projectRun) => {
        if (projectRun.status === "failed" && !this.disposed) this.deps.onFailed?.(projectRun, project.name)
      }).catch((error: unknown) => log.warn("could not report a failed scheduled run", error))
    } catch (error) {
      if (this.disposed) return
      log.warn(`schedule of project ${projectId} could not start: ${error instanceof Error ? error.message : String(error)}`)
      miss("refused")
    }
  }

  /** The timer runs only while there is an enabled schedule to look for. */
  private watch(): void {
    const wanted = this.started && !this.disposed && this.deps.schedules.hasEnabled()
    if (wanted) this.timer ??= setInterval(() => void this.tick(), TICK_MS)
    else if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  private mustBeThere(projectId: string): Collection {
    const project = this.deps.collections.getById(projectId)
    if (project === undefined) throw new NotFoundError(`project ${projectId} not found`)
    return project
  }

  /** As the router checks: the workspace, and that the project is in it. */
  private async mustGetProject(workspaceId: string, projectId: string): Promise<void> {
    await this.deps.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (this.mustBeThere(projectId).workspaceId !== workspaceId) throw new NotFoundError(`project ${projectId} not found`)
  }
}

/** A stored schedule as the page sees it: what its last save allowed, and whether that still covers what it sends. */
function shown({ consent, ...schedule }: StoredSchedule, changed: boolean): ProjectSchedule {
  return { ...schedule, allowed: [...consent], changed }
}

/** Whether one workflow's use is covered by what the last save allowed. */
function isAllowed(use: ScheduleSecretUse, consent: StoredSchedule["consent"]): boolean {
  const allowed = consent.find((entry) => entry.workflowId === use.workflowId)
  return allowed !== undefined && secretUseFingerprint(allowed) === secretUseFingerprint(use)
}

/** Two lists allow the same when these are equal: names and order do not count. */
function comparable(uses: readonly ScheduleSecretUse[]): string {
  return JSON.stringify(uses.map((use) => JSON.stringify([use.workflowId, secretUseFingerprint(use)])).sort())
}
