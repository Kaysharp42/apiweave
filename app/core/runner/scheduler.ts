import path from "node:path"
import type { ResolvedSecretInfo } from "@shared/types/ResolvedSecretInfo"
import type { RunEvent, RunTerminalStatus } from "@shared/types/RunProgressEvent"
import type { JsonValue } from "@shared/types/JsonValue"
import { FOOTAGE_MIME } from "@shared/browser/footage_file"
import { withoutCanvasOnlyNodes } from "@shared/graph/frames"
import { PLACEHOLDER_REFERENCE_RE } from "@shared/analysis/variable_references"
import { readDotPath } from "@shared/extractors/extractorPath"
import type { RunResult } from "@shared/types/RunResult"
import type { RunIteration } from "@shared/types/RunIteration"
import type { Run } from "@shared/types/Run"
import type { RunResumeRequest } from "@shared/types/RunResumeRequest"
import type { RunStartedBy } from "@shared/types/RunStartedBy"
import type { Workflow } from "@shared/types/Workflow"
import type { RunRepository } from "../repositories/RunRepository"
import type { WorkflowRepository } from "../repositories/WorkflowRepository"
import type { EnvironmentRepository } from "../repositories/EnvironmentRepository"
import type { AgentRunApproval } from "@shared/types/AgentRunApproval"
import type { ContractMode } from "@shared/types/ContractMode"
import type { AgentRunApprovalCreate, AgentRunApprovalLookup } from "../repositories/AgentRunApprovalRepository"
import type { ClockProvider, RngProvider } from "./harness/providers"
import type { SnapshotStore } from "./snapshots"
import { WorkflowExecutor, type WorkflowGraph, type ExecutorDeps, type ExecutorOutput, type ExecutorProgressEvent, type NodeResultEvent, type ResolvedSubWorkflow } from "./executor"
import { DynamicFunctions } from "./dynamic_functions"
import { SafeHttp } from "./safe_http"
import { safeErrorClass } from "./stored_error"
import { NotFoundError, ValidationError } from "../ipc/errors"
import { downstreamOf, maskedVariablesRead, resumeEntries, seedResults, seedVariables, withBrowserChainStart, type ResumeSeed } from "./resume"
import { extractSecretRefsFromString, redactUrlForRunHistory, sanitizeVariablesWithoutFragments } from "../services/secret_utils"
import { createSecretMasker } from "./secret_masker"
import { ExecutorOutputShape, maskOwn, ProgressEventShape } from "./run_mask"
import type { OAuthTokenCache } from "./oauth"
import { BrowserSession, type BrowserLaunchSettings } from "./browser/session"
import { inspectPage, type InspectedPage } from "./browser/inspect"
import { calledBrowserSources } from "@shared/browser/workflow_browser_sources"
import { reachableWorkflows } from "./reachable_workflows"
import { filesSentBy, isInGitFolder, readRunFile, realFile } from "./run_files"
import type { RunFilesRequest } from "../services/run_file_permissions"
import { resolveWorkflowBrowser } from "@shared/browser/resolve_workflow_browser"

const DEFAULT_CONCURRENCY_CAP = 4

/** Who started a queued run, as stored with it: a project run wins, then an agent, else the user. */
function startedByOf(request: Pick<EnqueueRequest, "agent" | "projectRunId">): RunStartedBy {
  if (request.projectRunId !== undefined) {
    return { kind: "project", projectRunId: request.projectRunId, ...(request.agent !== undefined ? { agent: request.agent } : {}) }
  }
  return request.agent !== undefined ? { kind: "agent", name: request.agent } : { kind: "user" }
}

/**
 * The run error of an agent-started run the user did not allow to send
 * secrets. Fixed text — it is persisted and shown in History, and the MCP run
 * projection recognises it to report `deniedByUser` without exposing errors.
 */
export const AGENT_RUN_DENIED_ERROR =
  "Not run: an agent started this run and it was not allowed to send secrets"

/** The run error of a run the user did not let read files on this computer. Fixed text, for the same reasons. */
export const RUN_FILES_DENIED_ERROR = "Not run: it was not allowed to read files on this computer"

/** The run error of a workflow that sends a file inside a git folder: nobody is asked about one. */
export const GIT_FILES_ERROR = "Not run: files inside a git folder are never sent."

/** Whether the user's answer stopped a run. */
export function isDeniedByUser(run: Pick<Run, "error">): boolean {
  return run.error === AGENT_RUN_DENIED_ERROR || run.error?.startsWith(RUN_FILES_DENIED_ERROR) === true
}

/**
 * What the user answered when an agent-started run asked to send secrets.
 * "once" allows that one run; "session" and "always" also skip the question
 * for later runs of the same agent, workflow, secrets and destinations — in
 * memory until the app exits, and in the store, respectively.
 */
export type AgentRunApprovalDecision = "once" | "session" | "always" | "deny"

/**
 * The slice of the approval store the scheduler reads and writes. The
 * repository satisfies it; absent, "Never ask again" holds for the app session
 * only. A remembered answer stops matching — and the question returns — the
 * moment the secrets, destinations or scripts change.
 */
export interface AgentRunApprovalStore {
  find(lookup: AgentRunApprovalLookup): AgentRunApproval | undefined
  save(input: AgentRunApprovalCreate): AgentRunApproval
}

/** What the user is asked before an agent-started run may use secrets. */
export interface AgentRunApprovalRequest {
  readonly runId: string
  /** The MCP client's own name for itself — self-reported, shown as such. */
  readonly agent: string
  readonly workflowName: string
  /** Secret names that resolved to a value and would be sent. */
  readonly secretNames: readonly string[]
  /**
   * Where the run's requests go: the host where a URL resolves statically
   * (literal, `{{env.*}}`, `{{variables.*}}`), the URL as written otherwise.
   * Once allowed, a request to any host not listed here fails.
   */
  readonly destinations: readonly string[]
  /**
   * The run includes http-request scripts. A pre-request script can rewrite a
   * request (within `destinations`), and reads secrets by name.
   */
  readonly runsScripts: boolean
}

/** An approval request plus the identity the answer would be remembered by. */
interface AgentRunApprovalAttempt extends AgentRunApprovalRequest {
  readonly workspaceId: string
  readonly workflowId: string
}

/** The most moving pictures one run stores; its later steps show their screenshots in the video. */
const RUN_FOOTAGE_MAX_BYTES = 50 * 1024 * 1024

/** The reason to abort with when the program ends under a run: it is then `interrupted`, not `cancelled`. */
export const INTERRUPTED = "interrupted"

function endingOf(signal: AbortSignal): "cancelled" | "interrupted" {
  return signal.reason === INTERRUPTED ? "interrupted" : "cancelled"
}

/** The question about files, with what the run read: what a host may tie a kept answer to. */
export interface RunFilesQuestion extends RunFilesRequest {
  readonly workflowId: string
  /** The steps of the workflow and of every workflow it calls, by workflow id, as this run read them. */
  readonly nodes: Readonly<Record<string, WorkflowGraph["nodes"]>>
  /** The edges of the same workflows, by workflow id. */
  readonly edges: Readonly<Record<string, WorkflowGraph["edges"]>>
  /** The variables each of them starts with, by workflow id; for the run's own workflow with those the run was given. */
  readonly variables: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** The environment of the run, with the variables read from it. */
  readonly environment?: { readonly environmentId: string; readonly variables: Readonly<Record<string, unknown>> }
  /** The run reads a row of a data-driven start, which can fill in an address too. The row itself is not passed on. */
  readonly dataRow?: true
  /** Asked while the run is going, before a sending that the question at its start did not cover. */
  readonly late?: true
}

export interface SchedulerDeps {
  readonly runs: RunRepository
  readonly workflows: WorkflowRepository
  readonly environments?: EnvironmentRepository
  readonly http: SafeHttp
  readonly functions: DynamicFunctions
  readonly clock: ClockProvider
  readonly rng: RngProvider
  readonly emitProgress?: (runId: string, event: RunEvent) => void
  readonly concurrencyCap?: number
  /** Trusted runtime secret resolver — opens sealed boxes down the env > workspace
   * chain. Returns the plaintext plus which scope won (or null/null when unset),
   * so the run can record safe resolution metadata for masked-secret debugging. */
  readonly resolveSecret?: (
    name: string,
    chain: { environmentId?: string; workspaceId?: string },
  ) => Promise<{ plaintext: string | null; scopeType: "environment" | "workspace" | null }>
  /**
   * Ask the user, over a path no MCP client can reach, whether an
   * agent-started run may send the secrets it resolved. Resolves what they
   * answered; "deny" on timeout or `signal` (the run was cancelled). Absent
   * means no one can be asked, so such a run is refused.
   */
  readonly approveAgentRun?: (request: AgentRunApprovalRequest, signal: AbortSignal) => Promise<AgentRunApprovalDecision>
  /**
   * Answers the user chose to remember ("Never ask again"). A matching row
   * skips the dialog; an edit to the approved shape changes the fingerprint
   * and asks again. Absent: remembered answers hold for the app session only.
   */
  readonly agentRunApprovals?: AgentRunApprovalStore
  /**
   * Whether a run may read these files on this computer and send them to these
   * hosts, each with its scheme. Asked before its first step, whoever started it, and again before a
   * file goes to a host that was not in the question. Absent: it may read none.
   * A string is a no as well, which the run's error then ends with.
   */
  readonly allowFiles?: (request: RunFilesQuestion, signal: AbortSignal, waiting: (words: string) => void) => Promise<boolean | string>
  /**
   * Whether a run may tell what is at a path: that nothing is there, or that it is inside a git folder.
   * Absent: it may. Where it may not, it answers as for a file it was not allowed.
   */
  readonly mayTellAbout?: (workspaceId: string, file: string) => Promise<boolean>
  /** OAuth 2.0 tokens kept across runs (the app session, a CLI process). Absent: each run fetches its own. */
  readonly oauthTokens?: OAuthTokenCache
  /** Overrides every node's `contract` setting for the run (the CLI's `--contract` flag). */
  readonly contract?: ContractMode
  /** Snapshot baselines for the `matchesSnapshot` operator (the workspace database). */
  readonly snapshots?: SnapshotStore
  /** Records every snapshot baseline again instead of comparing (the CLI's `--update-snapshots`). */
  readonly updateSnapshots?: boolean
  /**
   * How a run starts its browser for `browser` nodes (Settings → Browser, the
   * CLI's flags), read as each run starts. A run an agent started is headless
   * whatever this says, so an agent never opens a window on the user's screen.
   * Absent: headless, the first installed of Chrome, Edge and Chromium.
   */
  readonly browser?: () => BrowserLaunchSettings
  /** Once aborted, every run is cancelled, and so is any enqueued later. Aborted with {@link INTERRUPTED}, they end `interrupted`. */
  readonly stop?: AbortSignal
  /** Stores each browser step's screenshot (the run_artifacts table). Absent: screenshots are not kept. */
  readonly saveArtifact?: ExecutorDeps["saveArtifact"]
  /** Whether browser steps' moving pictures are kept for the run's video (Settings › Storage), read as each run starts. Absent: they are not. */
  readonly keepFootage?: () => boolean
  /** Secrets no screenshot or footage may show, whether or not a run looks them up (the CLI's, for a program built on it). */
  readonly hiddenOnPages?: ExecutorDeps["hiddenOnPages"]
  /** Told why a recorded step has no footage (the CLI, for a program built on it). */
  readonly onFootageSkipped?: ExecutorDeps["onFootageSkipped"]
  /**
   * Writes a secret back into the scope it resolved from — a refreshed OAuth
   * token set replacing the one it was refreshed from. Absent: never written.
   */
  readonly saveSecret?: (
    name: string,
    value: string,
    scope: { workspaceId: string; scopeType: "environment" | "workspace"; scopeId: string },
  ) => Promise<void>
}

/**
 * `browser_inspect`: run the workflow up to a node, then read the page it left
 * open before the browser closes. Always headless.
 */
export interface RunInspection {
  /** The run stops before this node. Absent: the whole workflow runs. */
  readonly beforeNodeId?: string
  /** Also take a screenshot, painted over like a failed step's. */
  readonly screenshot: boolean
  /**
   * Called once the run has stopped and before it is reported finished, with
   * the page masked by the run's masker, or null when no browser step opened
   * one. Not called when the run is cancelled or fails to execute.
   */
  readonly done: (page: InspectedPage | null) => void
}

/**
 * Where a replay stops: before a node, which does not run (re-pick, re-record
 * from it), or after it, which runs while nothing after it does (record after it).
 */
export type ReplayStop = { readonly beforeNodeId: string } | { readonly afterNodeId: string }

/**
 * Re-pick an element, re-record from a step or record after one: run the
 * workflow up to a node in a browser the caller owns, so the page it leaves is
 * still open, and still on the user's screen, once the run is over.
 */
export interface RunReplay {
  readonly stop: ReplayStop
  /** The run's browser. The scheduler never closes it: the caller takes the page over and closes it. */
  readonly session: BrowserSession
}

export interface EnqueueRequest {
  readonly workspaceId: string
  readonly workflowId: string
  /** Rerun part of the workflow from an earlier run of it — see core/runner/resume.ts. */
  readonly resume?: RunResumeRequest
  readonly variables?: Readonly<Record<string, unknown>>
  readonly selectedEnvironmentId?: string | null
  /** Set when an agent started the run over MCP: the client's name. */
  readonly agent?: string
  /** Set when the run is one workflow of a project run; stored with the run as who started it. */
  readonly projectRunId?: string
  /** The data row this run reads as `{{data.<column>}}`. Held in memory only, never stored with the run. */
  readonly data?: Readonly<Record<string, JsonValue>>
  /** Where the run sits in a data-driven run; stored with the run. */
  readonly iteration?: RunIteration
  /** Read the page the run leaves open (`browser_inspect`). Held in memory only. */
  readonly inspect?: RunInspection
  /** Leave the page open for the caller (re-pick, re-record). Held in memory only. */
  readonly replay?: RunReplay
}

/** What a host says about a wait, as it is shown: one line of plain text, of at most 200 characters. */
function waitingWords(words: string): string {
  const line = words.toWellFormed().replace(/\p{Bidi_Control}/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim()
  // Zero-width characters alone show nothing, so they are no words. Among others they stay: they join emoji.
  if (/^[\p{Default_Ignorable_Code_Point}\s]*$/u.test(line)) return ""
  const characters = [...line]
  return characters.length > 200 ? `${characters.slice(0, 199).join("")}…` : line
}

/**
 * In-process async run scheduler: a single-process queue with a concurrency cap.
 *
 * On startup, `reconcileOnStartup()` marks any runs left in `pending`/`running`
 * as `interrupted` (terminal) — never auto-resumes. Re-run is the user's choice.
 *
 * Cancellation: per-run `AbortController`; the executor checks between nodes.
 * Progress: the executor's `node.completed` events are proxied to the renderer
 * via the `emitProgress` dep AND written to the DB via `appendNodeStatus`
 * (field-level, decision #6b).
 */
export class RunScheduler {
  private readonly activeRuns = new Map<string, AbortController>()
  /** runId → agent name, for runs an agent started. In memory: a restart interrupts every run anyway. */
  private readonly agentRuns = new Map<string, string>()
  /**
   * "Allow for this session" answers, keyed like {@link AgentRunApprovalStore}
   * rows (workspace, agent, workflow, fingerprint). In memory on purpose: a
   * restart is a fresh yes, and the shape key means an edit to the approved
   * secrets, destinations or scripts asks again even before one.
   */
  private readonly sessionApprovals = new Set<string>()
  /** runId → its iteration's data row. In memory for the same reason, and so a data file's values are never written to history. */
  private readonly runData = new Map<string, Readonly<Record<string, JsonValue>>>()
  /** runId → the page read it was started for (`browser_inspect`). */
  private readonly runInspections = new Map<string, RunInspection>()
  /** runId → the replay it was started for, whose browser outlives it. */
  private readonly runReplays = new Map<string, RunReplay>()
  private readonly queue: string[] = []
  /** runId → callers of {@link whenFinished} still waiting on it. */
  private readonly finishWaiters = new Map<string, ((status: RunTerminalStatus) => void)[]>()
  /** For each run that waits for an answer about files: the words of its open questions, in the order they came. */
  private readonly waits = new Map<string, Map<symbol, string>>()
  private draining = false
  private cap: number

  public constructor(private readonly deps: SchedulerDeps) {
    this.cap = deps.concurrencyCap ?? DEFAULT_CONCURRENCY_CAP
    const stop = deps.stop
    stop?.addEventListener("abort", () => {
      for (const runId of [...this.queue, ...this.activeRuns.keys()]) this.cancel(runId, endingOf(stop))
    }, { once: true })
  }

  /** Raise the cap so a load run's iterations really run at once. Never lowered. */
  // fallow-ignore-next-line unused-class-member -- implements LoadScheduler; load runs call it through the interface.
  public ensureConcurrency(count: number): void {
    if (count <= this.cap) return
    this.cap = count
    void this.drain()
  }

  /** Whether the workflow, or any workflow it calls, has browser steps. */
  public hasBrowserSteps(workflowId: string, workspaceId: string): boolean {
    const workflow = this.deps.workflows.getByIdInWorkspace(workflowId, workspaceId)
    return workflow ? reachableWorkflows(this.deps.workflows, workflowId, workflow, workspaceId).nodes.some((node) => node.type === "browser") : false
  }

  public getActiveCount(): number {
    return this.activeRuns.size
  }

  public getQueueLength(): number {
    return this.queue.length
  }

  public enqueue(request: EnqueueRequest): string {
    // Object-level ownership check: the workflow must live in the run's workspace.
    // RunService authorizes the workspaceId but passes workflowId through untouched,
    // so without this a caller could execute another workspace's graph under their
    // run. Existence-hiding 404 mirrors WorkflowService's scoped reads.
    const workflow = this.deps.workflows.getByIdInWorkspace(request.workflowId, request.workspaceId)
    if (!workflow) {
      throw new NotFoundError("workflow not found")
    }
    checkStopAt(request, workflow.nodes)
    // Inherit the workflow's stored `selectedEnvironmentId` when the caller
    // omits it (an MCP agent running a workflow without a UI dropdown, or the
    // canvas's Run button before the environment picker has a value). Without
    // this, `runs_create` echoes `selectedEnvironmentId: null` even when the
    // workflow has one set, the run row stays null, and any `{{env.*}}`
    // placeholder goes out as literal text — a 401 from the target that is
    // indistinguishable from wrong credentials. `undefined` means "use the
    // workflow's default"; an explicit `null` means "run with no environment".
    // This is the only place the default is applied: `executeRun` reads the
    // run row as is, so a stored null really runs with none.
    const inheritedEnvironmentId =
      request.selectedEnvironmentId === undefined
        ? workflow.selectedEnvironmentId ?? null
        : request.selectedEnvironmentId
    // A rerun starts from the source run's variables; the caller's own win.
    const resume = request.resume ? this.planResume(workflow, request.resume, request.variables ?? {}) : undefined
    const variables = resume
      ? { ...resume.variables, ...(request.variables as Record<string, JsonValue> | undefined) }
      : request.variables as Record<string, JsonValue> | undefined
    const run = this.deps.runs.create({
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      status: "pending",
      // No `workflowRev` yet: it is recorded when the run starts, from the graph
      // it executes. A run can wait in the queue while an agent patches its
      // workflow, and it then executes the newer revision — reporting the one
      // read at enqueue would call a run that ran the current graph stale.
      ...(variables ? { variables } : {}),
      selectedEnvironmentId: inheritedEnvironmentId,
      startedBy: startedByOf(request),
      ...(request.iteration ? { iteration: request.iteration } : {}),
      ...(resume
        ? { resumeFromRunId: resume.sourceRunId, resumeFromNodeIds: resume.entries, resumeMode: request.resume?.nodeId ? "single" : "all-failed" }
        : {}),
    })
    this.holdInMemory(run.runId, request)
    this.queue.push(run.runId)
    if (this.deps.stop?.aborted === true) this.cancel(run.runId, endingOf(this.deps.stop))
    void this.drain()
    return run.runId
  }

  /** What a run needs that is never stored with it: who started it, its data row, and the page it hands back. */
  private holdInMemory(runId: string, request: EnqueueRequest): void {
    if (request.agent !== undefined) this.agentRuns.set(runId, request.agent)
    if (request.data !== undefined) this.runData.set(runId, request.data)
    if (request.inspect !== undefined) this.runInspections.set(runId, request.inspect)
    if (request.replay !== undefined) this.runReplays.set(runId, request.replay)
  }

  /**
   * The browser a run uses when its caller reads the page afterwards, and the
   * node it stops before. An inspection gets a headless browser of its own,
   * which the run closes once the page is read; a replay brings a browser the
   * caller owns and closes. Undefined for an ordinary run: the executor
   * launches and closes one itself.
   */
  private pageHandOff(runId: string): {
    readonly inspectSession?: BrowserSession
    readonly session?: BrowserSession
    readonly stopBeforeNodeId?: string
    readonly stopAfterNodeId?: string
  } {
    const inspection = this.runInspections.get(runId)
    if (inspection !== undefined) {
      // Headless whoever asked: nothing is shown to anyone.
      const inspectSession = new BrowserSession({ ...(this.deps.browser?.() ?? {}), headless: true })
      return { inspectSession, session: inspectSession, ...(inspection.beforeNodeId !== undefined ? { stopBeforeNodeId: inspection.beforeNodeId } : {}) }
    }
    const replay = this.runReplays.get(runId)
    if (replay === undefined) return {}
    return "afterNodeId" in replay.stop
      ? { session: replay.session, stopAfterNodeId: replay.stop.afterNodeId }
      : { session: replay.session, stopBeforeNodeId: replay.stop.beforeNodeId }
  }

  /** A run's browser: headless when an agent started it, whatever the setting says. */
  private browserSettings(agent: string | undefined): BrowserLaunchSettings {
    const settings = this.deps.browser?.() ?? { headless: true }
    return agent === undefined ? settings : { ...settings, headless: true }
  }

  /** A finished run's per-node results, for a load run to fold before clearing them. */
  // fallow-ignore-next-line unused-class-member -- implements LoadScheduler; load runs call it through the interface.
  public resultsOf(runId: string): readonly RunResult[] {
    return this.deps.runs.getById(runId)?.results ?? []
  }

  /** Drop a finished iteration's per-node results and bodies: load-mode retention. */
  // fallow-ignore-next-line unused-class-member -- implements LoadScheduler; load runs call it through the interface.
  public clearIterationResults(runId: string): void {
    this.deps.runs.clearNodeResults(runId)
  }

  /** Apply the workflow's history retention now: a load run does it on entry and once its last iteration settles. */
  // fallow-ignore-next-line unused-class-member -- implements LoadScheduler; load runs call it through the interface.
  public pruneHistory(workflowId: string): void {
    this.deps.runs.pruneHistory(workflowId)
  }

  /** What `runId` waits for, in the host's words; undefined when it does not wait. */
  public waitingFor(runId: string): string | undefined {
    return [...(this.waits.get(runId)?.values() ?? [])].at(-1)
  }

  public cancel(runId: string, as: "cancelled" | "interrupted" = "cancelled"): boolean {
    const controller = this.activeRuns.get(runId)
    if (controller) {
      controller.abort(as === "interrupted" ? INTERRUPTED : undefined)
      return true
    }
    const idx = this.queue.indexOf(runId)
    if (idx >= 0) {
      this.queue.splice(idx, 1)
      this.agentRuns.delete(runId)
      this.runData.delete(runId)
      this.runInspections.delete(runId)
      this.runReplays.delete(runId)
      this.deps.runs.updateStatus(runId, as)
      // A queued run never reached executeRun, so nothing else will publish its
      // terminal event — do it here or a subscriber waits forever (Phase 6).
      this.emitFinished(runId, as)
      return true
    }
    return false
  }

  /**
   * Resolves with the run's terminal status once it has one — at once for a
   * run that already finished, which a run can do inside `enqueue` when it
   * fails before its first await. Rejects for a run that does not exist.
   */
  public whenFinished(runId: string): Promise<RunTerminalStatus> {
    const status = this.deps.runs.getStatus(runId)
    if (status === undefined) return Promise.reject(new NotFoundError(`run ${runId} not found`))
    if (status !== "pending" && status !== "running") return Promise.resolve(status)
    return new Promise((resolve) => {
      const waiters = this.finishWaiters.get(runId) ?? []
      waiters.push(resolve)
      this.finishWaiters.set(runId, waiters)
    })
  }

  public reconcileOnStartup(): number {
    const nonTerminal = this.deps.runs.listNonTerminal()
    for (const run of nonTerminal) {
      this.deps.runs.updateStatus(run.runId, "interrupted")
    }
    return nonTerminal.length
  }

  public async shutdown(graceMs = 2000): Promise<void> {
    // Runs still queued never start: taken off first, so that a run ending below does not start the next one.
    for (const runId of [...this.queue]) this.cancel(runId, "interrupted")
    for (const controller of this.activeRuns.values()) {
      controller.abort(INTERRUPTED)
    }
    const deadline = Date.now() + graceMs
    while (this.activeRuns.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    for (const runId of this.activeRuns.keys()) {
      this.deps.runs.updateStatus(runId, "interrupted")
      // The abort above may not have driven executeRun's catch to a terminal
      // publish before the grace window closed — publish once here (the broker
      // dedups a later duplicate terminal).
      this.emitFinished(runId, "interrupted")
    }
    // Anything enqueued while this waited.
    for (const runId of [...this.queue]) this.cancel(runId, "interrupted")
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      const cap = this.cap
      while (this.queue.length > 0 && this.activeRuns.size < cap) {
        const runId = this.queue.shift()!
        void this.executeRun(runId)
      }
    } finally {
      this.draining = false
    }
  }

  /**
   * Storing the moving pictures of one run's browser steps, up to a size. Those
   * of the workflows it calls are stored with this run too: a called workflow's
   * history changes with every caller, and the video is this run's. Not for a
   * load run, an inspection or a replay, whose videos nobody watches.
   */
  private footageDeps(run: Run): Pick<ExecutorDeps, "saveFootage"> {
    const { saveArtifact, keepFootage } = this.deps
    if (saveArtifact === undefined || keepFootage?.() !== true) return {}
    if (run.iteration?.load === true || this.runInspections.has(run.runId) || this.runReplays.has(run.runId)) return {}
    let left = RUN_FOOTAGE_MAX_BYTES
    return {
      saveFootage: (nodeId, body) => {
        if (body.length > left) return undefined
        left -= body.length
        return saveArtifact({ runId: run.runId, nodeId, kind: "footage", mime: FOOTAGE_MIME, body })
      },
    }
  }

  private async executeRun(runId: string): Promise<void> {
    const controller = new AbortController()
    this.activeRuns.set(runId, controller)
    this.deps.runs.updateStatus(runId, "running")
    this.deps.emitProgress?.(runId, { kind: "run.started", runId })
    const inspection = this.runInspections.get(runId)
    const agent = this.agentRuns.get(runId)
    // The run's browser outlives the executor when someone reads its page afterwards.
    const { inspectSession, session: callerSession, stopBeforeNodeId, stopAfterNodeId } = this.pageHandOff(runId)
    // A replay's page is the caller's and stays open for them. Every other run's
    // browser is created and closed here, not by the executor: closing one means
    // waiting out Chrome's shutdown and its temporary-profile cleanup, which is
    // not part of the run and can take tens of seconds on a busy machine.
    const ownedSession = this.runReplays.has(runId)
      ? undefined
      : inspectSession ?? new BrowserSession(this.browserSettings(agent))
    const browserSession = ownedSession ?? callerSession

    try {
      const run = this.deps.runs.getById(runId)
      if (!run) throw new Error(`run ${runId} not found after create`)

      // Defense-in-depth: re-assert workflow ownership at execution time (enqueue
      // already checked), so a run row can never execute a graph outside its workspace.
      const workflow = this.deps.workflows.getByIdInWorkspace(run.workflowId, run.workspaceId)
      if (!workflow) throw new Error("workflow not found")
      // The run records the revision of the graph it executes — this read, not
      // the one enqueue made before the run waited for its slot.
      this.deps.runs.setWorkflowRev(runId, workflow.rev)

      const mergedVariables = { ...workflow.variables, ...(run.variables ?? {}) }
      const graph: WorkflowGraph = {
        // Canvas-only nodes are furniture with no edges. Left in, the executor
        // answers them with `{ status: "skipped" }` — a row in the run timeline
        // and the JUnit report for something that was never a step.
        nodes: withoutCanvasOnlyNodes(workflow.nodes) as unknown as WorkflowGraph["nodes"],
        edges: workflow.edges as unknown as WorkflowGraph["edges"],
        ...(Object.keys(mergedVariables).length > 0 ? { variables: mergedVariables as Record<string, unknown> } : {}),
      }

      const selectedEnvironmentId = run.selectedEnvironmentId ?? null
      const environments = this.deps.environments
      const environment = selectedEnvironmentId ? environments?.getById(selectedEnvironmentId) : undefined
      if (selectedEnvironmentId && (environment === undefined || environment.workspaceId !== run.workspaceId)) {
        throw new Error(`environment ${selectedEnvironmentId} not found for run ${runId}`)
      }

      // Every workflow the run can reach, read once, now: the secrets scan, the
      // agent approval and the Call Workflow nodes all see the same graphs, so
      // an edit made while the run waits for approval or runs cannot change
      // where an approved secret goes.
      const reachable = reachableWorkflows(this.deps.workflows, workflow.workflowId, workflow, run.workspaceId)
      const browserResolution = resolveWorkflowBrowser(
        { name: workflow.name, ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}) },
        calledBrowserSources(reachable.workflows, workflow.workflowId),
      )
      if (browserResolution.kind === "settings") {
        browserSession?.usePageSettings(browserResolution.settings)
      }
      const secretResolution = await this.resolveRunSecrets(reachable.nodes, selectedEnvironmentId, run.workspaceId)
      if (secretResolution.resolvedSecrets.length > 0) {
        void this.deps.runs.setResolvedSecrets(runId, secretResolution.resolvedSecrets)
      }
      const environmentVariables = environment && environments
        ? environments.resolveEffectiveVariables(environment.environmentId) as Record<string, unknown>
        : undefined

      // H10: a local agent can author a workflow and run it, so without this
      // it could send any stored secret to a host of its choosing. A run it
      // started may use secrets only once the user has seen which ones and
      // where they go. Runs without secrets proceed as before.
      // ponytail: the waiting run holds its concurrency slot until answered or timed out.
      const data = this.runData.get(runId)
      const secretNames = Object.keys(secretResolution.secrets ?? {})
      let http = this.deps.http
      if (agent !== undefined && secretNames.length > 0) {
        const destinations = requestDestinations(reachable.nodes, environmentVariables ?? {}, mergedVariables, data ?? {})
        const approved = await this.authorizeAgentRun(
          {
            runId,
            agent,
            workspaceId: run.workspaceId,
            workflowId: workflow.workflowId,
            workflowName: workflow.name,
            secretNames,
            destinations,
            runsScripts: reachable.nodes.some(hasScript),
          },
          controller.signal,
        )
        if (!approved) {
          if (controller.signal.aborted) throw new Error("cancelled")
          throw new RunDenied(AGENT_RUN_DENIED_ERROR)
        }
        // The listed hosts are a prediction: an extractor or script can
        // rewrite a variable mid-run, a Call Workflow child has variables of
        // its own, and path variables are filled in after the host. So the
        // approval is enforced where requests leave — every hop of every
        // request this run and its sub-runs send must reach a listed host.
        http = http.restrictedTo(destinations)
      }
      // A called workflow's addresses are filled in from its own variables.
      const destinations = [...reachable.workflows].flatMap(([id, { nodes, variables = {} }]) =>
        requestDestinations(
          nodes.filter((node) => filesSentBy([node]).length > 0).map((node) => ({ ...node, config: { url: node.config?.["url"] } })),
          environmentVariables ?? {},
          id === workflow.workflowId ? mergedVariables : variables,
          data,
        ),
      )
      const read = {
        nodes: Object.fromEntries([...reachable.workflows].map(([id, called]) => [id, called.nodes])),
        edges: Object.fromEntries([...reachable.workflows].map(([id, called]) => [id, called.edges])),
        variables: Object.fromEntries([...reachable.workflows].map(([id, called]) => [id, id === workflow.workflowId ? mergedVariables : called.variables ?? {}])),
        ...(selectedEnvironmentId ? { environment: { environmentId: selectedEnvironmentId, variables: environmentVariables ?? {} } } : {}),
        ...(data && Object.keys(data).length > 0 ? { dataRow: true as const } : {}),
      }
      const files = await this.authorizeFiles(run, reachable.nodes, read, {
        workflowName: workflow.name,
        ...(agent !== undefined ? { agent } : {}),
        destinations: [...new Set(destinations)],
      }, controller.signal)
      // Every value this run resolved is scrubbed from whatever leaves the
      // executor — persisted results, node snapshots, progress events — for the
      // run and its Call Workflow sub-runs alike. The executor keeps the real
      // values; only the stored/emitted copy is masked.
      // Tokens the run fetches itself (OAuth 2.0) join the set as they arrive.
      const maskedValues = new Set(Object.values(secretResolution.secrets ?? {}))
      const masker = createSecretMasker(maskedValues)
      // What the program built keeps its own field names, fixed words and ids.
      const own = { mask: masker, ids: new Set([runId, ...reachable.workflows.keys(), ...reachable.nodes.map((node) => node.nodeId)]) }
      const maskEvent = (event: ExecutorProgressEvent): ExecutorProgressEvent => maskOwn(own, event, ProgressEventShape)
      const maskOutput = (output: ExecutorOutput): ExecutorOutput => maskOwn(own, output, ExecutorOutputShape)
      const maskValue = (value: string): void => {
        if (maskedValues.has(value)) return
        maskedValues.add(value)
        masker.add(value)
      }
      const saveSecret = this.deps.saveSecret
      const secretScopes = new Map(secretResolution.resolvedSecrets.map((info) => [info.name, info.scopeType]))

      const executorDeps: ExecutorDeps = {
        clock: this.deps.clock,
        rng: this.deps.rng,
        http,
        functions: this.deps.functions,
        ...files,
        ...(environmentVariables ? { environmentVariables } : {}),
        ...(secretResolution.secrets ? { secrets: secretResolution.secrets } : {}),
        ...(data ? { data } : {}),
        ...(this.deps.contract !== undefined ? { contract: this.deps.contract } : {}),
        workflowId: run.workflowId,
        ...(this.deps.snapshots !== undefined ? { snapshots: this.deps.snapshots } : {}),
        ...(this.deps.updateSnapshots === true ? { updateSnapshots: true } : {}),
        oauthTokens: this.deps.oauthTokens ?? new Map(),
        mask: masker,
        maskValue,
        maskedValues: () => [...maskedValues],
        ...(run.iteration?.load === true ? { recordRequests: false } : {}),
        ...(browserSession !== undefined ? { browserSession } : {}),
        ...(browserResolution.kind === "refused" ? { browserRefusal: browserResolution.message } : {}),
        ...(this.deps.saveArtifact !== undefined ? { saveArtifact: this.deps.saveArtifact } : {}),
        ...this.footageDeps(run),
        ...(this.deps.hiddenOnPages !== undefined ? { hiddenOnPages: this.deps.hiddenOnPages } : {}),
        ...(this.deps.onFootageSkipped !== undefined ? { onFootageSkipped: this.deps.onFootageSkipped } : {}),
        ...(saveSecret
          ? {
              saveSecret: async (name: string, value: string) => {
                const scopeType = secretScopes.get(name)
                if (!scopeType) return
                const scopeId = scopeType === "environment" ? selectedEnvironmentId : run.workspaceId
                if (scopeId) await saveSecret(name, value, { workspaceId: run.workspaceId, scopeType, scopeId })
              },
            }
          : {}),
        emitProgress: (event) => this.handleProgress(runId, maskEvent(event)),
        resolveWorkflow: (workflowId): ResolvedSubWorkflow | undefined => reachable.workflows.get(workflowId),
        // A Call Workflow node's sub-execution is a run of the *target*
        // workflow, so it gets its own row in that workflow's history (same
        // workspace and environment as the caller). Not queued through
        // `enqueue`: it is already executing inside the caller's slot and must
        // not wait behind the concurrency cap the caller is occupying.
        subRun: {
          begin: (workflowId) => {
            const child = this.deps.runs.create({
              workspaceId: run.workspaceId,
              workflowId,
              selectedEnvironmentId,
              startedBy: { kind: "call", parentRunId: run.runId },
              // The sub-run executes the snapshot this run read when it started,
              // so it records that revision — a child patched mid-run is not what
              // ran, however new the stored workflow is by now.
              workflowRev: reachable.revisions.get(workflowId) ?? null,
            })
            this.deps.runs.updateStatus(child.runId, "running")
            own.ids.add(child.runId)
            return {
              runId: child.runId,
              // Spreading `executorDeps` carries `subRun` itself down, so a
              // sub-workflow that calls a sub-workflow is recorded too.
              deps: {
                ...executorDeps,
                // The child run's baselines belong to the workflow it runs, not the caller's.
                workflowId,
                emitProgress: (event) => this.handleProgress(child.runId, maskEvent(event)),
              },
            }
          },
          finish: (childRunId, childOutput) => {
            if (childOutput) this.recordOutcome(childRunId, maskOutput(childOutput), controller.signal)
            else if (controller.signal.aborted) this.deps.runs.updateStatus(childRunId, endingOf(controller.signal))
            else this.deps.runs.updateStatus(childRunId, "failed", "Workflow execution failed")
          },
        },
      }

      const executor = new WorkflowExecutor(executorDeps)
      const output = await executor.executeWorkflow(graph, {
        runId,
        cancelSignal: controller.signal,
        ...(run.resumeFromRunId && run.resumeFromNodeIds
          ? { startNodeIds: run.resumeFromNodeIds, resume: this.resumeSeed(run, run.resumeFromRunId, run.resumeFromNodeIds, graph, workflow.variables) }
          : {}),
        ...(stopBeforeNodeId !== undefined ? { stopBeforeNodeId } : {}),
        ...(stopAfterNodeId !== undefined ? { stopAfterNodeId } : {}),
      })

      if (inspection !== undefined && inspectSession !== undefined && !controller.signal.aborted) {
        const page = await inspectSession.currentPage()
        inspection.done(
          page === null
            ? null
            : await inspectPage(page, { mask: masker, sensitiveValues: [...maskedValues], screenshot: inspection.screenshot }),
        )
      }

      this.emitFinished(runId, this.recordOutcome(runId, maskOutput(output), controller.signal))
    } catch (error) {
      if (controller.signal.aborted) {
        this.deps.runs.updateStatus(runId, endingOf(controller.signal))
        this.emitFinished(runId, endingOf(controller.signal))
      } else if (error instanceof RunDenied) {
        this.deps.runs.updateStatus(runId, "failed", error.message)
        this.emitFinished(runId, "failed")
      } else {
        const existing = this.deps.runs.getById(runId)
        if (existing) {
          this.deps.runs.updateExecutionEvidence(runId, {
            results: existing.results,
            extractedVariables: sanitizeVariablesWithoutFragments(existing.variables),
            failedNodes: existing.failedNodes ?? [],
            failureMessage: "Workflow execution failed",
          })
        }
        this.deps.runs.updateStatus(runId, "failed", "Workflow execution failed")
        this.emitFinished(runId, "failed")
      }
    } finally {
      // The browser's shutdown is not part of the run. Closing a launched Chrome
      // waits for its temporary profile to be deleted, which can take tens of
      // seconds on a busy machine, and nothing the run promises is written then
      // (every screenshot and result is already stored). So the run's terminal
      // state above is never held open by it, and this run's slot is released
      // now rather than after Chrome's cleanup. Playwright's exit handler kills a
      // browser still shutting down when the process ends anyway.
      void ownedSession?.close()
      this.activeRuns.delete(runId)
      this.agentRuns.delete(runId)
      this.runData.delete(runId)
      this.runInspections.delete(runId)
      this.runReplays.delete(runId)
      void this.drain()
    }
  }

  /**
   * Persist an executor output as a run's terminal evidence + status. Shared by
   * top-level runs and Call Workflow sub-runs. `output` must already be masked.
   */
  private recordOutcome(runId: string, output: ExecutorOutput, signal: AbortSignal): RunTerminalStatus {
    const failureMessage = safeFailureMessage(output.failedNodes)
    this.deps.runs.updateExecutionEvidence(runId, {
      results: sanitizeRunResults(output.results),
      extractedVariables: sanitizeFinalVariables(output),
      failedNodes: output.failedNodes,
      failureMessage,
    })
    if (output.status !== "failed") {
      const status = output.status === "passed" ? "completed" : endingOf(signal)
      this.deps.runs.updateStatus(runId, status)
      return status
    }
    this.deps.runs.updateStatus(runId, "failed", failureMessage ?? "Workflow execution failed")
    return "failed"
  }

  private publishWaiting(runId: string): void {
    this.deps.emitProgress?.(runId, { kind: "run.waiting", runId, waitingFor: this.waitingFor(runId) ?? null })
  }

  /** Ask the host about files. The run waits from when the host says so until it has answered. */
  private async askAboutFiles(runId: string, question: RunFilesQuestion, signal: AbortSignal): Promise<boolean | string | undefined> {
    const asked = Symbol()
    let open = true
    try {
      return await this.deps.allowFiles?.(question, signal, (words) => {
        if (!open || signal.aborted) return
        const waits = this.waits.get(runId) ?? new Map<symbol, string>()
        // Put back at the end, so that the newest words are the ones shown.
        waits.delete(asked)
        this.waits.set(runId, waits.set(asked, waitingWords(words)))
        this.publishWaiting(runId)
      })
    } finally {
      open = false
      const waits = this.waits.get(runId)
      if (waits?.delete(asked)) {
        if (waits.size === 0) this.waits.delete(runId)
        this.publishWaiting(runId)
      }
    }
  }

  private emitFinished(runId: string, status: RunTerminalStatus): void {
    // A shutdown can end a run whose question is still open: it waits no more, and says so first.
    if (this.waits.delete(runId)) this.publishWaiting(runId)
    this.deps.emitProgress?.(runId, { kind: "run.finished", runId, status })
    const waiters = this.finishWaiters.get(runId)
    this.finishWaiters.delete(runId)
    for (const resolve of waiters ?? []) resolve(status)
  }

  /**
   * Check a rerun request against the stored source run and the current graph,
   * before any run row exists: where it starts, and the variables it reuses.
   * Refused when the source is not a finished run of this workflow, names no
   * step, or would need a variable its history only holds masked and the
   * caller did not pass.
   */
  private planResume(
    workflow: Workflow,
    request: RunResumeRequest,
    given: Readonly<Record<string, unknown>>,
  ): { readonly sourceRunId: string; readonly entries: string[]; readonly variables: Record<string, JsonValue> } {
    const source = request.fromRunId === undefined
      ? this.deps.runs.getLatestRun(workflow.workflowId, workflow.workspaceId)
      : this.deps.runs.getById(request.fromRunId)
    if (source === undefined || source.workflowId !== workflow.workflowId || source.workspaceId !== workflow.workspaceId) {
      throw request.fromRunId === undefined
        ? new ValidationError("This workflow has no run to rerun from yet; run it first")
        : new NotFoundError(`run ${request.fromRunId} not found`)
    }
    if (source.status === "pending" || source.status === "running") {
      throw new ValidationError(`Run ${source.runId} is still ${source.status}; rerun from it once it has finished`)
    }
    const nodes = withoutCanvasOnlyNodes(workflow.nodes) as unknown as WorkflowGraph["nodes"]
    const edges = workflow.edges as unknown as WorkflowGraph["edges"]
    let requested: string[]
    if (request.nodeId !== undefined) {
      const node = nodes.find((candidate) => candidate.nodeId === request.nodeId)
      if (node === undefined) throw new ValidationError(`node ${request.nodeId} is not a step of this workflow`)
      if (node.type === "start" || node.type === "end") {
        throw new ValidationError(`a rerun starts at a step, not at the ${node.type} node; run the whole workflow instead`)
      }
      requested = [node.nodeId]
    } else {
      requested = (source.failedNodes ?? []).filter((id) => nodes.some((node) => node.nodeId === id))
      if (requested.length === 0) throw new ValidationError(`Run ${source.runId} has no failed step to rerun`)
    }
    const entries = resumeEntries(
      edges,
      withBrowserChainStart(nodes, edges, requested, (node) => this.drivesBrowser(node, workflow.workspaceId)),
    )
    const scope = downstreamOf(edges, entries)
    const { variables, masked } = seedVariables(source.variables, workflow.variables, nodes, scope)
    const needed = maskedVariablesRead(nodes, scope, masked).filter((name) => !(name in given))
    if (needed.length > 0) {
      const names = needed.map((name) => `{{variables.${name}}}`).join(", ")
      throw new ValidationError(
        `Cannot rerun: ${names} ${needed.length === 1 ? "is" : "are"} stored masked in run ${source.runId} ` +
          "(run history never keeps a secret or credential-like value). Rerun from the node that sets " +
          `${needed.length === 1 ? "it" : "them"}, or run the whole workflow.`,
        { maskedVariables: needed },
      )
    }
    return { sourceRunId: source.runId, entries, variables }
  }

  /** Whether `node` acts on the run's page: a browser step, or a call into a workflow that has one. */
  private drivesBrowser(node: WorkflowGraph["nodes"][number], workspaceId: string): boolean {
    if (node.type === "browser") return true
    const targetId = node.type === "workflow" ? node.config?.["targetWorkflowId"] : undefined
    if (typeof targetId !== "string") return false
    return this.hasBrowserSteps(targetId, workspaceId)
  }

  /**
   * What a rerun's source run settled, read when the rerun starts: the source,
   * then the run it resumed, and so on, so a rerun of a rerun still has the
   * results its source only inherited.
   */
  private resumeSeed(
    run: Run,
    sourceRunId: string,
    entries: readonly string[],
    graph: WorkflowGraph,
    defined: Readonly<Record<string, unknown>>,
  ): ResumeSeed {
    const chain: Run[] = []
    const seen = new Set<string>()
    for (let id: string | null | undefined = sourceRunId; id && !seen.has(id); ) {
      seen.add(id)
      const source = this.deps.runs.getById(id)
      if (source === undefined || source.workflowId !== run.workflowId) break
      chain.push(source)
      id = source.resumeFromRunId
    }
    if (chain.length === 0) throw new Error(`source run ${sourceRunId} of run ${run.runId} not found`)
    const scope = downstreamOf(graph.edges, entries)
    return {
      scope,
      results: seedResults(chain, graph.edges, scope),
      maskedVariables: seedVariables(chain[0]!.variables, defined, graph.nodes, scope).masked,
    }
  }

  /**
   * The real path of each of the `named` files that is there, and the error that refuses files of this run.
   * Throws it for a file that is not there and may not be left to fail its step.
   */
  private async lookAtFiles(workspaceId: string, named: readonly string[]) {
    const real = new Map<string, string>()
    const untold = new Set<string>()
    for (const file of named) {
      const found = await realFile(file).catch(() => undefined)
      if (found !== undefined) real.set(file, found)
      if ((await this.deps.mayTellAbout?.(workspaceId, found ?? file)) === false) untold.add(file)
    }
    // One untold file, and the refusal is one sentence whatever is at any of them: another would tell that it is there.
    const refusal = (files: readonly string[], why?: string) =>
      new RunDenied(untold.size === 0 && files.some(isInGitFolder) ? GIT_FILES_ERROR : withReason(RUN_FILES_DENIED_ERROR, why))
    const refused = named.find((file) => this.deps.mayTellAbout !== undefined && !real.has(file) && (untold.has(file) || isInGitFolder(path.resolve(file))))
    if (refused !== undefined) throw refusal([path.resolve(refused)])
    return { real, refusal }
  }

  /**
   * How the run reads and sends the files its steps name, once they are
   * allowed. A file that is not there is not asked about: its step fails, as
   * any missing file's. A script, an extractor or a redirect can still change
   * where a file goes, so each sending is held to what was in the question.
   */
  private async authorizeFiles(
    run: Run,
    nodes: WorkflowGraph["nodes"],
    read: Pick<RunFilesQuestion, "nodes" | "edges" | "variables" | "environment" | "dataRow">,
    shown: Pick<RunFilesRequest, "workflowName" | "agent" | "destinations">,
    signal: AbortSignal,
  ): Promise<Required<Pick<ExecutorDeps, "readFile" | "beforeSendingFiles">>> {
    const { real, refusal } = await this.lookAtFiles(run.workspaceId, filesSentBy(nodes))
    const project = run.startedBy?.kind === "project" ? run.startedBy.projectRunId : undefined
    const startedTogether = project ?? run.iteration?.groupId ?? run.runId
    const allowed = new Set<string>()
    let denied = false
    /** What the host said with its no. */
    let why: string | undefined
    const question = { ...shown, ...read, startedTogether, workspaceId: run.workspaceId, workflowId: run.workflowId }
    /** Every file that a path which was not there at the question has led to when it was read. */
    const late = new Map<string, Set<string>>()
    /** `read` pairs each file with the path the workflow names it by: another path to it is asked about again. */
    const authorize = async (read: readonly (readonly [string, string])[], destinations: readonly string[], whileGoing?: true): Promise<boolean> => {
      const sendings = read.flatMap(([named, file]) => destinations.map((destination) => JSON.stringify([named, file, destination])))
      if (sendings.every((sending) => allowed.has(sending))) return true
      const files = [...new Set(read.map(([, file]) => file))]
      // One no is enough: a workflow that goes on after a failed step must not ask again and again.
      if (!denied) {
        const answer = !files.some(isInGitFolder) && (await this.askAboutFiles(run.runId, { ...question, files, destinations, ...(whileGoing ? { late: whileGoing } : {}) }, signal))
        denied = answer !== true
        if (typeof answer === "string") why = answer
      }
      if (signal.aborted) throw new Error("cancelled")
      if (!denied) for (const sending of sendings) allowed.add(sending)
      return !denied
    }
    const files = [...new Set(real.values())]
    if (!(await authorize(files.map((file) => [file, file]), shown.destinations))) throw refusal(files, why)
    return {
      // A path the question resolved must still lead to that very file, not to another the user also allowed.
      readFile: (file) =>
        readRunFile(file, (found) => {
          if (real.has(file)) return real.get(file) === found
          late.set(file, (late.get(file) ?? new Set()).add(found))
          return files.includes(found)
        }),
      beforeSendingFiles: async (named, destination) => {
        // One that was not there at the question has not been asked about, so it is now, as the file that was read.
        const read = named.flatMap((name) => {
          const known = real.get(name)
          return known === undefined ? [...(late.get(name) ?? [name])].map((file) => [name, file] as const) : [[known, known] as const]
        })
        const sent = read.map(([, file]) => file).join(", ")
        if (!(await authorize(read, [destination], true))) throw new Error(withReason(`Not sent: this run was not allowed to send ${sent} to ${destination}`, why))
      },
    }
  }

  /**
   * The approval gate. A remembered answer — this session's or a persisted
   * "Never ask again" — skips the dialog; otherwise the user is asked, and
   * "session"/"always" also remember what they allowed: the agent, the
   * workflow, and the fingerprint of the secrets, destinations and script
   * presence that run would have had. Edit any of those and the question
   * returns. A missing approver means no one can be asked, which is a no. A
   * throwing one is too.
   */
  private async authorizeAgentRun(attempt: AgentRunApprovalAttempt, signal: AbortSignal): Promise<boolean> {
    const fingerprint = agentRunApprovalFingerprint(attempt.secretNames, attempt.destinations, attempt.runsScripts)
    const key = JSON.stringify([attempt.workspaceId, attempt.agent, attempt.workflowId, fingerprint])
    if (this.sessionApprovals.has(key)) return true
    const store = this.deps.agentRunApprovals
    const remembered = store?.find({
      workspaceId: attempt.workspaceId,
      agent: attempt.agent,
      workflowId: attempt.workflowId,
      fingerprint,
    })
    if (remembered !== undefined) {
      this.sessionApprovals.add(key)
      return true
    }
    const decide = this.deps.approveAgentRun
    if (decide === undefined) return false
    const { runId, agent, workflowName, secretNames, destinations, runsScripts } = attempt
    let decision: AgentRunApprovalDecision
    try {
      decision = await decide({ runId, agent, workflowName, secretNames, destinations, runsScripts }, signal)
    } catch {
      return false
    }
    if (decision === "deny") return false
    if (decision !== "once") {
      this.sessionApprovals.add(key)
      if (decision === "always") {
        store?.save({
          workspaceId: attempt.workspaceId,
          agent: attempt.agent,
          workflowId: attempt.workflowId,
          workflowName: attempt.workflowName,
          fingerprint,
          secretNames: attempt.secretNames,
          destinations: attempt.destinations,
          runsScripts: attempt.runsScripts,
        })
      }
    }
    return true
  }

  /**
   * Resolve every `{{secrets.NAME}}` referenced by `nodes` down the env >
   * workspace chain, and return a name -> plaintext map for the executor plus
   * safe resolution metadata (name/scope/resolved) for masked-secret
   * debugging — never values. Returns nothing when no resolver is wired or no
   * references exist.
   */
  private async resolveRunSecrets(
    nodes: WorkflowGraph["nodes"],
    environmentId: string | null,
    workspaceId: string,
  ): Promise<{ secrets?: Record<string, string>; resolvedSecrets: ResolvedSecretInfo[] }> {
    const resolver = this.deps.resolveSecret
    if (!resolver) return { resolvedSecrets: [] }

    const names = new Set<string>()
    for (const node of nodes) {
      for (const value of collectStrings(node.config)) {
        for (const name of extractSecretRefsFromString(value)) names.add(name)
      }
    }
    if (names.size === 0) return { resolvedSecrets: [] }

    const chain = { ...(environmentId ? { environmentId } : {}), workspaceId }
    const secrets: Record<string, string> = {}
    const resolvedSecrets: ResolvedSecretInfo[] = []
    for (const name of names) {
      const { plaintext, scopeType } = await resolver(name, chain)
      resolvedSecrets.push({ name, scopeType, resolved: plaintext !== null })
      if (plaintext !== null) secrets[name] = plaintext
    }
    return { ...(Object.keys(secrets).length > 0 ? { secrets } : {}), resolvedSecrets }
  }

  /** `event` must already be masked: it goes straight to run history and to subscribers. */
  private handleProgress(runId: string, event: ExecutorProgressEvent): void {
    if (event.kind === "node.result") {
      this.handleNodeResult(runId, event)
      return
    }
    // The executor only ever hands us node events; started/terminal events are
    // emitted separately. Narrow so appendNodeStatus stays node-only.
    if (event.kind !== "node.status") return
    const sanitizedError = event.error ? safeErrorClass(event.error) : undefined
    const sanitizedEvent: RunEvent = {
      ...event,
      ...(sanitizedError ? { error: sanitizedError } : {}),
    }
    this.deps.emitProgress?.(runId, sanitizedEvent)
    this.deps.runs.appendNodeStatus(runId, event.nodeId, {
      status: event.status,
      ...(sanitizedError ? { error: sanitizedError } : {}),
      ...(event.message ? { message: event.message } : {}),
      ...(event.statusCode !== undefined ? { statusCode: event.statusCode } : {}),
    })
  }

  // Persist the completed node immediately so runs_getNodeResult is useful
  // while independent branches are still running. This event deliberately
  // never reaches the progress broker because it can carry request/response
  // bodies; MCP and renderer subscribers only receive the safe status event.
  private handleNodeResult(runId: string, event: NodeResultEvent): void {
    const result = sanitizeRunResults([event.result])[0]
    if (result !== undefined) this.deps.runs.upsertNodeResult(runId, result)
  }
}

const withReason = (message: string, why: string | undefined): string => (why === undefined ? message : `${message}. ${why}`)

/** A run the user did not allow. The message is the run's error. */
class RunDenied extends Error {}

/**
 * Where a run's requests go, for the approval prompt and the hosts the
 * approved run is then held to: every node's `url`,
 * with `{{env.*}}`, `{{variables.*}}` and `{{data.*}}` filled in where they are known before
 * the run, reduced to its scheme and host when it then parses: an answer for
 * https is not one for http. A URL built from values
 * the run itself produces stays as written — the user sees that it is not
 * fixed rather than a guess.
 */
export function requestDestinations(
  nodes: WorkflowGraph["nodes"],
  environmentVariables: Readonly<Record<string, unknown>>,
  variables: Readonly<Record<string, unknown>>,
  data: Readonly<Record<string, unknown>> = {},
): string[] {
  const scopes: Record<string, Readonly<Record<string, unknown>>> = { env: environmentVariables, variables, data }
  const destinations = new Set<string>()
  const urls = nodes.flatMap((node) => {
    // An OAuth 2.0 node also sends its client secret or token to the token endpoint.
    const oauth2 = (node.config?.["auth"] as { oauth2?: { tokenUrl?: unknown } } | undefined)?.oauth2
    // A gRPC node's `target` is a bare host:port: its TLS setting is its scheme.
    const target = node.config?.["target"]
    const scheme = node.config?.["tls"] ? "grpcs" : "grpc"
    return [node.config?.["url"], node.type === "grpc" && target ? `${scheme}://${String(target)}` : target, oauth2?.tokenUrl]
  })
  for (const url of urls) {
    if (typeof url !== "string" || url.length === 0) continue
    const filled = url.replace(PLACEHOLDER_REFERENCE_RE, (match, scope: string, name: string, path: string) => {
      const value = scope === "secrets" ? undefined : readDotPath(scopes[scope], `${name}${path}`)
      return typeof value === "string" || typeof value === "number" ? String(value) : match
    })
    try {
      const parsed = new URL(filled)
      // A gRPC target stands whole, as it is sent.
      destinations.add(parsed.host && !parsed.protocol.startsWith("grpc") ? `${parsed.protocol}//${parsed.host}` : filled)
    } catch {
      destinations.add(filled)
    }
  }
  return [...destinations]
}

/** The node an inspection or a replay stops at, before or after it. */
function stopNodeId(request: EnqueueRequest): string | undefined {
  const stop = request.replay?.stop
  if (stop !== undefined) return "afterNodeId" in stop ? stop.afterNodeId : stop.beforeNodeId
  return request.inspect?.beforeNodeId
}

/** An inspection or a replay stops at a node: it must be in the workflow, and a run does one or the other. */
function checkStopAt(request: EnqueueRequest, nodes: readonly { readonly nodeId: string }[]): void {
  if (request.inspect !== undefined && request.replay !== undefined) {
    throw new ValidationError("A run cannot both inspect its page and hand it over")
  }
  const stopAt = stopNodeId(request)
  if (stopAt !== undefined && !nodes.some((node) => node.nodeId === stopAt)) {
    throw new ValidationError(`node ${stopAt} is not in the workflow`)
  }
}

/** A node with a non-empty pre-request or post-response script. */
function hasScript(node: WorkflowGraph["nodes"][number]): boolean {
  const scripts = node.config?.["scripts"] as { readonly preRequest?: unknown; readonly postResponse?: unknown } | undefined
  return [scripts?.preRequest, scripts?.postResponse].some((source) => typeof source === "string" && source.trim() !== "")
}

/**
 * What an approval stands for, reduced to one stable string: the secrets that
 * would be sent, the hosts they would reach, and whether scripts that can
 * read them run. Sorted, so mere reordering does not invalidate an answer;
 * any real change to that shape asks again.
 */
function agentRunApprovalFingerprint(
  secretNames: readonly string[],
  destinations: readonly string[],
  runsScripts: boolean,
): string {
  return JSON.stringify([[...secretNames].sort(), [...destinations].sort(), runsScripts])
}

function sanitizeFinalVariables(output: Awaited<ReturnType<WorkflowExecutor["executeWorkflow"]>>): Record<string, JsonValue> {
  // The key-based redaction every stored copy gets, layered on the secret-value
  // mask `recordOutcome` has already applied to this output: a value the run
  // resolved from `{{secrets.X}}` — copied into a variable by a script, an
  // extractor or a mapping — is `<SECRET>` in nested strings before it gets
  // here, and a secret-named key (`token`) keeps no value either way. Ordinary
  // values stay: run history keeps what a run produced, and the MCP `runs_get`
  // opt-in reads back exactly this stored set, masked the same way. The failure
  // path below cannot reach this with a resolved secret — it re-stores the
  // caller-supplied starting variables (nothing mid-run writes that column).
  return sanitizeVariablesWithoutFragments(output.extractedVariables as Record<string, JsonValue>)
}

function safeFailureMessage(failedNodes: readonly string[]): string | null {
  if (failedNodes.length === 0) return null
  return failedNodes.length === 1
    ? "Workflow execution failed in 1 node"
    : `Workflow execution failed in ${failedNodes.length} nodes`
}

function sanitizeRunResults(results: readonly RunResult[]): RunResult[] {
  return results.map((result) => ({
    ...result,
    request: sanitizeRequestMetadata(result.request),
    ...(typeof result.error === "string" ? { error: safeErrorClass(result.error) } : {}),
    ...(result.attempts
      ? { attempts: result.attempts.map((attempt) => (attempt.error === undefined ? attempt : { ...attempt, error: safeErrorClass(attempt.error) })) }
      : {}),
  }))
}

function sanitizeRequestMetadata(request: JsonValue | undefined): JsonValue {
  if (request === null || typeof request !== "object" || Array.isArray(request)) return request ?? null
  const url = request["url"]
  if (typeof url !== "string") return request
  // On top of the masker that already ran, only embedded userinfo is dropped:
  // run history keeps the address as sent, so the evidence still says which
  // page it was and which filters applied.
  return { ...request, url: redactUrlForRunHistory(url) }
}

/** Recursively collect every string value within a node config. */
function collectStrings(obj: unknown): string[] {
  if (typeof obj === "string") return [obj]
  if (Array.isArray(obj)) return obj.flatMap(collectStrings)
  if (obj !== null && typeof obj === "object") {
    return Object.values(obj).flatMap(collectStrings)
  }
  return []
}
