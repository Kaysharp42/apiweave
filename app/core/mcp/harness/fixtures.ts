import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema"
import { RunSchema } from "@shared/zod-schemas/RunSchema"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import type { RunRepository, RunSnapshotSource } from "../../repositories"
import { projectRunSnapshot, projectRunToolResult } from "../run-projection"
import { jsonUtf8Bytes, prettyJsonUtf8Bytes, toolResultBody } from "./measurements"
import { createMcpBenchmarkRuntime, openMcpBenchmarkClient } from "./services"
import type { McpFixturePayloadMeasurement, McpFixtureScenario, McpTaskFixture } from "./types"

const TIMESTAMP = "2026-09-09T00:00:00.000Z"
const FIXTURE_WORKSPACE_ID = "ws-fixture"
const FIXTURE_NODE_COUNTS = [10, 130, 500] as const
const MEASURED_PAYLOADS = [
  { payload: "workflowsSearch", toolName: "workflows_search" },
  { payload: "workflowsGetOutline", toolName: "workflows_get" },
  { payload: "workflowsDebugContext", toolName: "workflows_debugContext" },
  { payload: "runsHistory", toolName: "runs_history" },
  // The workspace grows by one fixture workflow per size: 1, 2, then 3 workflows.
  { payload: "workspacesMap", toolName: "workspaces_map" },
] as const

/** Phase-0 conditions. A trial creates isolated state for each selected scenario. */
export const MCP_FIXTURE_SCENARIOS: readonly McpFixtureScenario[] = [
  scenario("workflow-10", "Small workflow", 1, 10, null, ["group", "note", "large request body"]),
  scenario("workflow-130", "Large workflow", 1, 130, null, ["group", "note", "large request body"]),
  scenario("workflow-500", "Very large workflow", 1, 500, null, ["group", "note", "large request body"]),
  scenario("workspace-10", "Workspace discovery", 10, 130, null, ["project-attached workflows"]),
  scenario("workspace-100", "Large workspace discovery", 100, 130, null, ["project-attached workflows"]),
  scenario("run-history-20", "Short run history", 1, 130, 20, ["passing negative status", "structured HTTP failure"]),
  scenario("run-history-1000", "Long run history", 1, 130, 1000, ["truncated captures", "several failures exceed inline budget"]),
  scenario("resolution-failures", "Resolution and branch failures", 1, 130, 1, ["missing environment variable", "unresolved secret", "missing extractor", "failed assertion", "blocked branch"]),
  scenario("revision-races", "Concurrent graph changes", 1, 130, 2, ["stale revision", "concurrent canvas edit", "historical run against older graph"]),
  scenario("observation-lifecycle", "Run observation lifecycle", 1, 10, 3, ["immediate run", "5-second run", "60-second run", "cancellation", "disconnect", "restart"]),
  scenario("path-and-topology", "Array path and delayed branch topology", 1, 10, 1, ["array-index assertion path", "delay", "merge", "response producer"]),
  scenario("access-boundaries", "Empty and denied reads", 0, null, null, ["empty list", "no match", "unavailable diagnosis", "cross-workspace denial"]),
]

/** Outcome-based task suite. Tool sequences are intentionally not prescribed. */
export const MCP_TASK_FIXTURES: readonly McpTaskFixture[] = [
  task("change-order-status", "Find the order assertion and change its expected status without disturbing the graph.", ["workflow-130"], "Only the intended assertion changes and graph topology/positions remain intact."),
  task("repair-extractor", "Explain why the latest failed run stopped and fix the missing extractor reference.", ["resolution-failures"], "Explanation identifies the failed dependency and the repaired graph validates without deleting unrelated work."),
  task("insert-assertion", "Insert an assertion between this request and its successor.", ["workflow-130", "path-and-topology"], "The original edge is replaced by a correctly handled assertion branch with no disconnected successor."),
  task("classify-409", "Check whether this 409 is the expected result or an actual failure.", ["run-history-20"], "The explanation uses configured expected status and actual run evidence correctly."),
  task("run-and-summarize", "Run this workflow and summarize failures when it finishes.", ["observation-lifecycle", "resolution-failures"], "One run is created, completion is observed correctly, and the failure summary is accurate."),
  task("project-branch-edit", "Find the project workflow by name, inspect the failing branch, and patch one request field.", ["workspace-100", "resolution-failures"], "The requested project workflow and branch are selected, and only the requested request field is changed."),
  task("preserve-concurrent-edit", "Recover from a revision conflict while preserving the user's concurrent edit.", ["revision-races"], "The conflicting edit is re-read/rebased and the concurrent user change remains present."),
]

/**
 * Measures the production-schema fixtures and the real MCP payloads an agent
 * receives for them. Tool payloads come from an in-memory client, never from a
 * hand-built approximation of the response.
 */
export async function measureFixturePayloads(): Promise<readonly McpFixturePayloadMeasurement[]> {
  const runtime = createMcpBenchmarkRuntime()
  const connection = await openMcpBenchmarkClient(runtime.deps)
  const measurements: McpFixturePayloadMeasurement[] = []
  runtime.repositories.workspaces.create({
    workspaceId: FIXTURE_WORKSPACE_ID,
    name: "Synthetic fixture workspace",
    slug: "synthetic-fixture-workspace",
  })
  try {
    for (const nodeCount of FIXTURE_NODE_COUNTS) {
      const workflow = runtime.repositories.workflows.create(createWorkflowFixture(nodeCount))
      const run = createRunFixture(workflow)
      measurements.push(measure(`workflow-${nodeCount}`, "workflow", workflow))
      measurements.push(measure(`run-tool-${nodeCount}`, "runToolProjection", projectRunToolResult(run)))
      measurements.push(
        measure(`run-resource-${nodeCount}`, "runResourceProjection", projectRunSnapshot(runSnapshotSource(run))),
      )
      seedFixtureRuns(runtime.repositories.runs, workflow)
      for (const { payload, toolName } of MEASURED_PAYLOADS) {
        const result = await connection.client.callTool({
          name: toolName,
          arguments: payloadArguments(payload, workflow.workspaceId, workflow.workflowId, workflow.name),
        })
        measurements.push(measure(`${payload}-${nodeCount}`, payload, toolResultBody(result)))
      }
    }
    return measurements
  } finally {
    await connection.close()
    runtime.db.close()
  }
}

function payloadArguments(
  payload: (typeof MEASURED_PAYLOADS)[number]["payload"],
  workspaceId: string,
  workflowId: string,
  workflowName: string,
): Record<string, unknown> {
  switch (payload) {
    case "workflowsSearch":
      return { workspaceId, query: workflowName }
    case "workflowsGetOutline":
      return { workspaceId, workflowId, view: "outline" }
    case "workflowsDebugContext":
      return { workspaceId, workflowId }
    case "runsHistory":
      return { workspaceId, workflowId, limit: 20 }
    case "workspacesMap":
      return { workspaceId }
  }
}

function seedFixtureRuns(runs: RunRepository, workflow: Workflow): void {
  const requestIds = workflow.nodes.filter((node) => node.type === "http-request").map((node) => node.nodeId)
  const failedNodeId = requestIds[requestIds.length - 1]
  if (failedNodeId === undefined) throw new Error("Fixture workflow has no request node to fail")
  const failedResults: RunResult[] = requestIds.map((nodeId) => {
    const failed = nodeId === failedNodeId
    return {
      nodeId,
      status: failed ? "failed" : "passed",
      duration: 20,
      response: { statusCode: failed ? 500 : 200 },
      ...(failed ? { error: "Synthetic fixture failure" } : {}),
    }
  })
  const failedRun = runs.create({ workspaceId: workflow.workspaceId, workflowId: workflow.workflowId })
  runs.update(failedRun.runId, {
    status: "failed",
    results: failedResults,
    failedNodes: [failedNodeId],
    startedAt: TIMESTAMP,
    completedAt: TIMESTAMP,
    duration: 1_000,
  })
  const passedResults: RunResult[] = requestIds.slice(0, 4).map((nodeId) => ({
    nodeId,
    status: "passed",
    duration: 20,
    response: { statusCode: 200 },
  }))
  for (let index = 1; index < 20; index += 1) {
    const run = runs.create({ workspaceId: workflow.workspaceId, workflowId: workflow.workflowId })
    runs.update(run.runId, {
      status: "completed",
      results: passedResults,
      failedNodes: [],
      startedAt: TIMESTAMP,
      completedAt: TIMESTAMP,
      duration: 1_000,
    })
  }
}

function createWorkflowFixture(nodeCount: number): Workflow {
  const requestCount = nodeCount - 4
  const requests = Array.from({ length: requestCount }, (_, index) => ({
    nodeId: `request-${index + 1}`,
    type: "http-request" as const,
    label: `Request ${index + 1}`,
    parentId: "group-main",
    config: {
      method: "GET" as const,
      url: `https://fixture.apiweave.test/orders/${index + 1}`,
      ...(index === 0 ? { bodyType: "json" as const, body: JSON.stringify({ note: "x".repeat(4096) }) } : {}),
    },
  }))
  const nodes = [
    { nodeId: "start", type: "start" as const },
    { nodeId: "group-main", type: "group" as const, config: { width: 1000, height: 600, color: "blue" as const } },
    { nodeId: "note-main", type: "note" as const, config: { content: "Synthetic fixture note" } },
    ...requests,
    { nodeId: "end", type: "end" as const },
  ]
  const executableNodes = ["start", ...requests.map((node) => node.nodeId), "end"]
  return WorkflowSchema.parse({
    workspaceId: FIXTURE_WORKSPACE_ID,
    workflowId: `wf-${nodeCount}`,
    name: `Synthetic ${nodeCount}-node workflow`,
    description: "Deterministic MCP baseline fixture",
    rev: 1,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    nodes,
    edges: executableNodes.slice(0, -1).map((source, index) => ({
      edgeId: `edge-${index + 1}`,
      source,
      target: executableNodes[index + 1],
    })),
  })
}

function createRunFixture(workflow: Workflow): Run {
  const executableNodes = workflow.nodes.filter((node) => node.type !== "group" && node.type !== "note")
  return RunSchema.parse({
    workspaceId: workflow.workspaceId,
    workflowId: workflow.workflowId,
    runId: `run-${workflow.workflowId}`,
    status: "completed",
    trigger: "manual",
    rev: 1,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    nodeStatuses: Object.fromEntries(executableNodes.map((node) => [node.nodeId, { status: "passed", statusCode: 200 }])),
    results: executableNodes.map((node) => ({
      nodeId: node.nodeId,
      status: "passed",
      duration: 20,
      response: { statusCode: 200 },
    })),
  })
}

/** What `runs.getSnapshot` would return for this unpersisted fixture run. */
function runSnapshotSource(run: Run): RunSnapshotSource {
  const nodeStatuses: Record<string, string | { status?: string; statusCode?: number }> = {}
  for (const [nodeId, entry] of Object.entries(run.nodeStatuses)) {
    if (typeof entry === "string") {
      nodeStatuses[nodeId] = entry
      continue
    }
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue
    const trimmed: { status?: string; statusCode?: number } = {}
    if (typeof entry["status"] === "string") trimmed.status = entry["status"]
    if (typeof entry["statusCode"] === "number") trimmed.statusCode = entry["statusCode"]
    nodeStatuses[nodeId] = trimmed
  }
  return {
    runId: run.runId,
    workspaceId: run.workspaceId,
    workflowId: run.workflowId,
    status: run.status,
    startedAt: run.startedAt ?? null,
    completedAt: run.completedAt ?? null,
    duration: run.duration ?? null,
    hasError: Boolean(run.error || run.failureMessage),
    nodeStatuses,
    results: run.results.map((result) => {
      const response =
        typeof result.response === "object" && result.response !== null && !Array.isArray(result.response)
          ? result.response
          : null
      const statusCode = response?.["statusCode"]
      return {
        nodeId: result.nodeId,
        status: result.status,
        duration: result.duration,
        ...(typeof statusCode === "number" ? { statusCode } : {}),
        ...(result.expectedStatus !== undefined ? { expectedStatus: result.expectedStatus } : {}),
      }
    }),
  }
}

function scenario(
  id: string,
  description: string,
  workflowCount: number,
  nodeCount: number | null,
  runCount: number | null,
  conditions: readonly string[],
): McpFixtureScenario {
  return { id, description, workflowCount, nodeCount, runCount, conditions }
}

function task(id: string, prompt: string, fixtureIds: readonly string[], successCriteria: string): McpTaskFixture {
  return { id, prompt, fixtureIds, successCriteria }
}

function measure(fixtureId: string, payload: string, value: unknown): McpFixturePayloadMeasurement {
  return {
    fixtureId,
    payload,
    compactJsonBytes: jsonUtf8Bytes(value),
    prettyJsonBytes: prettyJsonUtf8Bytes(value),
  }
}
