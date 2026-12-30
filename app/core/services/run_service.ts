import type { Run } from "@shared/types/Run"
import type { AriaScope } from "@shared/types/AriaScope"
import type { JsonValue } from "@shared/types/JsonValue"
import type { NodeEvidencePage } from "@shared/types/NodeEvidencePage"
import type { RunResumeRequest } from "@shared/types/RunResumeRequest"
import type { RunCreate, RunRepository, RunSnapshotSource, RunSummaryRow } from "../repositories"
import { buildNodeEvidencePage, openHistoryCursor, sealHistoryCursor, type EvidenceSelection } from "./run_evidence"
import { RUN_WAIT_DEFAULT_MS, RUN_WAIT_MAX_MS } from "./read_budgets"
import type { BrowserInspection } from "@shared/types/BrowserInspection"
import type { InspectedPage } from "../runner/browser/inspect"
import { inspectionResult } from "./browser_inspection"
import { ConflictError, NotFoundError, ValidationError } from "../ipc/errors"
import { abortError } from "../ipc/router"
import type { RunEventBroker } from "../runner/run_event_broker"
import { startIterations, type IterationScheduler } from "../runner/iterations"
import { buildLoadRun, startLoadRun, type LoadNodeInfo, type LoadScheduler } from "../runner/load"
import type { Threshold } from "../runner/thresholds"
import { formatThreshold } from "../runner/thresholds"
import type { LoadRun } from "@shared/types/LoadRun"
import type { ScopeResolver } from "./scope_resolver"
import type { RunInputCheck } from "@shared/types/RunInputCheck"
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"
import { describeMissingRunInputs } from "./run_input_check"

/**
 * The run-execution seam. The in-process {@link RunScheduler} satisfies it
 * structurally; injecting it (rather than importing the scheduler here) keeps the
 * heavy executor/http graph out of the service and its unit tests. When absent,
 * `createRun` just persists a pending row and `cancel` marks it cancelled — the
 * behaviour the field-level-write tests rely on.
 */
export interface RunTrigger extends IterationScheduler, LoadScheduler {
  cancel(runId: string): boolean
  waitingFor(runId: string): string | undefined
}

/**
 * The check every run the service starts passes first: a run that would read
 * an environment variable that is not set, or a secret that is not set or is
 * empty, is refused
 * before anything is sent, rather than sent with the placeholder in it.
 */
export interface RunInputGate {
  check(workspaceId: string, workflowId: string, selectedEnvironmentId: string | null | undefined): Promise<RunInputCheck>
  /** A run was refused; `agent` names the MCP client that asked, when one did. */
  refused(refusal: RunInputsRefusal, agent: string | undefined): void
}

/**
 * A run refused for missing values. A validation error, so it reaches the
 * renderer and the agent as one; `details.runInputs` carries the refusal for
 * the renderer's dialog, and the message says the same for an agent.
 */
export class MissingRunInputsError extends ValidationError {
  constructor(readonly refusal: RunInputsRefusal) {
    super(describeMissingRunInputs(refusal), { runInputs: refusal })
  }
}

/**
 * Refuse a run when any check lacks a value: tell the gate, then throw. The
 * one refusal path for workflow, inspection and project runs alike.
 */
export function refuseMissingInputs(
  gate: RunInputGate,
  target: RunInputsRefusal["target"],
  checks: readonly RunInputCheck[],
  agent: string | undefined,
): void {
  const lacking = checks.filter((check) => check.missing.length > 0)
  const [first, ...rest] = lacking
  if (first === undefined) return
  const refusal: RunInputsRefusal = { target, checks: [first, ...rest] }
  gate.refused(refusal, agent)
  throw new MissingRunInputsError(refusal)
}

/** What `runs.create` takes: a run row's fields, one data row for `{{data.<column>}}`, and a rerun request. */
export type RunCreateInput = Omit<RunCreate, "workspaceId"> & {
  readonly data?: Readonly<Record<string, JsonValue>>
  readonly resume?: RunResumeRequest
}

/**
 * Minimal broker surface the wait needs — subscribe plus nothing else. Typed
 * structurally so unit tests can hand a real `RunEventBroker` or a fake.
 */
export interface RunEventSource {
  subscribe(listener: (event: { readonly kind: string; readonly runId: string }) => void): () => void
}

export interface RunCreateOptions {
  /** Caller-supplied idempotency key for safe retries (see `createRun`). */
  readonly operationId?: string
  /** Bounded wait after enqueue: 0 returns immediately, otherwise waits up to this long. */
  readonly waitMs?: number
  /** The MCP client that asked, when an agent did — such a run needs the user's approval to send secrets. */
  readonly agent?: string
}

export interface RunWaitOptions {
  readonly signal?: AbortSignal
}

/** One `browser.inspect` run's kept page, readable by its runId until it expires (or is displaced). */
interface KeptInspection {
  readonly workspaceId: string
  readonly beforeNodeId?: string
  /** Undefined until the run reads its page, and thereafter what it read: null when no browser step opened one. */
  page: InspectedPage | null | undefined
  /** When this entry last became useful: at enqueue, when the page landed, and on every read. Pruned after {@link BROWSER_INSPECTION_TTL_MS}. */
  storedAt: number
}

/** What `browser.inspect` starts a run with; `runId` selects an earlier inspection instead. */
interface BrowserInspectInput {
  readonly workflowId?: string
  readonly runId?: string
  readonly beforeNodeId?: string
  readonly selectedEnvironmentId?: string | null
  readonly variables?: Readonly<Record<string, JsonValue>>
  readonly screenshot: boolean
  readonly maxBytes: number
  /** Which part of the page's ARIA snapshot to return; default "auto" (dialog, else main, else page). */
  readonly scope?: AriaScope
  readonly start?: number
  readonly end?: number
  readonly waitMs?: number
}

/**
 * The read-shaping half of an inspection request: how the kept page's ARIA
 * snapshot is cut. An unset field reads as undefined: scope "auto", no byte
 * window.
 */
interface SnapshotRead {
  readonly maxBytes: number
  readonly scope: AriaScope | undefined
  readonly start: number | undefined
  readonly end: number | undefined
}

function snapshotReadOf(input: BrowserInspectInput): SnapshotRead {
  return { maxBytes: input.maxBytes, scope: input.scope, start: input.start, end: input.end }
}

/**
 * Workspace-scoped run history + the field-level write surface the executor
 * drives.
 *
 * User-facing reads (get/list/cancel) check the workspace through the scope
 * resolver. The executor-internal progress writes (`appendNodeStatus`,
 * `mergeExtractedVariables`, `completeRun`) are NOT re-checked per call — the
 * run was checked at
 * `createRun`, and re-resolving scope on every node completion is pure overhead.
 * They delegate to the repository's field-level writes (decision #6b): each
 * write touches only its own row or column, never a whole-row replace. Emitting
 * IPC events for these is not this service's concern.
 */
export class RunService {
  private readonly createDedup = new Map<string, { canonical: string; runId: string }>()
  private readonly createInflight = new Map<string, Promise<Run>>()
  /** Finished load runs by group id, newest last. In memory: the aggregates are the report, and a restart ends the session. */
  private readonly loadRuns = new Map<string, LoadRun>()
  /**
   * `browser.inspect` pages by run id, kept readable until they expire. In
   * memory: the page is a picture of a live browser, and a restart ends the
   * session.
   */
  private readonly inspections = new Map<string, KeptInspection>()

  constructor(
    private readonly runs: RunRepository,
    private readonly scopeResolver: ScopeResolver,
    private readonly trigger?: RunTrigger,
    private readonly broker?: RunEventBroker | RunEventSource,
    private readonly inputs?: RunInputGate,
  ) {}

  /** What a run of `workflowId` would read that is not set. Sends nothing, starts nothing. */
  async checkInputs(workspaceId: string, workflowId: string, selectedEnvironmentId: string | null | undefined): Promise<RunInputCheck> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (this.inputs === undefined) throw new Error("No run input check is available")
    return this.inputs.check(workspaceId, workflowId, selectedEnvironmentId)
  }

  /** Refuse a run that would read values it has none for — see {@link RunInputGate}. */
  private async requireInputs(
    workspaceId: string,
    workflowId: string,
    selectedEnvironmentId: string | null | undefined,
    agent?: string,
  ): Promise<void> {
    if (this.inputs === undefined) return
    const check = await this.inputs.check(workspaceId, workflowId, selectedEnvironmentId)
    refuseMissingInputs(this.inputs, { kind: "workflow", name: check.workflowName }, [check], agent)
  }

  /** The scheduler for a multi-run start, once the scope is visible and the run's inputs are all set. */
  private async schedulerFor(
    workspaceId: string,
    input: { readonly workflowId: string; readonly selectedEnvironmentId?: string | null },
  ): Promise<RunTrigger> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (this.trigger === undefined) throw new Error("No run scheduler is available")
    await this.requireInputs(workspaceId, input.workflowId, input.selectedEnvironmentId)
    return this.trigger
  }

  async createRun(
    workspaceId: string,
    input: RunCreateInput,
    options: RunCreateOptions = {},
    waitOptions: RunWaitOptions = {},
  ): Promise<Run> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    // Immediate by default at the service layer: existing callers (renderer via
    // waitMs:0, unit tests, scheduler field writes) expect the queued snapshot
    // back, not a bounded wait. The IPC/MCP `runs.create` handler applies the
    // agent-facing 10s default when the caller omits `waitMs`.
    const waitMs = options.waitMs === undefined ? 0 : normalizeWaitMs(options.waitMs)
    if (options.operationId !== undefined) {
      // Checks the inputs only when it would enqueue: a retry of a run already
      // started returns that run, whatever has changed since.
      const run = await this.createRunDeduped(workspaceId, input, options.operationId, waitMs, waitOptions.signal, options.agent)
      return run
    }
    await this.requireInputs(workspaceId, input.workflowId, input.selectedEnvironmentId, options.agent)
    const run = await this.enqueueRun(workspaceId, input, options.agent)
    if (waitMs === 0) return run
    return this.waitForRun(workspaceId, run.runId, waitMs, waitOptions)
  }

  /**
   * Start a data-driven run: the workflow once per row, one after another,
   * each iteration an ordinary run that reads its row as `{{data.<column>}}`.
   * Returns iteration 1's run as queued; the rest follow in the background,
   * each announced like any other run. Cancelling the running iteration stops
   * the ones after it.
   */
  async createIterations(
    workspaceId: string,
    input: {
      readonly workflowId: string
      readonly selectedEnvironmentId?: string | null
      readonly rows: readonly Readonly<Record<string, JsonValue>>[]
    },
  ): Promise<Run> {
    const trigger = await this.schedulerFor(workspaceId, input)
    const { firstRunId } = startIterations(
      trigger,
      {
        workspaceId,
        workflowId: input.workflowId,
        ...(input.selectedEnvironmentId !== undefined ? { selectedEnvironmentId: input.selectedEnvironmentId } : {}),
      },
      input.rows,
    )
    return this.mustGet(workspaceId, firstRunId)
  }

  /**
   * Start a load run: iterations of the workflow in parallel, each an
   * ordinary run whose results are folded into aggregates and then dropped.
   * Returns iteration 1's run; the finished {@link LoadRun} is read with
   * {@link getLoadRun} by the group id on that run's `iteration`.
   */
  async createLoad(
    workspaceId: string,
    input: {
      readonly workflowId: string
      readonly selectedEnvironmentId?: string | null
      readonly rows: readonly Readonly<Record<string, JsonValue>>[]
      readonly iterations: number
      readonly concurrency: number
      readonly durationMs?: number
      readonly rampUpMs?: number
      readonly thresholds: readonly Threshold[]
      readonly nodeInfo: ReadonlyMap<string, LoadNodeInfo>
    },
  ): Promise<Run> {
    const trigger = await this.schedulerFor(workspaceId, input)
    const startedAt = new Date().toISOString()
    const handle = startLoadRun(
      trigger,
      {
        workspaceId,
        workflowId: input.workflowId,
        ...(input.selectedEnvironmentId !== undefined ? { selectedEnvironmentId: input.selectedEnvironmentId } : {}),
      },
      input.rows,
      {
        iterations: input.iterations,
        concurrency: input.concurrency,
        ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
        ...(input.rampUpMs !== undefined ? { rampUpMs: input.rampUpMs } : {}),
      },
      input.thresholds,
      input.nodeInfo,
    )
    const settings = {
      concurrency: input.concurrency,
      durationMs: input.durationMs ?? null,
      rampUpMs: input.rampUpMs ?? null,
      thresholds: input.thresholds.map((threshold) => formatThreshold(threshold)),
    }
    void handle.done.then((result) => {
      this.loadRuns.set(handle.groupId, buildLoadRun({ workspaceId, workflowId: input.workflowId, loadRunId: handle.groupId }, settings, startedAt, result))
      // Bounded: a restart drops them anyway, and the newest few are all anyone opens.
      if (this.loadRuns.size > MAX_LOAD_RUNS_KEPT) this.loadRuns.delete(this.loadRuns.keys().next().value!)
    })
    return this.mustGet(workspaceId, handle.firstRunId)
  }

  /** The finished load run of a group, or null while it still runs (or after a restart). */
  async getLoadRun(workspaceId: string, groupId: string): Promise<LoadRun | null> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const loadRun = this.loadRuns.get(groupId)
    return loadRun !== undefined && loadRun.workspaceId === workspaceId ? loadRun : null
  }

  /**
   * Awaitable run observation (MCP optimization phase 4). Event-driven when a
   * broker is wired: subscribe first, re-read current state, then wait — so a
   * completion landing between lookup and subscription is never missed. Falls
   * back to bounded DB polling when no broker is present (unit tests, or a run
   * that predates this process). Bounded by `waitMs` (0 = immediate return);
   * a timeout or an aborted wait returns/throws without touching the run — a
   * disconnect or deadline never starts another run and never cancels this one.
   * Both the initial lookup and the final retrieval are authorized.
   */
  async waitForRun(
    workspaceId: string,
    runId: string,
    waitMs: number,
    options: RunWaitOptions = {},
  ): Promise<Run> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const bounded = normalizeWaitMs(waitMs)
    const signal = options.signal
    if (signal?.aborted === true) throw abortError("wait cancelled")
    if (this.broker === undefined) {
      return this.waitByPolling(workspaceId, runId, bounded, signal)
    }
    return this.waitByBroker(workspaceId, runId, bounded, this.broker, signal)
  }

  async get(workspaceId: string, runId: string): Promise<Run> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const run = this.mustGet(workspaceId, runId)
    const waitingFor = this.trigger?.waitingFor(runId)
    return waitingFor === undefined ? run : { ...run, waitingFor }
  }

  /** Metadata-only snapshot for the MCP run resource; same authorization and not-found hiding as `get`. */
  async getSnapshot(workspaceId: string, runId: string): Promise<RunSnapshotSource> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const snapshot = this.runs.getRunSnapshot(runId, workspaceId)
    if (snapshot === undefined) throw new NotFoundError(`run ${runId} not found`)
    return snapshot
  }

  async listByWorkflow(workspaceId: string, workflowId: string): Promise<{ items: readonly Run[]; total: number }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.runs.listByWorkflow(workflowId, workspaceId)
  }

  async listByWorkspace(workspaceId: string): Promise<{ items: readonly Run[]; total: number }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.runs.listByWorkspace(workspaceId)
  }

  async getLatest(workspaceId: string, workflowId: string): Promise<Run | undefined> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.runs.getLatestRun(workflowId, workspaceId)
  }

  async getLatestFailed(workspaceId: string, workflowId: string): Promise<Run | undefined> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.runs.getLatestFailedRun(workflowId, workspaceId)
  }

  /** The newest run of each named workflow, from one query; never-run workflows are absent. */
  async latestByWorkflow(
    workspaceId: string,
    workflowIds: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly runId: string; readonly status: Run["status"] }>> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.runs.latestRunsByWorkflow(workspaceId, workflowIds)
  }

  /**
   * Bounded compact history: identity, status, timing and failure counts per
   * row, never per-node results. Pages with an opaque filter-bound
   * revision-safe cursor, like workflow search.
   */
  async history(
    workspaceId: string,
    filters: { readonly workflowId?: string; readonly status?: Run["status"] },
    limit: number,
    cursor: string | undefined,
  ): Promise<{ items: readonly RunSummaryRow[]; nextCursor: string | null }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const snapshot = this.runs.runHistorySnapshot(workspaceId, filters)
    const after = cursor === undefined
      ? undefined
      : openHistoryCursor(cursor, { workspaceId, workflowId: filters.workflowId, status: filters.status }, snapshot).after
    const page = this.runs.listRunSummaries(workspaceId, filters, after, limit)
    const last = page.items[page.items.length - 1]
    return {
      items: page.items,
      nextCursor: page.hasMore && last !== undefined
        ? sealHistoryCursor({
          workspaceId,
          ...(filters.workflowId !== undefined ? { workflowId: filters.workflowId } : {}),
          ...(filters.status !== undefined ? { status: filters.status } : {}),
          after: { createdAt: last.createdAt, runId: last.runId },
          snapshot: page.snapshot,
        })
        : null,
    }
  }

  /**
   * Targeted evidence for a small node set. Selection runs before the
   * transport's redaction pass, so masking keeps its original context.
   */
  async getNodeEvidence(workspaceId: string, runId: string, selection: EvidenceSelection): Promise<NodeEvidencePage> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const source = this.runs.getNodeResults(runId, workspaceId, selection.nodeIds)
    if (source === undefined) throw new NotFoundError(`run ${runId} not found`)
    return buildNodeEvidencePage(source, selection, (id) => this.runs.hasArtifact(id))
  }

  async cancel(workspaceId: string, runId: string): Promise<Run> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, runId)
    // Abort a live/queued run at the scheduler (the executor stops at its next
    // checkpoint and emits run.finished); then mark the row cancelled. For a run
    // the scheduler doesn't track (already terminal, or no scheduler), this write
    // is the whole cancel.
    this.trigger?.cancel(runId)
    const updated = this.runs.updateStatus(runId, "cancelled") ? this.runs.getById(runId) : undefined
    if (updated === undefined) throw new NotFoundError(`run ${runId} not found`)
    return updated
  }

  /**
   * Delete one finished run. A run still pending or running is refused rather
   * than deleted under the scheduler: cancel it first.
   */
  async deleteRun(workspaceId: string, runId: string): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const run = this.mustGet(workspaceId, runId)
    if (!this.runs.delete(runId, workspaceId)) {
      if (run.status === "pending" || run.status === "running") {
        throw new ConflictError(`run ${runId} is ${run.status}; cancel it before deleting it`)
      }
      // Finished, yet not deleted: it is another branch's, or its workflow is not on this one.
      throw new NotFoundError(`run ${runId} is not on the branch that is open`)
    }
  }

  /** Delete the finished runs of a workflow on the open branch; live runs are kept, and so are unlabelled ones off the main branch. */
  async clearHistory(workspaceId: string, workflowId: string): Promise<{ deleted: number }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return { deleted: this.runs.deleteByWorkflow(workflowId, workspaceId) }
  }

  /** Whether a screenshot a step result names is still stored (Settings › Storage may have removed it). */
  hasArtifact(artifactId: string): boolean {
    return this.runs.hasArtifact(artifactId)
  }

  // --- Executor-internal progress writes (field-level, decision #6b) ---

  /** Upsert one node's status entry for the run — single-row write, not whole-row. */
  appendNodeStatus(runId: string, nodeId: string, entry: JsonValue): void {
    this.runs.appendNodeStatus(runId, nodeId, entry)
  }

  /** Merge freshly extracted variables into the run — targeted column write. */
  setExtractedVariables(runId: string, variables: Record<string, JsonValue>): void {
    this.runs.mergeExtractedVariables(runId, variables)
  }

  /** Transition the run to a terminal status (completed/failed/cancelled/interrupted). */
  completeRun(runId: string, status: Run["status"], error?: string): Run | undefined {
    return this.runs.updateStatus(runId, status, error) ? this.runs.getById(runId) : undefined
  }

  /**
   * `browser.inspect`: run the workflow headless up to `beforeNodeId` (all of
   * it when absent) and return the page it left open — or, with a `runId` from
   * an earlier call, the page that inspection read. The run is an ordinary one
   * — in history, and an agent's needs the user's approval to send secrets — so
   * this waits for it, bounded by `waitMs`. A deadline or a caller that goes
   * away never cancels it; the page stays keyed by its runId, readable again
   * until it expires, so a follow-up read (a different scope or window) starts
   * no second run and asks for no second approval.
   */
  async inspectBrowser(
    workspaceId: string,
    input: BrowserInspectInput,
    options: { readonly agent?: string; readonly signal?: AbortSignal } = {},
  ): Promise<BrowserInspection> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const waitMs = normalizeWaitMs(input.waitMs)
    // Scope/window/maxBytes shape the READ of the kept page, so they apply on
    // both entry points — a new run and a continue-by-runId alike.
    const read = snapshotReadOf(input)
    if (input.runId !== undefined) {
      if (input.workflowId !== undefined) throw new ValidationError("Pass workflowId or runId, not both.")
      return this.continueInspection(workspaceId, input.runId, read, waitMs, options)
    }
    if (options.signal?.aborted === true) throw abortError("inspect cancelled")
    // An inspection is a real run up to its stop: it is refused for missing
    // values like any other, over the whole workflow it would replay.
    if (input.workflowId !== undefined) await this.requireInputs(workspaceId, input.workflowId, input.selectedEnvironmentId, options.agent)
    const { runId, kept } = this.startInspection(workspaceId, input, options)
    return this.finishInspection(await this.waitForRun(workspaceId, runId, waitMs, options), kept, read)
  }

  /** Validate a new inspection and enqueue its run, recording the entry its page lands in. */
  private startInspection(
    workspaceId: string,
    input: BrowserInspectInput,
    options: { readonly agent?: string; readonly signal?: AbortSignal },
  ): { readonly runId: string; readonly kept: KeptInspection } {
    if (input.workflowId === undefined) throw new ValidationError("Pass a workflowId to inspect, or a runId to keep waiting on an inspection.")
    const trigger = this.trigger
    if (trigger === undefined) throw new Error("No run scheduler is available")
    const kept: KeptInspection = {
      workspaceId,
      page: undefined,
      storedAt: Date.now(),
      ...(input.beforeNodeId !== undefined ? { beforeNodeId: input.beforeNodeId } : {}),
    }
    const runId = trigger.enqueue({
      workspaceId,
      workflowId: input.workflowId,
      ...(input.variables !== undefined ? { variables: input.variables } : {}),
      inspect: {
        ...(input.beforeNodeId !== undefined ? { beforeNodeId: input.beforeNodeId } : {}),
        screenshot: input.screenshot,
        done: (page) => {
          kept.page = page
          kept.storedAt = Date.now()
        },
      },
      ...(input.selectedEnvironmentId !== undefined ? { selectedEnvironmentId: input.selectedEnvironmentId } : {}),
      ...(options.agent !== undefined ? { agent: options.agent } : {}),
    })
    this.inspections.set(runId, kept)
    this.pruneInspections()
    return { runId, kept }
  }

  /** Wait on an earlier inspection by its run id; never enqueues anything. */
  private async continueInspection(
    workspaceId: string,
    runId: string,
    read: SnapshotRead,
    waitMs: number,
    options: RunWaitOptions,
  ): Promise<BrowserInspection> {
    this.pruneInspections()
    const kept = this.inspections.get(runId)
    if (kept === undefined || kept.workspaceId !== workspaceId) {
      throw this.inspectionGone(runId)
    }
    // The caller is using it: keep it alive for the next continuation.
    kept.storedAt = Date.now()
    return this.finishInspection(await this.waitForRun(workspaceId, runId, waitMs, options), kept, read)
  }

  /**
   * Shape one read of an inspection. A terminal read keeps the entry — the
   * page stays readable by its runId until it expires or is displaced, so a
   * caller can read it again (another scope, another window) without a second
   * run — while a run still going keeps it for the next `runId` call.
   */
  private finishInspection(run: Run, kept: KeptInspection, read: SnapshotRead): BrowserInspection {
    const result = inspectionResult(run, kept.page, {
      ...(kept.beforeNodeId !== undefined ? { beforeNodeId: kept.beforeNodeId } : {}),
      ...read,
    })
    if (result.terminal) kept.storedAt = Date.now()
    return result
  }

  private inspectionGone(runId: string): NotFoundError {
    return new NotFoundError(
      `run ${runId} is not a browser inspection whose page is still kept: its page has expired `
        + "(kept for 10 minutes after its last read). Call browser_inspect with a workflowId to inspect again.",
    )
  }

  /** Drop expired inspections, then the oldest beyond the cap, so pages never accumulate. */
  private pruneInspections(): void {
    const now = Date.now()
    for (const [runId, kept] of this.inspections) {
      if (now - kept.storedAt > BROWSER_INSPECTION_TTL_MS) this.inspections.delete(runId)
    }
    while (this.inspections.size > MAX_BROWSER_INSPECTIONS) {
      const oldest = this.inspections.keys().next().value
      if (oldest === undefined) break
      this.inspections.delete(oldest)
    }
  }

  /** Active broker-wait subscriptions — exposed for tests to assert no leak. */
  getActiveWaitCount(): number {
    return this.activeWaits
  }

  private activeWaits = 0

  private async enqueueRun(workspaceId: string, input: RunCreateInput, agent?: string): Promise<Run> {
    if (this.trigger !== undefined) {
      // The scheduler creates the run row (status pending→running) and starts
      // execution; re-read it to return the freshly-scheduled run.
      const runId = this.trigger.enqueue({
        workspaceId,
        workflowId: input.workflowId,
        ...(input.variables ? { variables: input.variables } : {}),
        ...(input.selectedEnvironmentId !== undefined ? { selectedEnvironmentId: input.selectedEnvironmentId } : {}),
        ...(input.data !== undefined ? { data: input.data } : {}),
        ...(input.resume !== undefined ? { resume: input.resume } : {}),
        ...(agent !== undefined ? { agent } : {}),
      })
      return this.mustGet(workspaceId, runId)
    }
    // No scheduler, nothing reads `data`; the repository keeps only row fields.
    return this.runs.create({ ...input, workspaceId })
  }

  /**
   * Retriable creation: the same `operationId` in the same workspace with the
   * same canonical request returns the first run instead of enqueueing again;
   * the same id with a changed request conflicts. Concurrent acceptance shares
   * one in-flight enqueue so two racing retries cannot both enqueue. Best
   * effort within this process lifetime — it does not promise exactly-once
   * remote HTTP side effects after a crash/restart.
   */
// fallow-ignore-next-line complexity
  private async createRunDeduped(
    workspaceId: string,
    input: RunCreateInput,
    operationId: string,
    waitMs: number,
    signal?: AbortSignal,
    agent?: string,
  ): Promise<Run> {
    const key = `${workspaceId}:${operationId}`
    const canonical = canonicalCreateRequest(input)
    const existing = this.createDedup.get(key)
    if (existing !== undefined) {
      // Workspace binding is the key's first component, so only the canonical
      // request has to be compared here.
      if (existing.canonical !== canonical) {
        throw new ConflictError("This operationId was already used with a different request; use a new operationId.", {
          operationId,
        })
      }
      // A replay whose run row is gone (deleted history) drops the entry and
      // falls through to a fresh enqueue: an idempotency key exists to make the
      // retry work, not to fail it with a not-found for a run nobody has.
      const run = this.runs.getById(existing.runId)
      if (run !== undefined && run.workspaceId === workspaceId) {
        if (waitMs === 0) return run
        return this.waitForRun(workspaceId, existing.runId, waitMs, signal !== undefined ? { signal } : {})
      }
      this.createDedup.delete(key)
    }
    const inflight = this.createInflight.get(key)
    if (inflight !== undefined) {
      const run = await inflight
      if (waitMs === 0) return this.mustGet(workspaceId, run.runId)
      return this.waitForRun(workspaceId, run.runId, waitMs, signal !== undefined ? { signal } : {})
    }
    // The input check runs inside the in-flight promise, so the lookup above
    // and this registration stay one synchronous step: a racing retry shares
    // this attempt — its refusal included — instead of starting a second one.
    const pending = (async (): Promise<Run> => {
      await this.requireInputs(workspaceId, input.workflowId, input.selectedEnvironmentId, agent)
      const run = await this.enqueueRun(workspaceId, input, agent)
      this.createDedup.set(key, { canonical, runId: run.runId })
      if (this.createDedup.size > MAX_DEDUP_ENTRIES) {
        const oldest = this.createDedup.keys().next().value
        if (oldest !== undefined) this.createDedup.delete(oldest)
      }
      return run
    })()
    this.createInflight.set(key, pending)
    try {
      const run = await pending
      if (waitMs === 0) return run
      return this.waitForRun(workspaceId, run.runId, waitMs, signal !== undefined ? { signal } : {})
    } finally {
      this.createInflight.delete(key)
    }
  }

  private async waitByBroker(
    workspaceId: string,
    runId: string,
    waitMs: number,
    broker: RunEventBroker | RunEventSource,
    signal?: AbortSignal,
  ): Promise<Run> {
    // Subscribe BEFORE re-reading current state: a completion landing between
    // lookup and subscription would otherwise be missed and the wait would
    // hang until its deadline.
    let resolveTerminal: (() => void) | undefined
    const terminalPromise = new Promise<void>((resolve) => {
      resolveTerminal = resolve
    })
    this.activeWaits += 1
    const unsubscribe = broker.subscribe((event) => {
      if (event.runId === runId && event.kind === "run.finished") {
        resolveTerminal?.()
      }
    })
    try {
      const current = this.mustGet(workspaceId, runId)
      if (isTerminalStatus(current.status)) {
        return current
      }
      if (waitMs === 0) return current
      throwIfAborted(signal)
      await waitForTerminal(terminalPromise, waitMs, signal)
      // Re-check the final retrieval: the workspace may have been deleted while
      // waiting, and the initial check must not grant a future read.
      await this.scopeResolver.assertWorkspaceVisible(workspaceId)
      return this.mustGet(workspaceId, runId)
    } finally {
      this.activeWaits -= 1
      unsubscribe()
    }
  }

  private async waitByPolling(
    workspaceId: string,
    runId: string,
    waitMs: number,
    signal?: AbortSignal,
  ): Promise<Run> {
    const current = this.mustGet(workspaceId, runId)
    if (isTerminalStatus(current.status) || waitMs === 0) return current
    throwIfAborted(signal)
    const deadline = Date.now() + waitMs
    for (;;) {
      throwIfAborted(signal)
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        await this.scopeResolver.assertWorkspaceVisible(workspaceId)
        return this.mustGet(workspaceId, runId)
      }
      await sleep(Math.min(POLL_INTERVAL_MS, remaining), signal)
      const latest = this.mustGet(workspaceId, runId)
      if (isTerminalStatus(latest.status)) {
        await this.scopeResolver.assertWorkspaceVisible(workspaceId)
        return latest
      }
    }
  }

  private mustGet(workspaceId: string, runId: string): Run {
    const run = this.runs.getById(runId)
    if (run === undefined || run.workspaceId !== workspaceId) {
      throw new NotFoundError(`run ${runId} not found`)
    }
    return run
  }
}

const MAX_DEDUP_ENTRIES = 500
const MAX_LOAD_RUNS_KEPT = 20
/** `browser.inspect` pages kept for a later `runId` read, and for how long. */
const MAX_BROWSER_INSPECTIONS = 20
const BROWSER_INSPECTION_TTL_MS = 10 * 60_000
const POLL_INTERVAL_MS = 20

const TERMINAL_RUN_STATUSES: ReadonlySet<Run["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
])

function isTerminalStatus(status: Run["status"]): boolean {
  return TERMINAL_RUN_STATUSES.has(status)
}

/** Read `aborted` through a helper so TypeScript does not narrow it away across awaits. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && (signal.aborted as boolean) === true
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (isAborted(signal)) throw abortError("wait cancelled")
}

export function normalizeWaitMs(waitMs: number | undefined): number {
  if (waitMs === undefined) return RUN_WAIT_DEFAULT_MS
  if (!Number.isFinite(waitMs)) return RUN_WAIT_DEFAULT_MS
  const floored = Math.floor(waitMs)
  if (floored <= 0) return 0
  return Math.min(floored, RUN_WAIT_MAX_MS)
}

/** Canonical request for idempotency: what actually affects the enqueued run. */
function canonicalCreateRequest(input: RunCreateInput): string {
  return JSON.stringify({
    workflowId: input.workflowId,
    status: input.status ?? "pending",
    trigger: input.trigger ?? "manual",
    variables: sortJsonValue(input.variables ?? {}),
    selectedEnvironmentId: input.selectedEnvironmentId ?? null,
    nodeStatuses: sortJsonValue(input.nodeStatuses ?? {}),
    data: sortJsonValue(input.data ?? null),
    resume: sortJsonValue(input.resume ?? null),
  })
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue)
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortJsonValue(record[key])
    }
    return sorted
  }
  return value
}

function waitForTerminal(
  terminalPromise: Promise<void>,
  waitMs: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  let onAbort: (() => void) | undefined
  const cleanup = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (signal !== undefined && onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort)
    }
  }
  return new Promise<void>((resolve, reject) => {
    if (isAborted(signal)) {
      cleanup()
      reject(abortError("wait cancelled"))
      return
    }
    timer = setTimeout(() => {
      cleanup()
      resolve()
    }, waitMs)
    // Don't let a bounded wait keep the process alive on quit.
    timer.unref?.()
    void terminalPromise.then(() => {
      cleanup()
      resolve()
    })
    if (signal !== undefined) {
      onAbort = () => {
        cleanup()
        reject(abortError("wait cancelled"))
      }
      signal.addEventListener("abort", onAbort, { once: true })
    }
  })
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isAborted(signal)) {
      reject(abortError("wait cancelled"))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError("wait cancelled"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

