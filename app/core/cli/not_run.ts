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
  /** The projects it was meant to run; none when `--workflow` picked one workflow. */
  readonly projectIds: ReadonlySet<string>
  readonly pickedWorkflow: boolean
  readonly bail: boolean
}

/**
 * The workflows of the source that never ran, each with the reason, in name
 * order. One that only ran because another workflow called it did run.
 */
export function workflowsNotRun(input: ReportInput, { workspaceId, projectIds, pickedWorkflow, bail }: Invocation, { workflows, runs, collections }: Repositories): WorkflowNotRun[] {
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

  const reasonFor = (workflowId: string, projectId: string | null): NotRunReason => {
    if (pickedWorkflow) return "filtered"
    if (projectId === null) return "no-project"
    if (!isEnabled(workflowId, projectId)) return "disabled"
    return projectIds.has(projectId) ? stoppedBy(projectId) : "filtered"
  }

  const isEnabled = (workflowId: string, projectId: string): boolean =>
    projectOrder(collections.getById(projectId) ?? {}, [{ workflowId }]).every((row) => row.enabled)

  return all
    .filter((workflow) => !ran.has(workflow.workflowId))
    .map(({ workflowId, name, collectionId }) => ({
      workflowId,
      name,
      projectName: collectionId === null ? null : collections.getById(collectionId)?.name ?? null,
      reason: reasonFor(workflowId, collectionId),
    }))
}

function projectRunsOf(input: ReportInput): readonly ProjectRun[] {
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
