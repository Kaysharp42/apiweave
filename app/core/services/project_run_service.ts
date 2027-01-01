import type { ProjectRun } from "@shared/types/ProjectRun"
import type { CollectionRepository, ProjectRunRepository } from "../repositories"
import type { ProjectRunner } from "../runner/project_runner"
import { NotFoundError } from "../ipc/errors"
import type { ScopeResolver } from "./scope_resolver"
import { refuseMissingInputs, type RunInputGate } from "./run_service"

/**
 * Workspace-scoped project runs: authorizes, then hands execution to the
 * {@link ProjectRunner}. A project run belongs to its project, so every read
 * checks that project is in the caller's workspace.
 */
export class ProjectRunService {
  constructor(
    private readonly runner: ProjectRunner,
    private readonly projectRuns: ProjectRunRepository,
    private readonly collections: CollectionRepository,
    private readonly scopeResolver: ScopeResolver,
    private readonly inputs?: RunInputGate,
  ) {}

  /**
   * Starts the run and returns at once with it `running`; progress arrives through the runner's `onChange`.
   * Refused before anything is sent when any workflow it would run reads an environment variable that is not set, or a secret that is not set or is empty.
   */
  async start(workspaceId: string, projectId: string, environmentId: string | null, agent?: string): Promise<ProjectRun> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    await this.assertInputs(workspaceId, projectId, environmentId, agent)
    return this.runner.start({ workspaceId, projectId, environmentId, ...(agent !== undefined ? { agent } : {}) }).projectRun
  }

  /** Throws when any workflow a run of the project would run lacks a value it reads. */
  async assertInputs(workspaceId: string, projectId: string, environmentId: string | null, agent?: string): Promise<void> {
    const inputs = this.inputs
    if (inputs === undefined) return
    const { name, items } = this.runner.planFor(workspaceId, projectId)
    const checks = await Promise.all(items.map((item) => inputs.check(workspaceId, item.workflowId, environmentId)))
    refuseMissingInputs(inputs, { kind: "project", name }, checks, agent)
  }

  /** Asks a live project run to stop and returns its record; the cancelled state follows once its current workflow run stops. */
  async cancel(workspaceId: string, projectRunId: string): Promise<ProjectRun> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, projectRunId)
    this.runner.cancel(projectRunId)
    return this.mustGet(workspaceId, projectRunId)
  }

  async get(workspaceId: string, projectRunId: string): Promise<ProjectRun> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.mustGet(workspaceId, projectRunId)
  }

  async list(workspaceId: string, projectId: string): Promise<{ items: readonly ProjectRun[]; total: number }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGetProject(workspaceId, projectId)
    const items = this.projectRuns.listByProject(projectId)
    return { items, total: items.length }
  }

  private mustGet(workspaceId: string, projectRunId: string): ProjectRun {
    const projectRun = this.projectRuns.getById(projectRunId)
    if (projectRun === undefined) throw new NotFoundError(`project run ${projectRunId} not found`)
    this.mustGetProject(workspaceId, projectRun.projectId, `project run ${projectRunId} not found`)
    return projectRun
  }

  private mustGetProject(workspaceId: string, projectId: string, message = `project ${projectId} not found`): void {
    const project = this.collections.getById(projectId)
    if (project === undefined || project.workspaceId !== workspaceId) throw new NotFoundError(message)
  }
}
