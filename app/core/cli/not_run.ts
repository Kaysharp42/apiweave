import type { ProjectRun } from "@shared/types/ProjectRun"
import { projectOrder } from "@shared/order/project_order"
import type { CollectionRepository } from "../repositories/CollectionRepository"
import type { RunRepository } from "../repositories/RunRepository"
import type { WorkflowRepository } from "../repositories/WorkflowRepository"
import type { NotRunReason, ReportInput, WorkflowNotRun } from "../runner/reporters"

interface Repositories {
  readonly workflows: WorkflowRepository
  readonly runs: RunRepository
  readonly collections: CollectionRepository
}

interface Invocation {
  readonly workspaceId: string
  /** The projects it was meant to run; none when it runs one workflow. */
  readonly projectIds: ReadonlySet<string>
  /** The one workflow it was meant to run, when it is not a project. */
  readonly workflowId: string | undefined
  readonly bail: boolean
}

/** One workflow of the source, and why it never ran. */
export interface PlannedWorkflow {
  readonly workflowId: string
  readonly name: string
  readonly projectId: string | null
  readonly enabled: boolean
  /** Whether this invocation was meant to run it. */
  readonly selected: boolean
  /** Null when it ran, also when it only ran because another workflow called it. */
  readonly reason: NotRunReason | null
}

/** Every workflow of the source, in name order. */
export function planWorkflows(input: ReportInput, { workspaceId, projectIds, workflowId: picked, bail }: Invocation, { workflows, runs, collections }: Repositories): PlannedWorkflow[] {
  const all = workflows.listIdentities(workspaceId)
  const ran = runs.latestRunsByWorkflow(workspaceId, all.map((workflow) => workflow.workflowId))
  const projectRuns = projectRunsOf(input)

  /** Why nothing of an enabled workflow ran in a project that was meant to run. */
  const stoppedBy = (projectId: string): NotRunReason => {
    const own = projectRuns.filter((projectRun) => projectRun.projectId === projectId)
    // Projects run one after another: one that never started waited behind the last that did.
    const last = own.at(-1) ?? projectRuns.at(-1)
    if (last?.status === "cancelled" || last?.status === "interrupted") return "cancelled"
    return bail ? "bail" : "earlier-failure"
  }

  const reasonFor = (projectId: string | null, enabled: boolean): NotRunReason => {
    if (picked !== undefined) return "filtered"
    if (projectId === null) return "no-project"
    if (!enabled) return "disabled"
    return projectIds.has(projectId) ? stoppedBy(projectId) : "filtered"
  }

  const isEnabled = (workflowId: string, projectId: string): boolean =>
    projectOrder(collections.getById(projectId) ?? {}, [{ workflowId }]).every((row) => row.enabled)

  return all.map(({ workflowId, name, collectionId: projectId }) => {
    const enabled = projectId === null || isEnabled(workflowId, projectId)
    return {
      workflowId,
      name,
      projectId,
      enabled,
      selected: picked === undefined ? projectId !== null && enabled && projectIds.has(projectId) : workflowId === picked,
      reason: ran.has(workflowId) ? null : reasonFor(projectId, enabled),
    }
  })
}

/** The planned workflows that never ran, for the HTML report. */
export function workflowsNotRun(plan: readonly PlannedWorkflow[], collections: CollectionRepository): WorkflowNotRun[] {
  return plan.flatMap(({ workflowId, name, projectId, reason }) =>
    reason === null ? [] : [{ workflowId, name, projectName: projectId === null ? null : collections.getById(projectId)?.name ?? null, reason }])
}

export function projectRunsOf(input: ReportInput): readonly ProjectRun[] {
  switch (input.kind) {
    case "project":
      return [input.projectRun]
    case "iterations":
      return input.iterations.flatMap(projectRunsOf)
    case "projects":
      return input.projects.flatMap(projectRunsOf)
    case "run":
    case "load":
      return []
  }
}
