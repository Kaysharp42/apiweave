import { z } from "zod"
import { RunSchema, RunSnapshotSourceSchema, JsonValueSchema, RunHistoryPageSchema, NodeEvidencePageSchema, RunResumeRequestSchema, RunArtifactSchema, AriaScopeSchema, RunInputCheckSchema, RunOverviewSchema, RunWorkflowDetailSchema, RunOperationsSchema, RunFilmSchema, unknownKeyError } from "@shared/zod-schemas"
import { RUN_OVERVIEW_MAX_RUNS } from "../../services/run_overview_service"
import { RUN_OVERVIEW_MAX_WORKFLOW_IDS } from "@shared/run-overview/limits"
import type { IpcRouter } from "../router"
import type { HandlerDeps } from "./common"
import { ifFound, listResult } from "./common"
import { NotFoundError, ValidationError } from "../errors"
import {
  EVIDENCE_PREVIEW_MAX_BYTES,
  NODE_DETAIL_MAX_LIMIT,
  RUN_HISTORY_DEFAULT_LIMIT,
  MCP_OVERVIEW_RUNS_PER_WORKFLOW,
  RUN_HISTORY_MAX_LIMIT,
  RUN_WAIT_DEFAULT_MS,
  RUN_WAIT_MAX_MS,
} from "../../services/read_budgets"
import type { EvidenceSection } from "../../services/run_evidence"
import type { RunArtifact } from "@shared/types/RunArtifact"
import { buildReport } from "../../runner/reporters"
import { MAX_ITERATION_ROWS } from "@shared/iteration-data/iterationData"
import { LoadRunSchema } from "@shared/zod-schemas"
import { MAX_LOAD_ITERATIONS } from "../../runner/load"
import { parseThreshold } from "../../runner/thresholds"

const ws = z.string().min(1)

const createInput = z
  .object({
    workspaceId: ws,
    workflowId: z.string().min(1),
    status: z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted"]).optional(),
    trigger: z.enum(["manual", "schedule"]).optional(),
    variables: z.record(z.string(), JsonValueSchema).optional(),
    selectedEnvironmentId: z.string().nullable().optional(),
    nodeStatuses: z.record(z.string(), JsonValueSchema).optional(),
    resume: RunResumeRequestSchema.optional().describe("Rerun part of the workflow instead of all of it: start at `nodeId` (or, without it, rerun the steps the source run failed) and run everything downstream, reusing the source run's results and variables upstream (`fromRunId`, default the latest run). Refused when a needed variable was stored masked in that run. The new run records `resumeFromRunId`."),
    data: z.record(z.string(), JsonValueSchema).optional().describe("One data row, read by the workflow as {{data.<column>}} (a data-driven run's iteration). For several rows, call runs_create once per row. Values are not stored with the run and are not masked: never put secrets here."),
    waitMs: z.number().int().min(0).max(RUN_WAIT_MAX_MS).optional().describe("Bounded wait after enqueue in ms (default 10000, max 30000). 0 returns immediately with the queued snapshot; otherwise waits for completion up to this long and returns the current run on deadline — reuse its runId with runs_wait. A timeout or disconnect never cancels the run."),
    operationId: z.string().min(1).max(128).optional().describe("Caller idempotency key for safe retries: the same id in the same workspace with the same request returns the first run instead of enqueueing again; the same id with a changed request conflicts."),
  })
  .strict()

const createIterationsInput = z
  .object({
    workspaceId: ws,
    workflowId: z.string().min(1),
    selectedEnvironmentId: z.string().nullable().optional(),
    rows: z.array(z.record(z.string(), JsonValueSchema)).min(1).max(MAX_ITERATION_ROWS),
  })
  .strict()

const createLoadInput = z
  .object({
    workspaceId: ws,
    workflowId: z.string().min(1),
    selectedEnvironmentId: z.string().nullable().optional(),
    /** Data rows, reused in order when there are fewer than `iterations`; omitted is one empty row. */
    rows: z.array(z.record(z.string(), JsonValueSchema)).min(1).max(MAX_ITERATION_ROWS).optional(),
    iterations: z.number().int().min(1).max(MAX_LOAD_ITERATIONS),
    concurrency: z.number().int().min(1).max(1000),
    durationMs: z.number().int().min(1).optional(),
    rampUpMs: z.number().int().min(1).optional(),
    thresholds: z.array(z.string().min(1)).max(20).optional(),
  })
  .strict()

const loadGroupInput = z.object({ workspaceId: ws, groupId: z.string().min(1) }).strict()

const runIdInput = z.object({ workspaceId: ws, runId: z.string().min(1) }).strict()

// `variables` selects what the MCP projection of this read carries, not what
// the handler returns: the shared IPC read stays the full local Run (the
// renderer consumes run.variables itself), while the bridge reads the flag
// and projects a bounded, masked variables section instead (see
// core/mcp/run-projection.ts). The renderer never sends it.
const getRunInput = z
  .object({
    workspaceId: ws,
    runId: z.string().min(1),
    variables: z
      .boolean()
      .optional()
      .describe("Also return the run's stored variables — the final set once it has finished (outputMapping, aw.variables.set and extractor values). Bounded to 8 KiB: entries that do not fit are named in omittedVariableNames. Masked like every read; a value the run resolved from a secret is <SECRET>."),
  })
  .strict()

const waitInput = z.object({
  workspaceId: ws,
  runId: z.string().min(1),
  waitMs: z.number().int().min(0).max(RUN_WAIT_MAX_MS).optional().describe("How long to wait for completion in ms (default 10000, max 30000). 0 re-reads immediately. On deadline returns the current run — terminal:false in the MCP projection — plus its runId for another runs_wait. Cancelling the wait never cancels the run; use runs_cancel to stop it."),
}).strict()
const workflowIdInput = z.object({ workspaceId: ws, workflowId: z.string().min(1) }).strict()

const historyInput = z.object({
  workspaceId: ws,
  workflowId: z.string().min(1).optional().describe("Only runs of this workflow. Omitted lists the whole workspace."),
  status: z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted"]).optional().describe("Only runs in this status."),
  limit: z.number().int().min(1).max(RUN_HISTORY_MAX_LIMIT).optional().describe("Rows per page (default 20, max 100). Rows carry status/timing/failure counts, never per-node results."),
  cursor: z.string().min(1).optional().describe("Continue a history read. Bound to these filters and to the history revision; a stale cursor is rejected, so re-read without it."),
}).strict()

const evidenceSection = z.enum(["error", "assertions", "extractors", "request", "response", "browser", "call"])

// Targeted evidence for a small node set. Bodies travel as bounded previews
// with explicit truncation accounting — never whole — and sections the caller
// skips are named in omittedSections. Unknown node ids are reported in
// missingNodeIds, not silently dropped.
//
// Nodes are named with `nodeIds` only, like every list parameter on this
// surface: a single node is a one-element list (`screenshot` requires one).
const nodeResultInput = z
  .strictObject(
    {
      workspaceId: ws,
      runId: z.string().min(1),
      nodeIds: z
        .array(z.string().min(1))
        .min(1)
        .max(NODE_DETAIL_MAX_LIMIT)
        .describe("Nodes to inspect, in the order to return (at most 50; one node is a one-element list)."),
      sections: z.array(evidenceSection).min(1).optional().describe("Which evidence to include (default all). `browser` carries a browser step's action, page URL and title, compared values, and its masked ARIA snapshot as a scoped, windowable preview, plus hasScreenshot — never the screenshot's bytes or its artifact id. `call` carries a Call workflow node's child-run summary: the target workflowId, the child runId (per-iteration runIds and statuses for a for-each, capped with omittedIterationCount) and pass/fail counts — read the child runId with runs_getNodeResult to see which step inside the called workflow failed. Omitted sections are named, never silently absent."),
      path: z.string().min(1).max(500).optional().describe("Extractor-grammar path resolved against the node's whole response record, not only its body: dot paths (response.body.items[0].id, response.fault.code, response.trailers.<name>), RFC 9535 JSONPath ($.response.body.items[?@.id==3].name), or XPath over an XML body (xpath://*[local-name()=\"Total\"]/text()). A miss reports path-missing, type-mismatch or invalid-path distinctly."),
      maxBytes: z.number().int().min(1).max(EVIDENCE_PREVIEW_MAX_BYTES).optional().describe("Preview cap per text payload in bytes (default 2048): request/response bodies, a browser step's ARIA snapshot, and its expected/actual text."),
      scope: AriaScopeSchema.optional(),
      start: z.number().int().min(0).optional().describe("Start byte offset into a text preview; rounded down to a character boundary. For a browser step's ARIA snapshot the offset is into the SCOPED text the response names, not the whole snapshot."),
      end: z.number().int().min(0).optional().describe("End byte offset into a text preview, rounded down to a character boundary; must exceed start."),
      screenshot: z.boolean().optional().describe("Also return a browser step's screenshot as image content (JPEG, at most 1 MB, password fields and secret values painted over), when its browser section says hasScreenshot. One node only: pass exactly one id in nodeIds."),
    },
    {
      error: unknownKeyError({
        nodeId: "This tool names nodes with nodeIds — a list of one or more node ids (screenshot reads pass exactly one).",
      }),
    },
  )
  .superRefine((value, context) => {
    if (value.screenshot === true && value.nodeIds.length !== 1) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["screenshot"], message: "A screenshot is read for one node: pass exactly one id in nodeIds." })
    }
    if (value.start !== undefined && value.end !== undefined && value.end <= value.start) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["end"], message: "end must be greater than start." })
    }
  })

/** Distinct node ids for one evidence read, in request order, held to the call's node cap. */
function evidenceNodeIds(nodeIds: readonly string[]): string[] {
  const ordered = [...new Set(nodeIds)]
  if (ordered.length > NODE_DETAIL_MAX_LIMIT) {
    throw new ValidationError(`Select at most ${NODE_DETAIL_MAX_LIMIT} nodes per evidence read; got ${ordered.length}.`)
  }
  return ordered
}

export function registerRunHandlers(router: IpcRouter, deps: HandlerDeps): void {
  const { runs } = deps

  router.register("runs", "create", {
    input: createInput,
    output: RunSchema,
    handle: ({ workspaceId, waitMs, operationId, ...input }, context) =>
      runs.createRun(
        workspaceId,
        input,
        {
          // Passed through: the service returns the queued snapshot when the
          // caller omits `waitMs` (the renderer observes runs over the per-run
          // progress topic). The agent-facing 10s default is applied by the MCP
          // transport in `mcp/bridge.ts`, not by this shared registry.
          ...(waitMs !== undefined ? { waitMs } : {}),
          ...(operationId !== undefined ? { operationId } : {}),
          ...(context?.agent !== undefined ? { agent: context.agent } : {}),
        },
        context?.signal !== undefined ? { signal: context.signal } : {},
      ),
  })

  // What a run would read that is not set: every `{{env.*}}` the run's
  // environment lacks and every `{{secrets.*}}` with no value, in the workflow
  // and the ones it calls. Names only. `runs.create` refuses such a run anyway;
  // this answers the same question without asking for one.
  router.register("runs", "checkInputs", {
    input: z
      .object({
        workspaceId: ws,
        workflowId: z.string().min(1),
        selectedEnvironmentId: z.string().nullable().optional().describe("The environment to check against. Omitted uses the workflow's saved one; null checks a run with no environment."),
      })
      .strict(),
    output: RunInputCheckSchema,
    handle: (i) => runs.checkInputs(i.workspaceId, i.workflowId, i.selectedEnvironmentId),
  })

  // Renderer only (not on the MCP whitelist): a data-driven run, the workflow
  // once per row. Returns iteration 1's run; the rest are announced on the
  // run-started channel as they begin. An agent runs one row per runs_create.
  router.register("runs", "createIterations", {
    input: createIterationsInput,
    output: RunSchema,
    handle: ({ workspaceId, ...input }) => runs.createIterations(workspaceId, input),
  })

  // Renderer only (not on the MCP whitelist — see core/mcp/tools.ts): a load
  // run, the workflow in parallel. Returns iteration 1's run; its
  // `iteration.groupId` reads the finished aggregate through `loadResult` and
  // `loadReport`. Must not be whitelisted as-is: unlike `runs.create` above,
  // this handler does not thread `context.agent`, so an agent-started load run
  // would send stored secrets with no approval gate.
  router.register("runs", "createLoad", {
    input: createLoadInput,
    output: RunSchema,
    handle: async ({ workspaceId, workflowId, rows, thresholds, ...input }) => {
      let parsed: ReturnType<typeof parseThreshold>[]
      try {
        parsed = (thresholds ?? []).map(parseThreshold)
      } catch (error) {
        throw new ValidationError(error instanceof Error ? error.message : String(error))
      }
      const workflow = await deps.workflows.get(workspaceId, workflowId)
      const nodeInfo = new Map(workflow.nodes.map((node) => [node.nodeId, { label: node.label || node.nodeId, type: node.type }]))
      return runs.createLoad(workspaceId, { ...input, workflowId, rows: rows ?? [{}], thresholds: parsed, nodeInfo })
    },
  })

  // Renderer only: the finished aggregate of one load run, as data (below)
  // and as a report. Off the MCP whitelist with the load run itself
  // (core/mcp/tools.ts).
  router.register("runs", "loadResult", {
    input: loadGroupInput,
    output: LoadRunSchema.nullable(),
    handle: (i) => runs.getLoadRun(i.workspaceId, i.groupId),
  })

  router.register("runs", "loadReport", {
    input: loadGroupInput.extend({ format: z.enum(["junit", "html"]) }).strict(),
    output: z.string(),
    handle: async ({ workspaceId, groupId, format }) => {
      const loadRun = await runs.getLoadRun(workspaceId, groupId)
      if (loadRun === null) throw new ValidationError("This load run has not finished, or is no longer kept.")
      const workflow = await ifFound(deps.workflows.get(workspaceId, loadRun.workflowId))
      return buildReport(format, { kind: "load", title: workflow?.name ?? loadRun.workflowId, loadRun })
    },
  })

  router.register("runs", "wait", {
    input: waitInput,
    output: RunSchema,
    // `wait` keeps its default here, for every transport: an explicit wait with
    // no `waitMs` that returned immediately would be a no-op re-read. Only
    // `create` has a caller (the renderer) that must not block.
    handle: (i, context) =>
      runs.waitForRun(i.workspaceId, i.runId, i.waitMs ?? RUN_WAIT_DEFAULT_MS, context?.signal !== undefined ? { signal: context.signal } : {}),
  })

  router.register("runs", "get", {
    input: getRunInput,
    output: RunSchema,
    handle: (i) => runs.get(i.workspaceId, i.runId),
  })

  // Off the MCP tool whitelist: the run resource reads this narrow snapshot
  // through the router so auth, existence-hiding and redaction stay on the
  // shared path. `nodeStatuses` stays keyed by node id on purpose so redaction
  // treats node ids exactly as it does for `runs.get`.
  router.register("runs", "getSnapshot", {
    input: runIdInput,
    output: RunSnapshotSourceSchema,
    handle: (i) => runs.getSnapshot(i.workspaceId, i.runId),
  })

  // Failure evidence a `browser` node stored (a screenshot). Read-only, and
  // deliberately not on the MCP whitelist: an agent gets images through a tool
  // that caps and masks them, never raw bytes as one unbounded string.
  //
  // Keyed by the artifact, not by a run: a rerun copies a failed step's result
  // from the source run unchanged, so its screenshot still belongs to that
  // earlier run while the canvas shows the new one.
  router.register("runs", "getArtifact", {
    input: z.object({ workspaceId: ws, artifactId: z.string().min(1) }).strict(),
    output: RunArtifactSchema,
    handle: async ({ workspaceId, artifactId }) => {
      if (deps.runArtifacts === undefined) throw new ValidationError("Run artifact storage is unavailable")
      const artifact = deps.runArtifacts.get(artifactId)
      if (artifact === undefined) throw new NotFoundError(`artifact ${artifactId} not found`)
      // Same authorization as `runs.get`: an artifact whose run lives outside
      // this workspace is not_found.
      await runs.get(workspaceId, artifact.runId)
      return { mime: artifact.mime, base64: artifact.body.toString("base64") }
    },
  })

  // What the Watch dialog plays. Off the MCP whitelist: an agent reads the run
  // itself, and this is only a retelling of it for a person.
  router.register("runs", "film", {
    input: runIdInput,
    output: RunFilmSchema,
    handle: (i) => {
      if (deps.runFilm === undefined) throw new ValidationError("Run videos are unavailable")
      return deps.runFilm.get(i.workspaceId, i.runId)
    },
  })

  router.register("runs", "getNodeResult", {
    input: nodeResultInput,
    output: NodeEvidencePageSchema,
    handle: async ({ workspaceId, runId, nodeIds, sections, path, maxBytes, scope, start, end, screenshot }) => {
      const evidenceIds = evidenceNodeIds(nodeIds)
      const page = await runs.getNodeEvidence(workspaceId, runId, {
        nodeIds: evidenceIds,
        ...(sections !== undefined ? { sections: sections as readonly EvidenceSection[] } : {}),
        ...(path !== undefined ? { path } : {}),
        ...(maxBytes !== undefined ? { maxBytes } : {}),
        ...(scope !== undefined ? { scope } : {}),
        ...(start !== undefined ? { start } : {}),
        ...(end !== undefined ? { end } : {}),
      })
      const image = screenshot === true ? await stepScreenshot(deps, workspaceId, runId, evidenceIds[0]!) : undefined
      return image !== undefined ? { ...page, screenshot: image } : page
    },
  })

  // Deliberately off the MCP whitelist (see core/mcp/tools.ts): the caller
  // supplies the new baseline, and an agent has only ever seen the response
  // through redacted, truncated previews — the value it could send is not the
  // real one. Accepting a changed snapshot is the user's call: Accept
  // snapshot in the run inspector, or the CLI's --update-snapshots.
  router.register("runs", "acceptSnapshot", {
    input: z
      .object({
        workspaceId: ws,
        workflowId: z.string().min(1),
        nodeId: z.string().min(1),
        ruleIndex: z.number().int().min(0).max(1000),
        value: JsonValueSchema,
      })
      .strict(),
    output: z.object({ accepted: z.boolean(), updatedAt: z.string() }).strict(),
    handle: async (i) => {
      if (deps.snapshots === undefined) throw new ValidationError("Snapshot storage is unavailable")
      await deps.workflows.get(i.workspaceId, i.workflowId)
      const updatedAt = new Date().toISOString()
      deps.snapshots.write(i.workflowId, i.nodeId, i.ruleIndex, i.value, updatedAt)
      return { accepted: true, updatedAt }
    },
  })

  router.register("runs", "history", {
    input: historyInput,
    output: RunHistoryPageSchema,
    handle: (i) => runs.history(i.workspaceId, {
      ...(i.workflowId !== undefined ? { workflowId: i.workflowId } : {}),
      ...(i.status !== undefined ? { status: i.status } : {}),
    }, i.limit ?? RUN_HISTORY_DEFAULT_LIMIT, i.cursor),
  })

  // The Home page, and an agent's "what is failing here": every project and
  // workflow with its recent runs, latest run first. Summary fields only.
  router.register("runs", "overview", {
    input: z
      .object({
        workspaceId: ws,
        environmentId: z
          .string()
          .min(1)
          .nullable()
          .optional()
          .describe("Only runs against this environment. null covers every environment; omitted uses the environment with the most runs in the last 7 days, which the response's environmentId names."),
        runsPerWorkflow: z
          .number()
          .int()
          .min(1)
          .max(RUN_OVERVIEW_MAX_RUNS)
          .optional()
          .describe(`Marks returned per workflow and project, most recent (max ${RUN_OVERVIEW_MAX_RUNS}; default ${RUN_OVERVIEW_MAX_RUNS}, or ${MCP_OVERVIEW_RUNS_PER_WORKFLOW} for agents). Pace, flaky and failingSince always use the last ${RUN_OVERVIEW_MAX_RUNS} runs.`),
        workflowIds: z
          .array(z.string().min(1))
          .min(1)
          .max(RUN_OVERVIEW_MAX_WORKFLOW_IDS)
          .optional()
          .describe(`Read only these workflows (at most ${RUN_OVERVIEW_MAX_WORKFLOW_IDS}); ids that do not exist are left out. Much cheaper in a large workspace. Only their projects are returned, each listing just the named workflows, and a project's lastRunAt then covers just those. Omitted reads every workflow.`),
      })
      .strict(),
    output: RunOverviewSchema,
    handle: ({ workspaceId, environmentId, runsPerWorkflow, workflowIds }) => {
      if (deps.runOverview === undefined) throw new ValidationError("The run overview is unavailable")
      return deps.runOverview.get(workspaceId, {
        ...(environmentId !== undefined ? { environmentId } : {}),
        ...(runsPerWorkflow !== undefined ? { runsPerWorkflow } : {}),
        ...(workflowIds !== undefined ? { workflowIds } : {}),
      })
    },
  })

  // Renderer only (not on the MCP whitelist): the expanded Home row for one
  // workflow — its marks, per-step timings for the displayed runs and edit
  // markers. Read on demand so the overview itself stays summary-only.
  router.register("runs", "workflowDetail", {
    input: z
      .object({
        workspaceId: ws,
        workflowId: z.string().min(1),
        environmentId: z
          .string()
          .min(1)
          .nullable()
          .optional()
          .describe("Only runs against this environment. null covers every environment; omitted uses the environment with the most runs in the last 7 days, which the response's environmentId names."),
        runsPerWorkflow: z
          .number()
          .int()
          .min(1)
          .max(RUN_OVERVIEW_MAX_RUNS)
          .optional()
          .describe(`Most recent runs and marks to include (default and max ${RUN_OVERVIEW_MAX_RUNS}).`),
      })
      .strict(),
    output: RunWorkflowDetailSchema,
    handle: ({ workspaceId, workflowId, environmentId, runsPerWorkflow }) => {
      if (deps.runOverview === undefined) throw new ValidationError("The run workflow detail is unavailable")
      return deps.runOverview.workflowDetail(workspaceId, workflowId, {
        ...(environmentId !== undefined ? { environmentId } : {}),
        ...(runsPerWorkflow !== undefined ? { runsPerWorkflow } : {}),
      })
    },
  })

  // Recent API operations by call activity: identity, callers, latency per
  // 3-hour slot over 7 days, usual/slower pace and call/failure counts. Same
  // environment semantics and run cap as the overview; metadata only.
  router.register("runs", "operations", {
    input: z
      .object({
        workspaceId: ws,
        environmentId: z
          .string()
          .min(1)
          .nullable()
          .optional()
          .describe("Only runs against this environment. null covers every environment; omitted uses the environment with the most runs in the last 7 days, which the response's environmentId names."),
        runsPerWorkflow: z
          .number()
          .int()
          .min(1)
          .max(RUN_OVERVIEW_MAX_RUNS)
          .optional()
          .describe(`Newest runs per workflow to read node timings from (default and max ${RUN_OVERVIEW_MAX_RUNS}).`),
      })
      .strict(),
    output: RunOperationsSchema,
    handle: ({ workspaceId, environmentId, runsPerWorkflow }) => {
      if (deps.runOverview === undefined) throw new ValidationError("The run operations report is unavailable")
      return deps.runOverview.operations(workspaceId, {
        ...(environmentId !== undefined ? { environmentId } : {}),
        ...(runsPerWorkflow !== undefined ? { runsPerWorkflow } : {}),
      })
    },
  })

  router.register("runs", "listByWorkflow", {
    input: workflowIdInput,
    output: listResult(RunSchema),
    handle: (i) => runs.listByWorkflow(i.workspaceId, i.workflowId),
  })

  router.register("runs", "listByWorkspace", {
    input: z.object({ workspaceId: ws }).strict(),
    output: listResult(RunSchema),
    handle: (i) => runs.listByWorkspace(i.workspaceId),
  })

  router.register("runs", "getLatest", {
    input: workflowIdInput,
    output: RunSchema.nullable(),
    handle: async (i) => (await runs.getLatest(i.workspaceId, i.workflowId)) ?? null,
  })

  router.register("runs", "getLatestFailed", {
    input: workflowIdInput,
    output: RunSchema.nullable(),
    handle: async (i) => (await runs.getLatestFailed(i.workspaceId, i.workflowId)) ?? null,
  })

  router.register("runs", "cancel", {
    input: runIdInput,
    output: RunSchema,
    handle: (i) => runs.cancel(i.workspaceId, i.runId),
  })

  // Destructive history maintenance for the renderer's Runs tab. Not on
  // the MCP whitelist (core/mcp/tools.ts): an agent never deletes run history.
  router.register("runs", "delete", {
    input: runIdInput,
    output: z.null(),
    handle: async (i) => {
      await runs.deleteRun(i.workspaceId, i.runId)
      return null
    },
  })

  router.register("runs", "clearHistory", {
    input: workflowIdInput,
    output: z.object({ deleted: z.number().int().nonnegative() }).strict(),
    handle: (i) => runs.clearHistory(i.workspaceId, i.workflowId),
  })

  // Renderer only (not on the MCP whitelist): the whole report as one string,
  // which the renderer saves where the user picks. Built from the stored,
  // masked run — see core/runner/reporters.ts.
  router.register("runs", "report", {
    input: runIdInput.extend({ format: z.enum(["junit", "html"]) }).strict(),
    output: z.string(),
    handle: async ({ workspaceId, runId, format }) => {
      const run = await runs.get(workspaceId, runId)
      const workflow = await ifFound(deps.workflows.get(workspaceId, run.workflowId))
      return buildReport(format, { kind: "run", run, workflow })
    },
  })
}

/**
 * The screenshot a browser step stored, or undefined when it has none.
 * Its size is capped where it is taken (`SCREENSHOT_MAX_BYTES`), and it was
 * painted over there: an image cannot be masked afterwards.
 */
async function stepScreenshot(deps: HandlerDeps, workspaceId: string, runId: string, nodeId: string): Promise<RunArtifact | undefined> {
  const run = await deps.runs.get(workspaceId, runId)
  const artifactId = run.results.find((result) => result.nodeId === nodeId)?.browser?.screenshotArtifactId
  // By the artifact's own id: a rerun's copied result points at the source run's screenshot.
  const artifact = artifactId !== undefined ? deps.runArtifacts?.get(artifactId) : undefined
  return artifact !== undefined ? { mime: artifact.mime, base64: artifact.body.toString("base64") } : undefined
}
