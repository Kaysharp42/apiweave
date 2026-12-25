import type { Page } from "playwright-core"
import { canRepickNeedsReviewReason } from "@shared/browser/needs_review_repick"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { BrowserRecordingDiscard } from "@shared/types/BrowserRecordingDiscard"
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent"
import type { BrowserRecordingRequest } from "@shared/types/BrowserRecordingRequest"
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume"
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus"
import type { BrowserReplayRequest } from "@shared/types/BrowserReplayRequest"
import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { resolveWorkflowBrowser } from "@shared/browser/resolve_workflow_browser"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { BrowserRecordingAckSchema } from "@shared/zod-schemas/BrowserRecordingAckSchema"
import { BrowserRecordingDiscardSchema } from "@shared/zod-schemas/BrowserRecordingDiscardSchema"
import { BrowserRecordingRequestSchema } from "@shared/zod-schemas/BrowserRecordingRequestSchema"
import { BrowserReplayRequestSchema } from "@shared/zod-schemas/BrowserReplayRequestSchema"
import { ConflictError, NotFoundError, ValidationError } from "../ipc/errors"
import { getLogger } from "../logging/logger"
import type { RecordingOutboxRepository } from "../repositories"
import { pickElement, type PickOutcome } from "../runner/browser/pick"
import { readDotPath } from "@shared/extractors/extractorPath"
import { calledBrowserSources } from "@shared/browser/workflow_browser_sources"
import { reachableWorkflows, type ReachableWorkflow, type WorkflowReader } from "../runner/reachable_workflows"
import { BrowserRecording, type NewRecordingOptions, type RecordingListener, type RecordingOptions } from "../runner/browser/recording"
import type { RecordingValues } from "../runner/browser/recording_values"
import { BROWSER_STEP_PREFIX, BrowserLocaleUnsupportedError, BrowserSession, type BrowserLaunchSettings } from "../runner/browser/session"
import type { ReplayOutcome, ReplayRequest } from "./browser_replay"
import { RecordingOutbox } from "./recording_outbox"
import { extractSecretRefsFromString } from "./secret_utils"

/** The secret store, as far as a recording needs it: names per scope, and the plaintext a run would use. */
export interface RecordingSecrets {
  list(workspaceId: string, scopeType: "workspace" | "environment", scopeId: string): Promise<readonly { readonly name: string }[]>
  resolvePlaintext(name: string, chain: { environmentId?: string; workspaceId?: string }): Promise<{ plaintext: string | null }>
}

/** A recording, as far as the service drives it. */
interface RunningRecording {
  stop(): Promise<void>
}

export interface BrowserRecordingDeps {
  /** Where an unsettled outbox is kept for the next launch when the app quits. */
  readonly outbox?: RecordingOutboxRepository
  readonly workflows: WorkflowReader
  readonly environments: {
    getById(environmentId: string): { readonly workspaceId: string } | undefined
    resolveEffectiveVariables(environmentId: string): Record<string, unknown>
  }
  readonly secrets: RecordingSecrets
  /** Settings > Browser's channel. A recording is always headed: the user is the one clicking. */
  readonly launch: () => Omit<BrowserLaunchSettings, "headless">
  /** The desktop's own language and time zone, the defaults a first recording adopts. */
  readonly machine: () => WorkflowBrowserSettings
  readonly publish: (event: BrowserRecordingEvent) => void
  /** Milliseconds since the epoch, for ids in the canvas's own `<type>-<stamp>` form. */
  readonly now: () => number
  /** Run the workflow up to a node in a headed browser that stays open (`replayToNode`). */
  readonly replay: (request: ReplayRequest, signal: AbortSignal) => Promise<ReplayOutcome>
  /** Starts the browser; tests replace it. */
  readonly record?: (options: NewRecordingOptions) => Promise<RunningRecording>
  /** Records on a replayed page; tests replace it. */
  readonly attach?: (page: Page, options: RecordingOptions) => Promise<RunningRecording>
  /** Lets the user pick an element of a replayed page; tests replace it. */
  readonly pick?: (page: Page, values: RecordingValues) => Promise<PickOutcome>
}

/** How long quitting waits for the renderer to save and acknowledge the last recording. */
export const QUIT_ACK_BUDGET_MS = 3_000

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g
const log = getLogger("browser-recording")
const START_CANCELLED_MESSAGE = "The recording could not start: the recording was cancelled"
const OUTBOX_SAVE_FAILED_MESSAGE = "could not persist the recording outbox during shutdown"

/** Nodes a run never stops after: Start and End run nothing, a frame and a note never run. */
const NOT_A_STEP: ReadonlySet<unknown> = new Set(["start", "end", "group", "note"])

/** What a recorder reported, before the outbox assigns its step a sequence number. */
type PendingRecordingEvent =
  | { readonly kind: "step"; readonly step: RecordedBrowserStep }
  | { readonly kind: "warning"; readonly message: string }
  | { readonly kind: "ended" }

/** How far an operation has progressed, and which stop cancellation applies to its current resource. */
type RunPhase = "preparing" | "replaying" | "picking" | "acquiring" | "recording" | "done"

/** The one operation in progress, and how to end it at whatever stage it has reached. */
interface Active {
  status: BrowserRecordingStatus
  discarded: boolean
  cancelled: boolean
  stopRequested: boolean
  phase: RunPhase
  publisher: Publisher | null
  replayAbort: AbortController | null
  acquisitionAbort: AbortController | null
  replayClose: (() => Promise<void>) | null
  recording: RunningRecording | null
  closedReplay: boolean
  stoppedRecording: boolean
  failed: boolean
  /** The desktop's language when the workflow stores none; the only language a browser refusal may fall back from. */
  desktopLocale: string | null
  /** A warning to publish once the recording has started (for a desktop-language fallback). */
  pendingWarning: string | null
  stop: () => Promise<void>
}

/**
 * Holds one recorder's output until its start or attach succeeds, delivers it
 * in order, or drops it silently. Also keeps the converter's template steps
 * private so a quit that cannot prove delivery can salvage them.
 */
interface Publisher {
  readonly listener: RecordingListener
  release(): void
  suppress(): void
  salvage(box: RecordingOutbox): void
  endedReceived(): boolean
  terminalDelivered(): boolean
}

/** The recording steps waiting for a save, and the recorder still feeding them when it is attached. */
interface OpenOutbox {
  readonly status: BrowserRecordingStatus
  readonly box: RecordingOutbox
  readonly recording?: Active
}

/**
 * Records a page into browser steps, re-picks a step's element, re-records
 * from a step and records after one, for one workflow at a time.
 *
 * Privileged, and off the router: it opens a window on the user's screen and
 * sees everything typed into it, so no MCP client may reach it. It holds the
 * plaintext of every secret in the workflow's scope for the length of one
 * operation, to recognise one when the user types it; only templates leave.
 * Steps and locators go to the canvas, which edits the workflow — this never
 * writes one.
 */
export class BrowserRecordingService {
  private active: Active | null = null
  private opening: Active | null = null
  private starting = false
  private outbox: OpenOutbox | null = null
  private readonly quitWaiters = new Set<() => void>()
  private readonly stepNumbers = new Map<string, number>()
  private readonly lastSteps = new Map<string, RecordedBrowserStep>()
  /** True from the moment quitting starts: no new operation may be claimed. */
  private quitting = false
  /** True once quitting has captured its final state: no continuation or read may touch the store. */
  private sealed = false
  private shutdownPromise: Promise<void> | null = null
  private shutdownTimer: ReturnType<typeof setTimeout> | undefined

  public constructor(private readonly deps: BrowserRecordingDeps) {
    const saved = deps.outbox?.load()
    if (saved !== undefined) {
      this.outbox = { status: saved.status, box: RecordingOutbox.restore(saved) }
    }
  }

  /**
   * The active recording, else the last recording's steps that are still
   * waiting for a save acknowledgement, else null.
   */
  public status(): BrowserRecordingResume | null {
    if (this.sealed) {
      const open = this.outbox
      return open === null || open.box.settled() ? null : open.box.resume(open.status, false)
    }
    if (this.active !== null) {
      const open = this.outbox !== null && this.outbox.status.recordingId === this.active.status.recordingId ? this.outbox : null
      return open !== null
        ? open.box.resume(this.active.status, true)
        : { status: this.active.status, active: true, steps: [], lastSeq: 0, acknowledgedStepIds: [] }
    }
    const open = this.pendingOutbox()
    if (open === null) return null
    return open.box.resume(open.status, false)
  }

  /** The renderer confirms that every step up to `seq` is in the workflow's saved copy. */
  public ack(input: unknown): void {
    const parsed = BrowserRecordingAckSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError("This recorder acknowledgement is not valid", parsed.error.issues)
    if (this.sealed) return
    const open = this.outbox
    if (open === null || open.status.recordingId !== parsed.data.recordingId) {
      throw new ValidationError("This acknowledgement is not for the recording whose steps are waiting.")
    }
    open.box.ack(parsed.data.seq)
    if (open.box.settled()) this.dropOutbox()
  }

  /**
   * The user discarded the recording into a workflow. End any matching active
   * recording, publish its single `ended` with no steps, drop its outbox and
   * persisted copy, and request its browser stop without waiting on it. Any
   * other workspace or workflow is a no-op.
   */
  public discard(input: unknown): void {
    const target = this.discardTarget(input)
    if (target === null) return
    const active = matchActive(this.active, target)
    const opening = matchActive(this.opening, target)
    const open = matchOutbox(this.outbox, target)
    if (active === null && opening === null && open === null) return
    this.clearDiscarded(active, opening, open)
    if (active !== null) void this.requestOperationStop(active, "discard").catch(() => undefined)
    if (opening !== null && opening !== active) void this.requestOperationStop(opening, "discard").catch(() => undefined)
    const ended = discardEndedStatus(active, opening)
    if (ended !== undefined) {
      this.safePublish({
        kind: "ended",
        recordingId: ended.recordingId,
        workflowId: ended.workflowId,
        lastSeq: 0,
      })
    }
  }

  private discardTarget(input: unknown): BrowserRecordingDiscard | null {
    const parsed = BrowserRecordingDiscardSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError("This discard request is not valid", parsed.error.issues)
    return this.sealed ? null : parsed.data
  }

  /** Clear the matching recording state before its stop can emit another event. */
  private clearDiscarded(active: Active | null, opening: Active | null, open: OpenOutbox | null): void {
    if (active !== null) {
      active.discarded = true
      active.publisher?.suppress()
      if (this.active === active) this.active = null
    }
    if (opening !== null) {
      opening.discarded = true
      opening.publisher?.suppress()
      if (this.opening === opening) this.opening = null
    }
    if (open !== null) {
      if (open.recording !== undefined) {
        open.recording.discarded = true
        open.recording.publisher?.suppress()
      }
      this.dropOutbox()
    }
    this.notifyQuitWaiters()
  }

  /** Open a browser on the start address and record what the user does into steps. */
  public async start(input: unknown): Promise<BrowserRecordingStatus> {
    const parsed = BrowserRecordingRequestSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError("This recording request is not valid", parsed.error.issues)
    return this.exclusively(() => this.begin(parsed.data))
  }

  /**
   * Replay the workflow up to a browser step, then let the user pick the
   * element that step should act on. The locator goes to the canvas as a
   * `picked` event just before `ended`, not as this answer, so a canvas that
   * was closed or reloaded while the user picked still gets it.
   */
  public async repick(input: unknown): Promise<void> {
    const request = this.replayRequest(input)
    await this.exclusively(async () => {
      this.assertNoRerecordScope(request)
      const config = this.browserStep(request)
      assertRepickable(config)
      if (config.action === "click" && config.position !== undefined) {
        throw new ValidationError("This click is positioned, so its target cannot be re-picked. Use Re-record from here to record a new target.")
      }
      await this.afterReplay(request, "repick", async ({ page, active, values }) => {
        const { recordingId, workflowId } = active.status
        try {
          if (!this.isStopped(active)) this.safePublish({ kind: "replayed", recordingId, workflowId })
          active.phase = "picking"
          const pick = this.deps.pick !== undefined ? await this.deps.pick(page, values) : await pickElement(page, values)
          const locator = pickedLocator(pick)
          if (locator !== null && !this.isStopped(active)) {
            this.safePublish({ kind: "picked", recordingId, workflowId, nodeId: request.nodeId, locator })
          }
        } finally {
          try {
            await this.closeReplayPage(active)
          } finally {
            this.end(active)
          }
        }
        return null
      })
    })
  }

  /**
   * Replay the workflow up to a browser step, then record from the page it
   * left. The canvas replaces that step and the browser steps after it with
   * what is recorded, once the first step arrives. Any browser step can be
   * re-recorded from, however incomplete: recording replaces its config anyway.
   */
  public async rerecord(input: unknown): Promise<BrowserRecordingStatus | null> {
    const request = this.replayRequest(input)
    return this.exclusively(async () => {
      this.requireRerecordScope(request)
      if (this.browserNode(request).type !== "browser") throw new ValidationError("Only a browser step can be re-recorded from.")
      return this.recordOnReplayedPage(request, "rerecord")
    })
  }

  /**
   * Replay the workflow through a step — it runs, nothing after it does — then
   * record from the page it left. The canvas puts what is recorded after that
   * step, before whatever followed it. Any node a run can stop after will do,
   * as long as a browser step up to it opens a page.
   */
  public async recordAfter(input: unknown): Promise<BrowserRecordingStatus | null> {
    const request = this.replayRequest(input)
    return this.exclusively(async () => {
      this.assertNoRerecordScope(request)
      if (NOT_A_STEP.has(this.browserNode(request).type)) throw new ValidationError("Steps can only be recorded after a step that runs.")
      return this.recordOnReplayedPage(request, "record-after")
    })
  }

  /** Stop whatever is in progress: cancel the replay, close the picking browser, or end the recording. */
  public async stop(): Promise<void> {
    if (this.active !== null) {
      await this.active.stop()
      return
    }
    if (this.opening !== null) await this.opening.stop()
  }

  /**
   * Quit-time shutdown: cancel whatever is opening, stop the recording, and
   * wait until the 3000 ms budget ends for the renderer to acknowledge its last
   * steps. At the deadline it seals, salvages any held converter steps for an
   * unresolved acquisition or terminal, and persists the unsettled templates
   * for the next launch. Concurrent calls share the one bounded promise.
   */
  public shutdown(): Promise<void> {
    if (this.shutdownPromise === null) {
      this.quitting = true
      this.shutdownPromise = this.runShutdown()
    }
    return this.shutdownPromise
  }

  private async runShutdown(): Promise<void> {
    this.beginQuitCancellation()
    if (this.shutdownSettled()) {
      this.seal(false)
      return
    }
    const deadline = new Promise<"deadline">((resolve) => {
      this.shutdownTimer = setTimeout(() => resolve("deadline"), QUIT_ACK_BUDGET_MS)
    })
    const finished = this.waitForShutdownFinish().then(() => "finished" as const)
    const outcome = await Promise.race([finished, deadline])
    if (this.shutdownTimer !== undefined) {
      clearTimeout(this.shutdownTimer)
      this.shutdownTimer = undefined
    }
    this.seal(outcome === "deadline")
  }

  /** Cancel pre-recorder stages at once; request stop on acquired or acquiring recorders. */
  private beginQuitCancellation(): void {
    for (const active of this.liveOperations()) this.cancelForQuit(active)
    this.notifyQuitWaiters()
  }

  private cancelForQuit(active: Active): void {
    const recorderPending = active.publisher !== null && (active.phase === "acquiring" || active.phase === "recording")
    if (recorderPending) {
      void this.requestOperationStop(active, "shutdown").catch(() => undefined)
      return
    }
    active.cancelled = true
    void this.requestOperationStop(active, "shutdown").catch(() => undefined)
    if (active.phase === "picking") void this.closeReplayPage(active).catch(() => undefined)
    if (this.active === active) this.active = null
    if (this.opening === active) this.opening = null
  }

  private shutdownSettled(): boolean {
    const open = this.outbox
    if (open !== null && !open.box.settled()) return false
    for (const active of [this.active, this.opening]) {
      if (active !== null && this.unresolvedRecorder(active)) return false
    }
    return true
  }

  private unresolvedRecorder(active: Active): boolean {
    return (
      active.publisher !== null &&
      !active.failed &&
      !active.discarded &&
      !active.publisher.terminalDelivered()
    )
  }

  private waitForShutdownFinish(): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        if (!this.shutdownSettled()) return
        this.quitWaiters.delete(wake)
        resolve()
      }
      this.quitWaiters.add(wake)
      wake()
    })
  }

  /**
   * Seal the quitting state once: capture unresolved recorder output or the
   * missing acknowledgement, end the outbox, persist synchronously, then drop
   * every live slot and cancel unresolved acquisitions without touching the DB.
   */
  private seal(deadline: boolean): void {
    if (this.sealed) return
    this.sealed = true
    this.clearShutdownTimer()
    const live = this.liveOperations()
    if (deadline) this.salvageLive(live)
    this.finishSealedOutbox()
    this.active = null
    this.opening = null
    for (const active of live) this.releaseSealedOperation(active)
    this.notifyQuitWaiters()
  }

  private liveOperations(): Active[] {
    const live = new Set<Active>()
    if (this.active !== null) live.add(this.active)
    if (this.opening !== null) live.add(this.opening)
    return [...live]
  }

  private clearShutdownTimer(): void {
    if (this.shutdownTimer === undefined) return
    clearTimeout(this.shutdownTimer)
    this.shutdownTimer = undefined
  }

  private salvageLive(live: readonly Active[]): void {
    for (const active of live) {
      if (this.unresolvedRecorder(active)) this.salvageOperation(active)
    }
  }

  private finishSealedOutbox(): void {
    const open = this.outbox
    if (open === null) return
    open.box.end()
    if (open.box.settled()) this.dropOutbox()
    else this.persistOutbox(open)
  }

  private releaseSealedOperation(active: Active): void {
    const pendingAcquisition = active.phase === "acquiring" && active.publisher !== null
    active.publisher?.suppress()
    active.cancelled = true
    active.phase = "done"
    this.abortAcquisition(active)
    if (!pendingAcquisition && active.recording === null) void this.closeReplayPage(active).catch(() => undefined)
  }

  /** Save one unresolved operation's held converter steps plus one final delivery-unproven gap. */
  private salvageOperation(active: Active): void {
    const { status } = active
    let open = this.outbox !== null && this.outbox.status.recordingId === status.recordingId ? this.outbox : null
    let box: RecordingOutbox
    if (open === null) {
      box = new RecordingOutbox()
      open = { status, box, recording: active }
      this.outbox = open
    } else {
      box = open.box
    }
    active.publisher?.salvage(box)
    this.appendDeliveryGap(box, status)
    box.end()
  }

  /** One locator-free delivery-unproven gap, unless the recording already ends with one. */
  private appendDeliveryGap(box: RecordingOutbox, status: BrowserRecordingStatus): void {
    const last = this.lastSteps.get(status.recordingId)
    if (last?.config.action === "needs-review" && last.config.reason === "delivery-unproven") return
    const gap: RecordedBrowserStep = {
      stepId: this.mintStepId(status.recordingId),
      config: { action: "needs-review", reason: "delivery-unproven" },
    }
    this.lastSteps.set(status.recordingId, gap)
    box.append(gap)
  }

  /** Persist only the outbox's unsettled templates and the IDs already acknowledged. */
  private persistOutbox(open: OpenOutbox): void {
    const pending = open.box.resume(open.status, false)
    try {
      this.deps.outbox?.save({
        status: pending.status,
        steps: pending.steps,
        lastSeq: pending.lastSeq,
        acknowledgedStepIds: pending.acknowledgedStepIds,
      })
    } catch {
      log.error(OUTBOX_SAVE_FAILED_MESSAGE)
    }
  }

  private createOperation(status: BrowserRecordingStatus): Active {
    const active: Active = {
      status,
      discarded: false,
      cancelled: false,
      stopRequested: false,
      phase: "preparing",
      publisher: null,
      replayAbort: null,
      acquisitionAbort: null,
      replayClose: null,
      recording: null,
      closedReplay: false,
      stoppedRecording: false,
      failed: false,
      desktopLocale: null,
      pendingWarning: null,
      stop: () => Promise.resolve(),
    }
    active.stop = () => this.requestOperationStop(active, "stop")
    return active
  }

  private requestOperationStop(active: Active, mode: "shutdown" | "stop" | "discard"): Promise<void> {
    active.stopRequested = true
    if (isPreRecordingPhase(active.phase)) active.cancelled = true
    abortController(active.replayAbort)
    if (active.phase === "recording") return this.stopRecordingOnce(active) ?? Promise.resolve()
    if (active.phase === "picking") return this.closeReplayPage(active)
    if (active.phase !== "acquiring" || mode === "shutdown") return Promise.resolve()
    this.abortAcquisition(active)
    return this.closeReplayPage(active)
  }

  private abortAcquisition(active: Active): void {
    const controller = active.acquisitionAbort
    if (controller !== null && !controller.signal.aborted) controller.abort()
  }

  private stopRecordingOnce(active: Active): Promise<void> | null {
    if (active.stoppedRecording || active.recording === null) return null
    active.stoppedRecording = true
    const recording = active.recording
    try {
      return Promise.resolve(recording.stop())
    } catch (error) {
      return Promise.reject(error)
    }
  }

  private closeReplayPage(active: Active): Promise<void> {
    if (active.closedReplay || active.replayClose === null) return Promise.resolve()
    active.closedReplay = true
    const close = active.replayClose
    try {
      return Promise.resolve(close()).catch(() => undefined)
    } catch {
      return Promise.resolve()
    }
  }

  /** Claim the acquisition slot, signal and recording options shared by start and attach. */
  private beginAcquisition(
    active: Active,
    values: RecordingValues,
  ): { readonly publisher: Publisher; readonly options: RecordingOptions & { readonly signal: AbortSignal } } {
    const publisher = this.createPublisher(active)
    active.publisher = publisher
    active.phase = "acquiring"
    const acquisitionAbort = new AbortController()
    active.acquisitionAbort = acquisitionAbort
    return {
      publisher,
      options: { ...this.recordingOptions(active.status, values, publisher.listener), signal: acquisitionAbort.signal },
    }
  }

  /** Replay to the request's step, then record on the page it left. Null when the user stopped the replay. */
  private recordOnReplayedPage(request: BrowserReplayRequest, operation: "rerecord" | "record-after"): Promise<BrowserRecordingStatus | null> {
    return this.afterReplay(request, operation, async ({ page, active, values }) => {
      if (this.isStopped(active)) {
        await this.closeReplayPage(active)
        this.end(active)
        return null
      }
      const { publisher, options } = this.beginAcquisition(active, values)
      let recording: RunningRecording
      try {
        recording =
          this.deps.attach !== undefined
            ? await this.deps.attach(page, options)
            : await BrowserRecording.attach(page, options)
      } catch (error) {
        publisher.suppress()
        active.failed = true
        active.phase = "done"
        if (active.discarded || this.sealed) {
          await this.closeReplayPage(active)
          this.notifyQuitWaiters()
          return null
        }
        try {
          await this.closeReplayPage(active)
        } finally {
          this.end(active)
        }
        throw new ValidationError(`The recording could not start: ${messageOf(error)}`)
      }
      if (active.discarded || this.sealed) {
        publisher.suppress()
        this.requestStop(recording)
        this.notifyQuitWaiters()
        return null
      }
      this.activateRecording(active, recording, false)
      return publisher.endedReceived() ? null : active.status
    })
  }

  /**
   * As the only operation: replay up to the request's step, then hand the page
   * it left to `then`. Null, without calling `then`, when the user stopped it.
   *
   * The slot is taken before the secrets are read, because reading them can
   * take as long as the secret store likes and Stop must work from the first
   * moment the operation exists — a Stop in that window cancels it instead of
   * being ignored and then watching the replay and the picker start anyway.
   */
  private async afterReplay<T>(
    request: BrowserReplayRequest,
    operation: "repick" | "rerecord" | "record-after",
    then: (replayed: { page: Page; close: () => Promise<void>; active: Active; values: RecordingValues }) => Promise<T | null>,
  ): Promise<T | null> {
    const active = this.createOperation(this.newStatus(request, operation))
    this.active = active
    const values = await this.readReplayValues(active, request)
    if (values === null || this.isStopped(active)) {
      this.end(active)
      return null
    }
    const replayed = await this.replayToStep(active, request)
    if (replayed === null) return null
    if (this.isStopped(active)) return this.cancelReplayedPage(active)
    return then({ ...replayed, values })
  }

  private async readReplayValues(active: Active, request: BrowserReplayRequest): Promise<RecordingValues | null> {
    try {
      return await this.values(request, () => this.recordingCancelled(active))
    } catch (error) {
      this.end(active)
      if (this.recordingCancelled(active)) return null
      throw error
    }
  }

  private cancelReplayedPage(active: Active): null {
    void this.closeReplayPage(active).catch(() => undefined)
    this.end(active)
    return null
  }

  /** Run `work` as the only operation, refusing one while another is starting, running, or not yet saved. */
  private async exclusively<T>(work: () => Promise<T>): Promise<T> {
    this.assertAcceptingOperations()
    if (this.active !== null || this.starting) throw new ConflictError("A recording is already running. Stop it before starting another.")
    if (this.pendingOutbox() !== null) {
      throw new ConflictError("The steps of the last recording are not saved yet. Open its workflow and let it save, then try again.")
    }
    this.starting = true
    try {
      return await work()
    } finally {
      this.starting = false
      this.notifyQuitWaiters()
    }
  }

  private assertAcceptingOperations(): void {
    if (this.quitting || this.sealed) {
      throw new ConflictError("The app is shutting down, so no recording operation can start.")
    }
  }

  /**
   * The unsettled outbox whose workflow still exists, else null after dropping
   * one that is settled or whose workflow was deleted. A failed workflow
   * lookup keeps it: an error is not proof that the workflow is gone.
   */
  private pendingOutbox(): OpenOutbox | null {
    const open = this.outbox
    if (open === null) return null
    if (this.sealed || this.quitting) return open.box.settled() ? null : open
    if (open.box.settled()) {
      this.dropOutbox()
      return null
    }
    let workflow: { readonly nodes: unknown } | undefined
    try {
      workflow = this.deps.workflows.getByIdInWorkspace(open.status.workflowId, open.status.workspaceId)
    } catch {
      return open
    }
    if (workflow === undefined) {
      this.dropOutbox()
      return null
    }
    return open
  }

  private async begin(request: BrowserRecordingRequest): Promise<BrowserRecordingStatus> {
    const workflow = this.deps.workflows.getByIdInWorkspace(request.workflowId, request.workspaceId)
    if (workflow === undefined) throw new NotFoundError("workflow not found")
    this.checkEnvironment(request)
    const browser = this.recordPageSettings(request.workflowId, workflow, request.workspaceId)
    const active = this.createOperation(withBrowser(this.newStatus(request, "record"), browser.page))
    active.desktopLocale = browser.desktopLocale ?? null
    this.opening = active
    const prepared = await this.prepareStart(active, request, workflow.variables)
    if (prepared === null) {
      if (this.userStoppedStart(active)) throw new ValidationError(START_CANCELLED_MESSAGE)
      return active.status
    }
    return this.acquireStart(active, prepared)
  }

  /** A user's Stop, not Discard or shutdown, cancelled the start before acquisition began. */
  private userStoppedStart(active: Active): boolean {
    return active.stopRequested && !active.discarded && !this.quitting && !this.sealed
  }

  /** The desktop's values with the workflow's stored ones laid over them; refuses an unusable stored setting. */
  private recordPageSettings(
    workflowId: string,
    workflow: ReachableWorkflow,
    workspaceId: string,
  ): { readonly page: WorkflowBrowserSettings; readonly desktopLocale: string | undefined } {
    const reachable = reachableWorkflows(this.deps.workflows, workflowId, workflow, workspaceId)
    const resolution = resolveWorkflowBrowser(
      { name: workflow.name, ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}) },
      calledBrowserSources(reachable.workflows, workflowId),
    )
    if (resolution.kind === "refused") throw new ValidationError(resolution.message)
    const machine = this.deps.machine()
    const desktopLocale = resolution.settings.locale === undefined ? machine.locale : undefined
    return { page: { ...machine, ...resolution.settings }, desktopLocale }
  }

  /** The desktop language for a replay when no workflow sets one. */
  private desktopLocaleFor(request: { readonly workflowId: string; readonly workspaceId: string }): string | undefined {
    const workflow = this.deps.workflows.getByIdInWorkspace(request.workflowId, request.workspaceId)
    if (workflow === undefined) return undefined
    return this.recordPageSettings(request.workflowId, workflow, request.workspaceId).desktopLocale
  }

  /** Read the start's values and URL while its opening discard stays matchable; null when cancelled. */
  private async prepareStart(
    active: Active,
    request: BrowserRecordingRequest,
    variables: ReachableWorkflow["variables"],
  ): Promise<{ values: RecordingValues; startUrl: string } | null> {
    try {
      const values = await this.values(request, () => this.recordingCancelled(active))
      if (values === null || this.recordingCancelled(active)) {
        this.clearOpening(active)
        return null
      }
      const { url, addressVariables } = fillStartUrl(request.startUrl, values.env, variables)
      return { values: { ...values, addressVariables }, startUrl: url }
    } catch (error) {
      this.clearOpening(active)
      if (this.recordingCancelled(active)) return null
      throw error
    }
  }

  private startRecording(
    options: RecordingOptions,
    startUrl: string,
    page: WorkflowBrowserSettings | undefined,
  ): Promise<RunningRecording> {
    const recordOptions: NewRecordingOptions = {
      ...options,
      launch: {
        ...this.deps.launch(),
        headless: false,
        ...(page !== undefined && Object.keys(page).length > 0 ? { page } : {}),
      },
      startUrl,
    }
    return this.deps.record !== undefined ? this.deps.record(recordOptions) : BrowserRecording.start(recordOptions)
  }

  /** The en-US page to retry with when only the desktop language was refused; null when the refusal must stand. */
  private desktopLocaleFallback(active: Active, error: unknown): WorkflowBrowserSettings | null {
    if (!(error instanceof BrowserLocaleUnsupportedError)) return null
    const desktopLocale = active.desktopLocale
    if (desktopLocale === null || desktopLocale === "en-US") return null
    active.pendingWarning = desktopLocaleFallbackWarning(desktopLocale)
    return { ...(active.status.browser ?? {}), locale: "en-US" }
  }

  private async acquireStart(
    active: Active,
    prepared: { readonly values: RecordingValues; readonly startUrl: string },
  ): Promise<BrowserRecordingStatus> {
    if (active.discarded || active.cancelled || this.sealed) {
      this.clearOpening(active)
      return active.status
    }
    const { publisher, options } = this.beginAcquisition(active, prepared.values)
    let recording: RunningRecording
    try {
      recording = await this.startRecording(options, prepared.startUrl, active.status.browser)
    } catch (error) {
      const fallback = this.desktopLocaleFallback(active, error)
      if (fallback === null) this.failStart(active, publisher, error)
      active.status = withBrowser(active.status, fallback)
      try {
        recording = await this.startRecording(options, prepared.startUrl, fallback)
      } catch (retryError) {
        this.failStart(active, publisher, retryError)
      }
    }
    if (active.discarded || this.sealed) return this.stopLateStart(active, publisher, recording)
    return this.activateRecording(active, recording, true)
  }

  private failStart(active: Active, publisher: Publisher, error: unknown): never {
    publisher.suppress()
    active.failed = true
    active.phase = "done"
    this.clearOpening(active)
    throw new ValidationError(`The recording could not start: ${messageOf(error)}`)
  }

  private stopLateStart(active: Active, publisher: Publisher, recording: RunningRecording): BrowserRecordingStatus {
    this.clearOpening(active)
    publisher.suppress()
    this.requestStop(recording)
    this.notifyQuitWaiters()
    return active.status
  }

  /** Install the recorder's stop, publish started, then release held output in order. */
  private activateRecording(active: Active, recording: RunningRecording, fromOpening: boolean): BrowserRecordingStatus {
    active.recording = recording
    active.phase = "recording"
    if (fromOpening) this.clearOpening(active, false)
    this.active = active
    const { recordingId, workflowId } = active.status
    this.safePublish({ kind: "started", recordingId, workflowId, status: active.status })
    if (active.pendingWarning !== null) {
      const warning = active.pendingWarning
      active.pendingWarning = null
      this.safePublish({ kind: "warning", recordingId, workflowId, message: warning })
    }
    active.publisher?.release()
    if (active.stopRequested) {
      const stopping = this.stopRecordingOnce(active)
      if (stopping !== null) void stopping.catch(() => undefined)
    }
    this.notifyQuitWaiters()
    return active.status
  }

  private clearOpening(active: Active, notify = true): void {
    if (this.opening === active) this.opening = null
    if (notify) this.notifyQuitWaiters()
  }

  /**
   * The events of one recording. A recording can report a step before its
   * start has returned — the navigate for the start page arrives as the page
   * loads — so every event is held until `release`: a start that then fails
   * leaves no step, no warning and no end on the canvas. The user can close the
   * browser the moment it opens, so `ended` may come before the start returns.
   */
  private createPublisher(active: Active): Publisher {
    const { recordingId, workflowId } = active.status
    let holding = true
    let endedReceived = false
    let terminalDelivered = false
    let suppressed = false
    let box: RecordingOutbox | null = null
    const held: PendingRecordingEvent[] = []
    const ensureBox = (): RecordingOutbox => {
      if (box === null) {
        box = new RecordingOutbox()
        this.outbox = { status: active.status, box, recording: active }
      }
      return box
    }
    const deliverStep = (step: RecordedBrowserStep): void => {
      this.trackStep(recordingId, step)
      const seq = ensureBox().append(step)
      this.safePublish({ kind: "step", recordingId, workflowId, seq, step })
    }
    const deliverWarning = (message: string): void => {
      this.safePublish({ kind: "warning", recordingId, workflowId, message })
    }
    const deliverEnded = (): void => {
      const lastSeq = box === null ? 0 : box.end()
      terminalDelivered = true
      this.clearDelivered(active)
      this.safePublish({ kind: "ended", recordingId, workflowId, lastSeq })
      if (box !== null && box.settled() && this.outbox?.box === box) this.dropOutbox()
      this.notifyQuitWaiters()
    }
    const deliver = (event: PendingRecordingEvent): void => {
      if (suppressed || terminalDelivered) return
      if (event.kind === "step") deliverStep(event.step)
      else if (event.kind === "warning") deliverWarning(event.message)
      else deliverEnded()
    }
    const receive = (event: PendingRecordingEvent): void => {
      if (suppressed || terminalDelivered) return
      if (event.kind === "ended") {
        if (endedReceived) return
        endedReceived = true
      } else if (endedReceived) {
        return
      }
      if (holding) held.push(event)
      else deliver(event)
    }
    const release = (): void => {
      holding = false
      if (suppressed || terminalDelivered) {
        held.length = 0
        return
      }
      const queued = held.splice(0)
      for (const event of queued) {
        if (suppressed || terminalDelivered) break
        deliver(event)
      }
    }
    return {
      listener: {
        step: (step) => receive({ kind: "step", step }),
        warning: (message) => receive({ kind: "warning", message }),
        ended: () => receive({ kind: "ended" }),
      },
      release,
      suppress: () => {
        suppressed = true
        held.length = 0
      },
      salvage: (target: RecordingOutbox) => {
        for (const event of held) {
          if (event.kind !== "step") continue
          this.trackStep(recordingId, event.step)
          target.append(event.step)
        }
      },
      endedReceived: () => endedReceived,
      terminalDelivered: () => terminalDelivered,
    }
  }

  /** Clear a live slot only when `ended` is actually delivered, never when merely received while opening. */
  private clearDelivered(active: Active): void {
    if (this.active === active) this.active = null
    if (this.opening === active) this.opening = null
    active.phase = "done"
  }

  private trackStep(recordingId: string, step: RecordedBrowserStep): void {
    this.observeStepId(recordingId, step.stepId)
    this.lastSteps.set(recordingId, step)
  }

  /** Step ids are `browser-<stamp>-<n>` for a recording `recording-<stamp>`: the canvas finds a recording's steps by them after a reload. */
  private recordingOptions(status: BrowserRecordingStatus, values: RecordingValues, listener: RecordingListener): RecordingOptions {
    const workflow = this.deps.workflows.getByIdInWorkspace(status.workflowId, status.workspaceId)
    return {
      values,
      takenSecretNames: new Set(extractSecretRefsFromString(JSON.stringify(workflow?.nodes ?? []))),
      newStepId: () => this.mintStepId(status.recordingId),
      listener,
    }
  }

  private mintStepId(recordingId: string): string {
    const next = (this.stepNumbers.get(recordingId) ?? 0) + 1
    this.stepNumbers.set(recordingId, next)
    return `browser-${recordingId.replace(/^recording-/, "")}-${next}`
  }

  private observeStepId(recordingId: string, stepId: string): void {
    const prefix = `browser-${recordingId.replace(/^recording-/, "")}-`
    if (!stepId.startsWith(prefix)) return
    const suffix = Number(stepId.slice(prefix.length))
    if (Number.isInteger(suffix) && suffix > (this.stepNumbers.get(recordingId) ?? 0)) {
      this.stepNumbers.set(recordingId, suffix)
    }
  }

  /**
   * Replay up to the request's step, on the operation already active, so Stop
   * cancels the run: through the step for a record-after, which starts from
   * the page the step leaves, else up to it. The page it left, or null when
   * the user stopped it; throws when the steps replayed failed or opened no
   * page.
   */
  private async replayToStep(
    active: Active,
    request: BrowserReplayRequest,
  ): Promise<{ page: Page; close: () => Promise<void>; active: Active } | null> {
    const controller = new AbortController()
    active.replayAbort = controller
    active.phase = "replaying"
    const outcome = await this.runReplay(active, request, controller.signal)
    if (outcome === null) return null
    if (outcome.kind !== "page") {
      this.end(active)
      if (outcome.kind === "failed" && outcome.status === "cancelled") return null
      if (this.isStopped(active)) return null
      throw new ValidationError(replayFailureMessage(active.status.operation === "record-after", outcome))
    }
    return this.acceptReplayPage(active, outcome)
  }

  private replayOutcome(
    active: Active,
    request: BrowserReplayRequest,
    signal: AbortSignal,
    page: WorkflowBrowserSettings,
  ): Promise<ReplayOutcome> {
    const stop = active.status.operation === "record-after" ? { afterNodeId: request.nodeId } : { beforeNodeId: request.nodeId }
    return this.deps.replay(
      {
        workspaceId: request.workspaceId,
        workflowId: request.workflowId,
        environmentId: request.environmentId,
        stop,
        ...(Object.keys(page).length > 0 ? { page } : {}),
      },
      signal,
    )
  }

  /** Check the chosen browser really formats in the desktop language; null when stopped or discarded while checking. */
  private async desktopLocaleSupported(desktopLocale: string, signal: AbortSignal): Promise<boolean | null> {
    if (signal.aborted) return null
    const session = new BrowserSession({ ...this.deps.launch(), headless: true, page: { locale: desktopLocale } })
    try {
      await session.run(async () => undefined)
      return signal.aborted ? null : true
    } catch (error) {
      if (signal.aborted) return null
      if (error instanceof BrowserLocaleUnsupportedError) return false
      throw error
    } finally {
      // Closed only here: Firefox closed while its page is still opening can stay behind for half a minute.
      await session.close()
    }
  }

  /** Settle a desktop-only language before queueing the replay, so a fallback never replays earlier steps twice. */
  private async replayPageSettings(
    active: Active,
    request: BrowserReplayRequest,
    machine: WorkflowBrowserSettings,
    signal: AbortSignal,
  ): Promise<WorkflowBrowserSettings | null> {
    if (active.status.operation === "repick") return machine
    const desktopLocale = this.desktopLocaleFor(request)
    if (desktopLocale === undefined || desktopLocale === "en-US") return machine
    const supported = await this.desktopLocaleSupported(desktopLocale, signal)
    if (supported === null || signal.aborted || this.isStopped(active)) return null
    if (supported) return machine
    active.pendingWarning = desktopLocaleFallbackWarning(desktopLocale)
    return { ...machine, locale: "en-US" }
  }

  private async runReplay(active: Active, request: BrowserReplayRequest, signal: AbortSignal): Promise<ReplayOutcome | null> {
    const through = active.status.operation === "record-after"
    const machine = active.status.operation === "repick" ? {} : this.deps.machine()
    try {
      const page = await this.replayPageSettings(active, request, machine, signal)
      if (page === null) {
        this.end(active)
        return null
      }
      return await this.replayOutcome(active, request, signal, page)
    } catch (error) {
      this.end(active)
      if (this.isStopped(active)) return null
      throw new ValidationError(`${replayLabel(through)} could not be replayed: ${messageOf(error)}`)
    }
  }

  private acceptReplayPage(
    active: Active,
    outcome: Extract<ReplayOutcome, { kind: "page" }>,
  ): { page: Page; close: () => Promise<void>; active: Active } | null {
    active.status = withBrowser(active.status, outcome.browser)
    active.replayClose = outcome.close
    if (!this.isStopped(active)) return { page: outcome.page, close: outcome.close, active }
    void this.closeReplayPage(active).catch(() => undefined)
    this.end(active)
    return null
  }

  private recordingCancelled(active: Active): boolean {
    return active.discarded || active.cancelled || this.sealed || this.quitting
  }

  private isStopped(active: Active): boolean {
    return this.recordingCancelled(active) || active.stopRequested
  }

  /** Free the slot and tell the canvas, unless something else has taken it since. */
  private end(active: Active): void {
    if (this.active === active) {
      this.active = null
      active.phase = "done"
      active.publisher?.suppress()
      if (!active.discarded && !this.sealed) {
        const { recordingId, workflowId } = active.status
        this.safePublish({ kind: "ended", recordingId, workflowId, lastSeq: 0 })
      }
    } else if (this.opening === active) {
      this.opening = null
    }
    this.notifyQuitWaiters()
  }

  /** Ask a browser to stop without letting a rejection escape or a hung stop hold the caller. */
  private requestStop(recording: RunningRecording): void {
    try {
      void Promise.resolve(recording.stop()).catch(() => undefined)
    } catch {
      // Stopping is best effort: the recording is already gone from the canvas and outbox.
    }
  }

  /** Publish to the renderer without ever throwing into the recording; the outbox keeps what it missed. */
  private safePublish(event: BrowserRecordingEvent): void {
    if (this.sealed) return
    try {
      this.deps.publish(event)
    } catch {
      // The renderer resyncs from `status()` after a reload.
    }
  }

  /** Drop a settled (or undeliverable) outbox, including any copy persisted for the next launch. */
  private dropOutbox(): void {
    const status = this.outbox?.status
    this.outbox = null
    if (status !== undefined) {
      this.stepNumbers.delete(status.recordingId)
      this.lastSteps.delete(status.recordingId)
    }
    this.deps.outbox?.delete()
    this.notifyQuitWaiters()
  }

  private notifyQuitWaiters(): void {
    for (const wake of [...this.quitWaiters]) wake()
  }

  private newStatus(
    request: {
      readonly workspaceId: string
      readonly workflowId: string
      readonly nodeId?: string | undefined
      readonly anchorId?: string | undefined
      readonly rerecordScope?: BrowserRerecordScope | undefined
    },
    operation: BrowserRecordingStatus["operation"],
  ): BrowserRecordingStatus {
    return {
      recordingId: `recording-${this.deps.now()}`,
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      operation,
      ...(operation === "record" && request.anchorId !== undefined ? { anchorId: request.anchorId } : {}),
      ...(operation !== "record" && request.nodeId !== undefined ? { nodeId: request.nodeId } : {}),
      ...(operation === "rerecord" && request.rerecordScope !== undefined ? { rerecordScope: request.rerecordScope } : {}),
    }
  }

  private replayRequest(input: unknown): BrowserReplayRequest {
    const parsed = BrowserReplayRequestSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError("This request is not valid", parsed.error.issues)
    return parsed.data
  }

  /** A re-record needs the scope of the exact chain it replaces, starting at its own node. */
  private requireRerecordScope(request: BrowserReplayRequest): BrowserRerecordScope {
    const scope = request.rerecordScope
    if (scope === undefined || scope.replacedIds.length === 0 || scope.replacedIds[0] !== request.nodeId) {
      throw new ValidationError("This re-record scope does not match the step it starts from.")
    }
    return scope
  }

  private assertNoRerecordScope(request: BrowserReplayRequest): void {
    if (request.rerecordScope !== undefined) throw new ValidationError("Only a re-record request can carry a replacement scope.")
  }

  /** The request's step, which must be a complete browser step to re-pick from. */
  private browserStep(request: BrowserReplayRequest): BrowserNodeData {
    const node = this.browserNode(request)
    const config = BrowserNodeDataSchema.safeParse(node.config)
    if (node.type !== "browser" || !config.success) throw new ValidationError("Only a complete browser step can be re-picked from.")
    return config.data
  }

  /** The request's node, which must be a node of the workflow in the request's workspace. */
  private browserNode(request: BrowserReplayRequest): { readonly type?: unknown; readonly config?: unknown } {
    const workflow = this.deps.workflows.getByIdInWorkspace(request.workflowId, request.workspaceId)
    if (workflow === undefined) throw new NotFoundError("workflow not found")
    this.checkEnvironment(request)
    const nodes = Array.isArray(workflow.nodes) ? (workflow.nodes as readonly unknown[]) : []
    const node = nodes.find((candidate): candidate is { nodeId: string; type?: unknown; config?: unknown } =>
      typeof candidate === "object" && candidate !== null && (candidate as { nodeId?: unknown }).nodeId === request.nodeId,
    )
    if (node === undefined) throw new NotFoundError(`step ${request.nodeId} not found. Save the workflow and try again.`)
    return node
  }

  private checkEnvironment(request: { readonly workspaceId: string; readonly environmentId: string | null }): void {
    if (request.environmentId !== null && this.deps.environments.getById(request.environmentId)?.workspaceId !== request.workspaceId) {
      throw new NotFoundError(`environment ${request.environmentId} not found`)
    }
  }

  /** The environment's string variables, and the plaintext of every secret its scope chain resolves. */
  private async values(
    request: { readonly workspaceId: string; readonly environmentId: string | null },
    stopped: () => boolean,
  ): Promise<RecordingValues | null> {
    if (stopped()) return null
    const env = this.environmentValues(request, stopped)
    if (env === null) return null
    const names = await this.secretNames(request)
    if (names === null || stopped()) return null
    const secrets = await this.resolveSecrets(names, request, stopped)
    return secrets === null ? null : { env, secrets }
  }

  private environmentValues(
    request: { readonly environmentId: string | null },
    stopped: () => boolean,
  ): Record<string, string> | null {
    const env: Record<string, string> = {}
    if (request.environmentId !== null) {
      for (const [key, value] of Object.entries(this.deps.environments.resolveEffectiveVariables(request.environmentId))) {
        if (typeof value === "string") env[key] = value
      }
    }
    return stopped() ? null : env
  }

  private async secretNames(
    request: { readonly workspaceId: string; readonly environmentId: string | null },
  ): Promise<ReadonlySet<string> | null> {
    const scopes = [
      this.deps.secrets.list(request.workspaceId, "workspace", request.workspaceId),
      ...(request.environmentId !== null ? [this.deps.secrets.list(request.workspaceId, "environment", request.environmentId)] : []),
    ]
    const listed = await Promise.all(scopes)
    return new Set(listed.flat().map((secret) => secret.name))
  }

  private async resolveSecrets(
    names: ReadonlySet<string>,
    request: { readonly workspaceId: string; readonly environmentId: string | null },
    stopped: () => boolean,
  ): Promise<Record<string, string> | null> {
    const chain = { workspaceId: request.workspaceId, ...(request.environmentId !== null ? { environmentId: request.environmentId } : {}) }
    const secrets: Record<string, string> = {}
    for (const name of names) {
      if (stopped()) return null
      const { plaintext } = await this.deps.secrets.resolvePlaintext(name, chain)
      if (stopped()) return null
      if (plaintext !== null && plaintext !== "") secrets[name] = plaintext
    }
    return secrets
  }
}

function isPreRecordingPhase(phase: RunPhase): boolean {
  return phase === "preparing" || phase === "replaying" || phase === "picking"
}

function abortController(controller: AbortController | null): void {
  if (controller === null) return
  try {
    controller.abort()
  } catch {
    // Aborting is best effort.
  }
}

function replayLabel(through: boolean): string {
  return through ? "The steps up to and including this one" : "The steps before this one"
}

function desktopLocaleFallbackWarning(desktopLocale: string): string {
  return `The desktop language is "${desktopLocale}", which this browser does not support, so the recording uses en-US instead. Change the language under More actions → Browser for this workflow… if you need another.`
}

function replayFailureMessage(
  through: boolean,
  outcome: Exclude<ReplayOutcome, { kind: "page" }>,
): string {
  if (outcome.kind !== "no-page") return `${replayLabel(through)} did not pass, so there is no page to continue from. The run is in the run history: fix the step that failed first. If the earlier steps were recorded in a different language or time zone, set the language and time zone in Browser for this workflow and try again.`
  return through
    ? "No browser step up to this one opens a page, so there is no page to record on: use Record instead."
    : "No browser step before this one opens a page. Re-pick and re-record start from the page the steps before leave open: use Record instead."
}

function matchActive(active: Active | null, target: BrowserRecordingDiscard): Active | null {
  return active !== null && matchesDiscard(active.status, target) ? active : null
}

function matchOutbox(open: OpenOutbox | null, target: BrowserRecordingDiscard): OpenOutbox | null {
  return open !== null && matchesDiscard(open.status, target) ? open : null
}

/** A recording that had not already ended gets its single `ended` from discard; an idle outbox gets none. */
function discardEndedStatus(active: Active | null, opening: Active | null): BrowserRecordingStatus | undefined {
  return active?.status ?? opening?.status
}

/** Whether a recording belongs to the workflow the user discarded. */
function matchesDiscard(status: BrowserRecordingStatus, target: BrowserRecordingDiscard): boolean {
  return status.workspaceId === target.workspaceId && status.workflowId === target.workflowId
}

/**
 * A re-pick needs an element to replace: any step that acts on one, or a
 * needs-review gap that can still be given one. A popup gap is about a window,
 * not an element, so there is nothing for the user to pick.
 */
function assertRepickable(config: BrowserNodeData): void {
  if (config.action === "needs-review") {
    if (canRepickNeedsReviewReason(config.reason)) return
    throw new ValidationError(
      config.reason === "popup"
        ? "This step is a popup gap, so there is nothing to re-pick."
        : "This step is a recording gap, so there is nothing to re-pick.",
    )
  }
  if (!("locator" in config)) throw new ValidationError("This step does not act on an element, so there is nothing to re-pick.")
}

/** The locator a pick produced, null when cancelled; a pick that cannot be stored says why. */
function pickedLocator(outcome: PickOutcome): BrowserLocator | null {
  switch (outcome.kind) {
    case "locator":
      return outcome.locator
    case "cancelled":
      return null
    case "secret":
      throw new ValidationError("The element you picked shows a secret value, so its locator was not saved. Pick an element near it instead.")
    case "ambiguous":
      throw new ValidationError("Nothing on the page tells this element apart from others like it. Pick another one, or edit the step's element by hand.")
  }
}

/** A status carrying the browser settings its page really had, omitted when there are none. */
function withBrowser(status: BrowserRecordingStatus, browser: WorkflowBrowserSettings | undefined): BrowserRecordingStatus {
  return browser === undefined || Object.keys(browser).length === 0 ? status : { ...status, browser }
}

/** A failure's first line, without the browser-step prefix a toast does not need. */
function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(`${BROWSER_STEP_PREFIX} `, "")
}

/**
 * The start URL with its `{{env.*}}` and `{{variables.*}}` filled, checked to
 * be a web page, and the workflow variables it used. Nothing has run yet, so
 * only a variable the workflow stores has a value here. A secret is refused as
 * it is in a navigate step: the address is saved in the workflow.
 */
function fillStartUrl(
  template: string,
  env: Readonly<Record<string, string>>,
  variables: ReachableWorkflow["variables"],
): { readonly url: string; readonly addressVariables: Readonly<Record<string, string>> } {
  const missing: string[] = []
  const addressVariables: Record<string, string> = {}
  const url = template.replace(PLACEHOLDER, (whole, path: string) => {
    if (path.startsWith("secrets.")) {
      throw new ValidationError("The start address cannot use a secret, because the address is saved in the recorded step. Use an environment or workflow variable instead.")
    }
    if (!/^(env|variables)\../.test(path)) {
      throw new ValidationError(`The start address cannot use ${whole}. Only {{env.*}} and {{variables.*}} have a value before the workflow runs.`)
    }
    const value = readDotPath({ env, variables }, path)
    if (value === undefined || value === null || typeof value === "object") {
      missing.push(path)
      return whole
    }
    if (path.startsWith("variables.")) addressVariables[path.slice("variables.".length)] = String(value)
    return String(value)
  })
  if (missing.length > 0) {
    throw new ValidationError(`The start address uses ${missing.join(", ")}, which has no value yet. Set it in the selected environment or the workflow's variables; a variable that a step extracts has no value until the workflow runs.`)
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new ValidationError("The start address is not a valid URL. Use a full address such as https://dev.example.com/login.")
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new ValidationError("The start address must begin with http:// or https://.")
  return { url: parsed.toString(), addressVariables }
}
