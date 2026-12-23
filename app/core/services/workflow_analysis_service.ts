import { analyzeWorkflowGraph } from "@shared/analysis/workflow_graph_analyzer"
import { callerSuppliedVariableNames } from "@shared/analysis/variable_references"
import { calledBrowserSources, workflowsWithBrowserSteps, type BrowserWorkflowSource } from "@shared/browser/workflow_browser_sources"
import type { BrowserSettingsSource } from "@shared/types/BrowserSettingsSource"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import type { WorkflowDiagnosis } from "@shared/types/WorkflowDiagnosis"
import { NotFoundError } from "../ipc/errors"
import type { RunService } from "./run_service"
import type { WorkflowService } from "./workflow_service"

/** The workflow a Call Workflow node calls, when it names one. */
function calledWorkflowId(node: WorkflowNode): string | undefined {
  if (node.type !== "workflow") return undefined
  const targetId = node.config?.targetWorkflowId
  return typeof targetId === "string" ? targetId : undefined
}

/** The ids of the workflows a graph calls, in node order. */
function calledWorkflowIds(workflow: Workflow): string[] {
  return workflow.nodes.flatMap((node) => {
    const targetId = calledWorkflowId(node)
    return targetId === undefined ? [] : [targetId]
  })
}

/** Authorized orchestration around the deterministic persisted-graph analyzer. */
export class WorkflowAnalysisService {
  constructor(
    private readonly workflows: WorkflowService,
    private readonly runs: RunService,
  ) {}

  async diagnose(workspaceId: string, workflowId: string, runId?: string): Promise<WorkflowDiagnosis> {
    const workflow = await this.workflows.get(workspaceId, workflowId)
    const { browserStepWorkflowIds, calledBrowserSettings } = await this.browserContext(workspaceId, workflow)
    const callers = await this.workflows.listCallers(workspaceId, workflowId)
    const callerVariableNames = callerSuppliedVariableNames(callers.flatMap((caller) => caller.nodes), workflowId)
    const input = { ...workflow, browserStepWorkflowIds, callerVariableNames, calledBrowserSettings }
    if (runId === undefined) return analyzeWorkflowGraph(input)

    const run = await this.runs.get(workspaceId, runId)
    if (run.workflowId !== workflowId) {
      // Hide whether the supplied run belongs to a different workflow.
      throw new NotFoundError(`run ${run.runId} not found`)
    }
    return analyzeWorkflowGraph(input, run)
  }

  /**
   * Which of the workflows this one calls, directly or through further calls,
   * have a `browser` step, and the browser settings of the called workflows.
   * The analyzer counts a Call Workflow node into one of them as part of the
   * browser chain, because the call drives the same page. A middle workflow's
   * settings count even when it has no browser step of its own, matching the
   * runner. A target that no longer exists contributes nothing.
   */
  private async browserContext(
    workspaceId: string,
    workflow: Workflow,
  ): Promise<{ readonly browserStepWorkflowIds: readonly string[]; readonly calledBrowserSettings: readonly BrowserSettingsSource[] }> {
    const graphs = new Map<string, BrowserWorkflowSource>([[workflow.workflowId, workflow]])
    const pending = calledWorkflowIds(workflow)
    for (let targetId = pending.pop(); targetId !== undefined; targetId = pending.pop()) {
      if (graphs.has(targetId)) continue
      const target = await this.getOrUndefined(workspaceId, targetId)
      if (target === undefined) continue
      graphs.set(targetId, target)
      pending.push(...calledWorkflowIds(target))
    }
    const browserStepWorkflowIds = [...workflowsWithBrowserSteps(graphs)].filter((id) => id !== workflow.workflowId)
    const calledBrowserSettings = calledBrowserSources(graphs, workflow.workflowId)
    return { browserStepWorkflowIds, calledBrowserSettings }
  }

  private async getOrUndefined(workspaceId: string, workflowId: string): Promise<Workflow | undefined> {
    try {
      return await this.workflows.get(workspaceId, workflowId)
    } catch (error) {
      if (error instanceof NotFoundError) return undefined
      throw error
    }
  }
}
