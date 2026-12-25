import { create } from "zustand";
import { toast } from "sonner";
import { deepEqualJson } from "@shared/conflict-diff/diff";
import type { JsonValue } from "@shared/types/JsonValue";
import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope";
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent";
import type { BrowserRecordingRequest } from "@shared/types/BrowserRecordingRequest";
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { BrowserReplayRequest } from "@shared/types/BrowserReplayRequest";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { SequencedRecordedStep } from "@shared/types/SequencedRecordedStep";
import type { PickedBrowserElement } from "../types/PickedBrowserElement";
import type { RecordingPhase } from "../types/RecordingPhase";
import { browser } from "../utils/apiweaveClient";
import { queueToast } from "../utils/toastQueue";

type BrowserRecordingPatch = {
  -readonly [Key in keyof BrowserRecordingState]?: BrowserRecordingState[Key];
};

interface BrowserRecordingState {
  readonly phase: RecordingPhase;
  /** Stop has been pressed: the phase stays put until `ended`, so what it interrupted is still known. */
  readonly stopping: boolean;
  /** What is running: a recording from a start address, a re-record from a step, a record after one, or a re-pick. */
  readonly operation: BrowserRecordingStatus["operation"];
  /** The step a re-record replaces from, a record-after records after, or a re-pick picks for. */
  readonly nodeId: string | null;
  /** The workspace of the workflow being recorded into; null when no workflow is tracked. */
  readonly workspaceId: string | null;
  /** The workflow being recorded into, from the moment the user starts. */
  readonly workflowId: string | null;
  /** Known from the first event or from the start's answer, whichever comes first. */
  readonly recordingId: string | null;
  /** The node the steps follow: a record-after's step from the start. Null after a renderer reload, and for a re-record until its first step: the canvas works it out. */
  readonly anchorId: string | null;
  /** The frame the steps go in, once a re-record has put them back in the frame of the step it replaces; null otherwise, and the canvas names one after the recording. */
  readonly frameId: string | null;
  readonly frameLabel: string;
  /** The exact chain a re-record was started for; immutable intent, preserved until a new operation. */
  readonly rerecordScope: BrowserRerecordScope | null;
  /** In the order they first arrived, each with its latest config. */
  readonly steps: readonly RecordedBrowserStep[];
  /**
   * The steps the canvas has placed, in order, each with the exact object it
   * placed. Survives the canvas unmounting: a later mount compares each step
   * with what was placed and re-applies only the ones that changed, so it never
   * writes a recorded config back over the user's edits.
   */
  readonly placedSteps: readonly RecordedBrowserStep[];
  /**
   * The element a re-pick picked, until the canvas of its workflow puts it on
   * the step. Held here rather than applied where the pick started, because
   * that canvas may have been closed or reloaded while the user picked.
   */
  readonly picked: PickedBrowserElement | null;
  /**
   * Highest step sequence number main has reported for the current recording,
   * including an announcement that steps before it are still missing.
   */
  readonly lastSeq: number;
  /**
   * Highest sequence number through which steps are applied or covered by a
   * resume snapshot. A gap between this and `lastSeq` waits for a resync.
   */
  readonly appliedSeq: number;
  /**
   * Highest sequence number whose latest placed step configs are all on the
   * canvas. Never advances from an announced sequence number alone.
   */
  readonly placedSeq: number;
  /** Highest sequence number main has confirmed is in the workflow's saved copy. */
  readonly ackedSeq: number;
  /** Step ids whose first publication main has confirmed is saved, in first-arrival order. */
  readonly acknowledgedStepIds: readonly string[];
  /** True while a status resync is in flight or a sequence gap it must fill is unresolved. */
  readonly resyncPending: boolean;
  /** Latest sequence number for each step, so a re-hydration drops only unacked placements. */
  readonly stepSeqById: Readonly<Record<string, number>>;
  /** The language and time zone the recording's page really had, from the status. */
  readonly browser: WorkflowBrowserSettings;
  start(request: BrowserRecordingRequest, frameLabel: string): Promise<void>;
  /** Replay up to a step, then record from there; the steps replace that step and the ones after it. */
  rerecord(request: BrowserReplayRequest, frameLabel: string): Promise<void>;
  /** Replay through a step, then record from there; the steps go after that step, which stays. */
  recordAfter(request: BrowserReplayRequest, frameLabel: string): Promise<void>;
  /** Replay up to a step, then let the user pick its element; it arrives as a `picked` event. */
  repick(request: BrowserReplayRequest): Promise<void>;
  stop(): Promise<void>;
  setPlaced(steps: readonly RecordedBrowserStep[]): void;
  /** Drop placements that main has not acknowledged, so a re-hydrating canvas puts them back. */
  resetPlacement(): void;
  setAcked(seq: number): void;
  /** Where a re-record's steps go, once the canvas has taken out the steps they replace. */
  setAnchor(anchorId: string, frameId: string | null): void;
  /** Take the picked element to apply it, so a second canvas — or a second effect run — finds none. */
  takePicked(): PickedBrowserElement | null;
  /**
   * Tell main the user discarded this workflow's recording (even after a
   * reload with no local recording id), and clear the matching local slot.
   */
  discardFor(workspaceId: string, workflowId: string): Promise<void>;
}

let subscribed = false;
/** The in-flight `recordingStatus()` query, if any; live events wait for its snapshot. */
let inFlightResync: Promise<void> | null = null;
let bufferedEvents: BrowserRecordingEvent[] = [];
/** Invalidates an older status snapshot after a fresh operation takes the slot. */
let syncGeneration = 0;
/** One claim may be checking main at a time; later claims wait for it. */
let claimBusy = false;
const claimWaiters: (() => void)[] = [];
/** Events received while a resync was in flight after its last drain. */
let arrivalsSinceDrain = false;
/** Consecutive queries allowed per gap; a later event or claim can trigger another check. */
const MAX_RESYNC_ATTEMPTS = 3;
/** Workflows whose recording the user discarded, with the discarded recording id when known. */
const discardedScopes = new Map<string, string | null>();
/** First publication sequence of each step of the current recording, for ack membership. */
const firstSeqByStep = new Map<string, number>();
let firstSeqRecordingId: string | null = null;
/** The launch whose invoke may still reject, with whether the user stopped it before `ended`. */
let launchGuard: LaunchGuard | null = null;

const scopeKey = (workspaceId: string, workflowId: string): string => `${workspaceId}\0${workflowId}`;

const UNSETTLED_MESSAGE =
  "The steps of the last recording are not saved yet. Open its workflow and let it save, then try again.";
const STOPPABLE_PHASES: ReadonlySet<RecordingPhase> = new Set(["starting", "recording", "replaying", "picking"]);

function warnUnsettled(): void {
  toast.error(UNSETTLED_MESSAGE);
}

function resetFirstSeq(): void {
  firstSeqByStep.clear();
  firstSeqRecordingId = null;
}

function rememberFirstSeq(recordingId: string, stepId: string, seq: number, existing: boolean): void {
  if (firstSeqRecordingId !== recordingId) {
    resetFirstSeq();
    firstSeqRecordingId = recordingId;
  }
  if (!existing || !firstSeqByStep.has(stepId)) firstSeqByStep.set(stepId, seq);
}

function firstSeqOf(recordingId: string | null, stepId: string): number | undefined {
  if (firstSeqRecordingId !== recordingId) return undefined;
  return firstSeqByStep.get(stepId);
}

/** A fresh operation's state: what an earlier one left is dropped. */
function fresh(
  operation: BrowserRecordingStatus["operation"],
  phase: RecordingPhase,
  workflowId: string,
  fields: {
    workspaceId?: string;
    nodeId?: string;
    anchorId?: string | null;
    frameId?: string | null;
    frameLabel?: string;
    rerecordScope?: BrowserRerecordScope | null;
  } = {},
): Partial<BrowserRecordingState> {
  return {
    phase,
    stopping: false,
    operation,
    workspaceId: fields.workspaceId ?? null,
    workflowId,
    nodeId: fields.nodeId ?? null,
    recordingId: null,
    anchorId: fields.anchorId ?? null,
    frameId: fields.frameId ?? null,
    frameLabel: fields.frameLabel ?? "Recording",
    rerecordScope: fields.rerecordScope ?? null,
    steps: [],
    placedSteps: [],
    picked: null,
    lastSeq: 0,
    appliedSeq: 0,
    placedSeq: 0,
    ackedSeq: 0,
    acknowledgedStepIds: [],
    resyncPending: false,
    stepSeqById: {},
    browser: {},
  };
}

const messageOf = (error: unknown, fallback: string): string => (error instanceof Error ? error.message : fallback);

function sameStep(left: RecordedBrowserStep, right: RecordedBrowserStep): boolean {
  return (
    left.stepId === right.stepId &&
    deepEqualJson(left.config as unknown as JsonValue, right.config as unknown as JsonValue)
  );
}

function appendUnique(existing: readonly string[], incoming: readonly string[]): string[] {
  const merged = [...existing];
  const seen = new Set(merged);
  for (const id of incoming) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged;
}

function initialAnchor(status: BrowserRecordingStatus): string | null {
  if (status.operation === "record") return status.anchorId ?? null;
  if (status.operation === "record-after") return status.nodeId ?? null;
  return null;
}

function initialScope(status: BrowserRecordingStatus, local: BrowserRerecordScope | null): BrowserRerecordScope | null {
  if (status.operation !== "rerecord") return null;
  return local ?? status.rerecordScope ?? null;
}

function compatibleOperations(
  local: BrowserRecordingStatus["operation"],
  incoming: BrowserRecordingStatus["operation"],
): boolean {
  return local === incoming;
}

function matchesStatusIdentity(status: BrowserRecordingStatus, expected: { workspaceId: string; workflowId: string }): boolean {
  return status.workspaceId === expected.workspaceId && status.workflowId === expected.workflowId;
}


/**
 * The recording in progress, app-wide: there is at most one, and a re-pick or
 * a re-record takes the same slot. Main sends its steps on a privileged
 * channel; the canvas of the workflow being recorded places them
 * (`useBrowserRecording`). Steps outlive the recording until a new one starts,
 * so a canvas that was not open when they arrived still gets them. A re-pick's
 * element is held the same way, and only the canvas of its workflow applies it.
 */
const IDLE_STATE = {
  phase: "idle" as const,
  stopping: false,
  operation: "record" as const,
  workspaceId: null,
  workflowId: null,
  nodeId: null,
  recordingId: null,
  anchorId: null,
  frameId: null,
  frameLabel: "Recording",
  rerecordScope: null,
  steps: [],
  placedSteps: [],
  picked: null,
  lastSeq: 0,
  appliedSeq: 0,
  placedSeq: 0,
  ackedSeq: 0,
  acknowledgedStepIds: [],
  resyncPending: false,
  stepSeqById: {},
  browser: {},
};

export const useBrowserRecordingStore = create<BrowserRecordingState>()((set, get) => ({
  ...IDLE_STATE,

  start: async (request, frameLabel) => {
    const anchorId = request.anchorId;
    const claimed = await claim(
      fresh("record", "starting", request.workflowId, {
        workspaceId: request.workspaceId,
        anchorId,
        frameLabel,
      }),
    );
    if (!claimed) return;
    const generation = syncGeneration;
    const identity = {
      operation: "record" as const,
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      nodeId: null,
      anchorId,
      frameLabel,
      rerecordScope: null,
    };
    beginLaunchGuard(generation, identity);
    try {
      const status = await browser.startRecording(request);
      clearLaunchGuard(generation, identity);
      if (!stillLaunching(generation, identity, "starting")) return;
      const patch = startedRecordPatch(status, get(), identity);
      if (patch !== null) set(patch);
    } catch (error) {
      handleLaunchFailure(generation, identity, error, "The recording could not start");
    }
  },

  rerecord: async (request, frameLabel) => {
    const rerecordScope = request.rerecordScope ?? null;
    const claimed = await claim(
      fresh("rerecord", "replaying", request.workflowId, {
        workspaceId: request.workspaceId,
        nodeId: request.nodeId,
        frameLabel,
        rerecordScope,
      }),
    );
    if (!claimed) return;
    const generation = syncGeneration;
    const identity = {
      operation: "rerecord" as const,
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      nodeId: request.nodeId,
      anchorId: null,
      frameLabel,
      rerecordScope,
    };
    await recordOnReplay(() => browser.rerecordFrom(request), "The steps could not be re-recorded", generation, identity);
  },

  recordAfter: async (request, frameLabel) => {
    const claimed = await claim(
      fresh("record-after", "replaying", request.workflowId, {
        workspaceId: request.workspaceId,
        nodeId: request.nodeId,
        anchorId: request.nodeId,
        frameLabel,
      }),
    );
    if (!claimed) return;
    const generation = syncGeneration;
    const identity = {
      operation: "record-after" as const,
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      nodeId: request.nodeId,
      anchorId: request.nodeId,
      frameLabel,
      rerecordScope: null,
    };
    await recordOnReplay(() => browser.recordAfter(request), "The steps could not be recorded", generation, identity);
  },

  repick: async (request) => {
    const claimed = await claim(
      fresh("repick", "replaying", request.workflowId, {
        workspaceId: request.workspaceId,
        nodeId: request.nodeId,
      }),
    );
    if (!claimed) return;
    const generation = syncGeneration;
    const identity = {
      operation: "repick" as const,
      workspaceId: request.workspaceId,
      workflowId: request.workflowId,
      nodeId: request.nodeId,
    };
    beginLaunchGuard(generation, identity);
    try {
      await browser.repickElement(request);
    } catch (error) {
      handleLaunchFailure(generation, identity, error, "The element could not be re-picked");
    } finally {
      clearLaunchGuard(generation, identity);
      if (stillReplaying(generation, identity)) {
        if (get().phase !== "idle") set({ phase: "idle", stopping: false });
      }
    }
  },

  stop: async () => {
    const state = get();
    const { phase, stopping, workflowId, operation, nodeId, recordingId } = state;
    if (stopping || !STOPPABLE_PHASES.has(phase)) return;
    const generation = syncGeneration;
    const identity = { workflowId, operation, nodeId, recordingId };
    markLaunchStopped(generation, state);
    set({ stopping: true });
    try {
      await browser.stopRecording();
    } catch (error) {
      clearLaunchStoppedMark(generation, state);
      if (generation !== syncGeneration) return;
      const current = get();
      if (!sameStopOwner(current, identity) || !current.stopping) return;
      set({ stopping: false });
      toast.error(messageOf(error, "The recording could not be stopped"));
    }
  },

  setPlaced: (steps) => set((state) => ({ placedSteps: steps, placedSeq: placedSequence(state, steps) })),
  resetPlacement: () => {
    const state = get();
    const { placedSteps, ackedSeq, stepSeqById, operation } = state;
    const kept = placedSteps.filter((step) => {
      const seq = stepSeqById[step.stepId];
      return seq === undefined || seq <= ackedSeq;
    });
    const placedSeq = placedSequence(state, kept);
    const patch: BrowserRecordingPatch = {};
    if (kept.length !== placedSteps.length || placedSeq !== state.placedSeq) {
      patch.placedSteps = kept;
      patch.placedSeq = placedSeq;
    }
    if (operation === "rerecord") {
      patch.anchorId = null;
      patch.frameId = null;
    }
    if (Object.keys(patch).length > 0) set(patch);
  },
  setAcked: (seq) => {
    const state = get();
    const nextAcked = Math.max(state.ackedSeq, seq);
    const ids: string[] = [];
    for (const step of state.steps) {
      const first = firstSeqOf(state.recordingId, step.stepId) ?? state.stepSeqById[step.stepId];
      if (first !== undefined && first <= nextAcked) ids.push(step.stepId);
    }
    const acknowledgedStepIds = appendUnique(state.acknowledgedStepIds, ids);
    if (nextAcked === state.ackedSeq && acknowledgedStepIds.length === state.acknowledgedStepIds.length) return;
    set({ ackedSeq: nextAcked, acknowledgedStepIds });
  },
  setAnchor: (anchorId, frameId) => set({ anchorId, frameId }),
  takePicked: () => {
    const { picked } = get();
    if (picked !== null) set({ picked: null });
    return picked;
  },
  discardFor: (workspaceId, workflowId) => discardFor(workspaceId, workflowId),
}));

interface LaunchIdentity {
  readonly operation: BrowserRecordingStatus["operation"];
  readonly workspaceId: string;
  readonly workflowId: string;
  readonly nodeId: string | null;
  readonly anchorId: string | null;
  readonly frameLabel: string;
  readonly rerecordScope: BrowserRerecordScope | null;
}

interface ReplayIdentity {
  readonly operation: BrowserRecordingStatus["operation"];
  readonly workspaceId: string;
  readonly workflowId: string;
  readonly nodeId: string | null;
}

interface LaunchKey {
  readonly operation: BrowserRecordingStatus["operation"];
  readonly workspaceId: string;
  readonly workflowId: string;
  readonly nodeId: string | null;
}

interface LaunchGuard extends LaunchKey {
  readonly generation: number;
  stopped: boolean;
  recordingId: string | null;
}

type LaunchStateFields = Pick<BrowserRecordingState, "operation" | "workspaceId" | "workflowId" | "nodeId">;

function launchMatches(left: LaunchStateFields, identity: LaunchKey): boolean {
  return [
    left.operation === identity.operation,
    left.workspaceId === identity.workspaceId,
    left.workflowId === identity.workflowId,
    left.nodeId === identity.nodeId,
  ].every(Boolean);
}

function guardMatchesLaunch(guard: LaunchGuard, generation: number, identity: LaunchKey): boolean {
  return guard.generation === generation && launchMatches(guard, identity);
}

function beginLaunchGuard(generation: number, identity: LaunchKey): void {
  const state = useBrowserRecordingStore.getState();
  launchGuard = {
    generation,
    operation: identity.operation,
    workspaceId: identity.workspaceId,
    workflowId: identity.workflowId,
    nodeId: identity.nodeId,
    stopped: state.stopping && launchMatches(state, identity),
    recordingId: null,
  };
}

function clearLaunchGuard(generation: number, identity: LaunchKey): void {
  if (launchGuard !== null && guardMatchesLaunch(launchGuard, generation, identity)) launchGuard = null;
}

function markLaunchStopped(generation: number, state: BrowserRecordingState): void {
  const guard = launchGuard;
  if (guard === null || guard.generation !== generation) return;
  if (!launchMatches(state, guard)) return;
  guard.stopped = true;
}

function clearLaunchStoppedMark(generation: number, identity: LaunchStateFields): void {
  const guard = launchGuard;
  if (guard === null || guard.generation !== generation) return;
  if (!launchMatches(identity, guard)) return;
  guard.stopped = false;
}

function noteLaunchRecordingId(generation: number, state: BrowserRecordingState, recordingId: string): void {
  const guard = launchGuard;
  if (guard === null || guard.generation !== generation) return;
  if (!launchMatches(state, guard)) return;
  guard.recordingId = recordingId;
}

function launchStillMatches(generation: number, identity: LaunchKey): boolean {
  if (generation !== syncGeneration) return false;
  const state = useBrowserRecordingStore.getState();
  if (!launchMatches(state, identity)) return false;
  const guard = launchGuard;
  if (
    guard !== null &&
    guardMatchesLaunch(guard, generation, identity) &&
    guard.recordingId !== null &&
    state.recordingId !== null &&
    guard.recordingId !== state.recordingId
  ) {
    return false;
  }
  return true;
}

function launchWasStopped(generation: number, identity: LaunchKey): boolean {
  const guard = launchGuard;
  return guard !== null && guardMatchesLaunch(guard, generation, identity) && guard.stopped;
}

function handleLaunchFailure(generation: number, identity: LaunchKey, error: unknown, fallback: string): void {
  if (!launchStillMatches(generation, identity)) return;
  const stopped = launchWasStopped(generation, identity);
  const state = useBrowserRecordingStore.getState();
  clearLaunchGuard(generation, identity);
  if (state.phase !== "idle") clearFailedLaunch(generation);
  else if (state.stopping) useBrowserRecordingStore.setState({ stopping: false });
  if (!stopped) toast.error(messageOf(error, fallback));
}

function stillLaunching(generation: number, identity: LaunchIdentity, phase: "starting" | "replaying"): boolean {
  if (generation !== syncGeneration) return false;
  const state = useBrowserRecordingStore.getState();
  return state.phase === phase && launchMatches(state, identity);
}

function stillReplaying(generation: number, identity: ReplayIdentity): boolean {
  if (generation !== syncGeneration) return false;
  return launchMatches(useBrowserRecordingStore.getState(), identity);
}

function sameStopOwner(
  current: BrowserRecordingState,
  identity: { workflowId: string | null; operation: BrowserRecordingStatus["operation"]; nodeId: string | null; recordingId: string | null },
): boolean {
  if (current.phase === "idle") return false;
  if (current.workflowId !== identity.workflowId) return false;
  if (current.operation !== identity.operation) return false;
  if (current.nodeId !== identity.nodeId) return false;
  if (identity.recordingId !== null && current.recordingId !== null && current.recordingId !== identity.recordingId) {
    return false;
  }
  return true;
}

/** A failed launch leaves no claimed slot and invalidates any answer still in flight. */
function clearFailedLaunch(generation: number): void {
  if (generation !== syncGeneration) return;
  syncGeneration++;
  bufferedEvents = [];
  arrivalsSinceDrain = false;
  resetFirstSeq();
  useBrowserRecordingStore.setState(clearedIdle());
}

function statusBrowser(status: BrowserRecordingStatus): WorkflowBrowserSettings {
  return status.browser ?? {};
}

function startedRecordPatch(
  status: BrowserRecordingStatus,
  state: BrowserRecordingState,
  identity: LaunchIdentity,
): BrowserRecordingPatch | null {
  if (!matchesStatusIdentity(status, identity) || status.operation !== "record") return null;
  return {
    phase: "recording",
    operation: status.operation,
    workspaceId: status.workspaceId,
    workflowId: status.workflowId,
    nodeId: status.nodeId ?? state.nodeId,
    recordingId: status.recordingId,
    anchorId: state.anchorId ?? status.anchorId ?? null,
    frameId: null,
    rerecordScope: null,
    browser: statusBrowser(status),
  };
}

function replayAttachedPatch(
  status: BrowserRecordingStatus | null,
  state: BrowserRecordingState,
  identity: LaunchIdentity,
): BrowserRecordingPatch | null {
  if (status === null || state.stopping) return null;
  if (!matchesStatusIdentity(status, identity) || status.operation !== identity.operation) return null;
  if (status.nodeId !== undefined && identity.nodeId !== null && status.nodeId !== identity.nodeId) return null;
  return {
    phase: "recording",
    operation: status.operation,
    workspaceId: status.workspaceId,
    workflowId: status.workflowId,
    nodeId: status.nodeId ?? state.nodeId,
    recordingId: status.recordingId,
    anchorId: state.anchorId,
    frameId: state.frameId,
    rerecordScope: initialScope(status, state.rerecordScope),
    browser: statusBrowser(status),
  };
}

/** A re-record's or a record-after's replay, then its recording: the slot moves to `recording` once main has attached. */
async function recordOnReplay(
  begin: () => Promise<BrowserRecordingStatus | null>,
  failure: string,
  generation: number,
  identity: LaunchIdentity,
): Promise<void> {
  beginLaunchGuard(generation, identity);
  try {
    const status = await begin();
    clearLaunchGuard(generation, identity);
    if (!stillLaunching(generation, identity, "replaying")) return;
    const patch = replayAttachedPatch(status, useBrowserRecordingStore.getState(), identity);
    if (patch !== null) useBrowserRecordingStore.setState(patch);
  } catch (error) {
    handleLaunchFailure(generation, identity, error, failure);
  }
}

/** The highest sequence number whose latest placed configs are all on the canvas. */
function placedSequence(
  state: Pick<BrowserRecordingState, "steps" | "stepSeqById">,
  placedSteps: readonly RecordedBrowserStep[],
): number {
  const placedById = new Map(placedSteps.map((step) => [step.stepId, step] as const));
  const latest = state.steps
    .map((step) => ({ step, seq: state.stepSeqById[step.stepId] }))
    .filter((entry): entry is { step: RecordedBrowserStep; seq: number } => entry.seq !== undefined)
    .sort((a, b) => a.seq - b.seq);
  let placed = 0;
  for (const entry of latest) {
    if (placedById.get(entry.step.stepId) !== entry.step) break;
    placed = Math.max(placed, entry.seq);
  }
  return placed;
}

/** Whether the slot still holds steps or an unresolved gap that main may have to save. */
function hasUnsettled(state: Pick<BrowserRecordingState, "lastSeq" | "appliedSeq" | "ackedSeq">): boolean {
  return state.lastSeq > state.ackedSeq || state.appliedSeq < state.lastSeq || bufferedEvents.length > 0;
}

/** The idle slot left after an explicit discard: no steps, no sequence numbers, no workflow. */
function clearedIdle(): Partial<BrowserRecordingState> {
  return { ...IDLE_STATE };
}

function matchesDiscardScope(state: BrowserRecordingState, workspaceId: string, workflowId: string): boolean {
  return state.workflowId === workflowId && (state.workspaceId === null || state.workspaceId === workspaceId);
}

/**
 * Tell main the user discarded this workflow's recording, then clear a
 * matching local slot to fresh idle. Main gets the call even when this
 * renderer has no recording id left (a reload), and a late or stale resume or
 * activation for the discarded scope is ignored rather than restored. A
 * failure is reported only as a fixed diagnostic and never blocks the caller.
 */
export async function discardFor(workspaceId: string, workflowId: string): Promise<void> {
  const key = scopeKey(workspaceId, workflowId);
  const current = useBrowserRecordingStore.getState();
  const matched = matchesDiscardScope(current, workspaceId, workflowId);
  const previousId = discardedScopes.get(key);
  discardedScopes.set(key, matched && current.recordingId !== null ? current.recordingId : (previousId ?? null));
  if (matched) {
    if (launchGuard !== null && launchGuard.workspaceId === workspaceId && launchGuard.workflowId === workflowId) {
      launchGuard = null;
    }
    syncGeneration++;
    bufferedEvents = [];
    arrivalsSinceDrain = false;
    resetFirstSeq();
    useBrowserRecordingStore.setState(clearedIdle());
  }
  try {
    await browser.discardRecording({ workspaceId, workflowId });
  } catch {
    console.warn("Recording discard could not be confirmed");
  }
}

/** Take the slot and reset per-recording sync state. */
function enterFresh(state: Partial<BrowserRecordingState>): void {
  syncGeneration++;
  bufferedEvents = [];
  arrivalsSinceDrain = false;
  resetFirstSeq();
  const { workspaceId, workflowId } = state;
  if (workspaceId !== undefined && workspaceId !== null && workflowId !== undefined && workflowId !== null) {
    discardedScopes.delete(scopeKey(workspaceId, workflowId));
  }
  useBrowserRecordingStore.setState(state);
  subscribeToRecording();
}

function refuseClaim(): false {
  warnUnsettled();
  return false;
}

const STALE_FIELDS = [
  "recordingId",
  "workflowId",
  "lastSeq",
  "ackedSeq",
  "appliedSeq",
  "steps",
  "placedSteps",
  "acknowledgedStepIds",
  "rerecordScope",
  "browser",
] as const;

/** Whether a snapshot still describes the same unsettled slot that started the check. */
function stillStaleState(
  after: BrowserRecordingState,
  current: BrowserRecordingState,
  pendingAtStart: number,
): boolean {
  return bufferedEvents.length === pendingAtStart && STALE_FIELDS.every((field) => after[field] === current[field]);
}

/** Decide a claim after main answered a fresh status check. */
function finishClaimCheck(
  state: Partial<BrowserRecordingState>,
  current: BrowserRecordingState,
  pendingAtStart: number,
  resume: BrowserRecordingResume | null,
  generation: number,
): boolean {
  if (generation !== syncGeneration) return false;
  const after = useBrowserRecordingStore.getState();
  if (after.phase !== "idle") return false;
  if (!hasUnsettled(after)) {
    enterFresh(state);
    return true;
  }
  if (resume !== null) return refuseClaim();
  if (!stillStaleState(after, current, pendingAtStart)) return refuseClaim();
  enterFresh(state);
  return true;
}

async function claimNow(state: Partial<BrowserRecordingState>, entryGeneration: number): Promise<boolean> {
  if (entryGeneration !== syncGeneration) return false;
  const current = useBrowserRecordingStore.getState();
  if (current.phase !== "idle") return false;
  if (!hasUnsettled(current)) {
    enterFresh(state);
    return true;
  }
  const generation = syncGeneration;
  const pendingAtStart = bufferedEvents.length;
  let resume: BrowserRecordingResume | null;
  try {
    resume = await browser.recordingStatus();
  } catch {
    if (generation !== syncGeneration) return false;
    return refuseClaim();
  }
  if (generation !== syncGeneration) return false;
  if (inFlightResync !== null) return refuseClaim();
  return finishClaimCheck(state, current, pendingAtStart, resume, generation);
}

function releaseClaim(): void {
  const next = claimWaiters.shift();
  if (next !== undefined) next();
  else claimBusy = false;
}

async function waitForResync(): Promise<void> {
  while (inFlightResync !== null) {
    const current = inFlightResync;
    try {
      await current;
    } catch {
      // Resync tasks settle their own state; keep waiting for any next one.
    }
  }
}

/**
 * Take the one slot for a new operation, unless one is already running or its
 * steps may still be unsettled. Initial discovery and claims are serialized;
 * a refusal checks main freshly, so a workflow deleted since its steps arrived
 * can have its stale outbox dropped without a reload, and only an
 * authoritative null clears that stale state.
 */
function claim(state: Partial<BrowserRecordingState>): Promise<boolean> {
  const entryGeneration = syncGeneration;
  let wait: Promise<void> | null = null;
  if (claimBusy) {
    wait = new Promise<void>((resolve) => {
      claimWaiters.push(resolve);
    });
  } else {
    claimBusy = true;
  }
  if (wait === null && inFlightResync === null) {
    const result = claimNow(state, entryGeneration);
    return result.finally(releaseClaim);
  }
  return (async () => {
    if (wait !== null) await wait;
    try {
      await waitForResync();
      if (entryGeneration !== syncGeneration) return false;
      return await claimNow(state, entryGeneration);
    } finally {
      releaseClaim();
    }
  })();
}

/** What the user hears when a recording, a re-record or a record-after ends; a re-pick, or one stopped before it recorded, says nothing. */
function announceEnd(state: BrowserRecordingState): void {
  if (state.phase === "starting") return;
  if (state.operation === "repick") return;
  // A replay the user did not stop that ended here recorded nothing either.
  if (state.phase === "replaying" && !state.stopping) return;
  const count = state.steps.length;
  if (state.operation === "rerecord" && count === 0) {
    toast.info("Nothing was re-recorded, so the steps are unchanged");
    return;
  }
  if (state.operation === "record-after" && count === 0) {
    toast.info("Nothing was recorded, so the steps are unchanged");
    return;
  }
  toast.success(count === 1 ? "Recorded 1 step" : `Recorded ${count} steps`);
}

/** Whether an event belongs to the current recording of the current workflow. */
function matchesRecording(state: BrowserRecordingState, event: BrowserRecordingEvent): boolean {
  if (state.workflowId !== event.workflowId) return false;
  return state.recordingId === null || state.recordingId === event.recordingId;
}

function handlePicked(event: Extract<BrowserRecordingEvent, { kind: "picked" }>): void {
  // Not gated on the phase: this can land a tick after the request resolved,
  // when the slot is already idle, and losing it would lose the user's pick.
  useBrowserRecordingStore.setState({ picked: { workflowId: event.workflowId, nodeId: event.nodeId, locator: event.locator } });
}

function handleReplayed(event: Extract<BrowserRecordingEvent, { kind: "replayed" }>, state: BrowserRecordingState): void {
  if (state.operation !== "repick" || state.phase !== "replaying" || state.stopping) return;
  useBrowserRecordingStore.setState({ phase: "picking", recordingId: event.recordingId });
}

function handleEnded(event: Extract<BrowserRecordingEvent, { kind: "ended" }>, state: BrowserRecordingState): void {
  noteLaunchRecordingId(syncGeneration, state, event.recordingId);
  const resyncNeeded = event.lastSeq > state.appliedSeq;
  useBrowserRecordingStore.setState({
    phase: "idle",
    stopping: false,
    recordingId: event.recordingId,
    lastSeq: Math.max(state.lastSeq, event.lastSeq),
  });
  announceEnd(state);
  if (resyncNeeded) void resync();
}

function localClaimedStarted(
  state: BrowserRecordingState,
  status: BrowserRecordingStatus,
  sameWorkflow: boolean,
  sameRecording: boolean,
): boolean {
  const workspaceMatches = state.workspaceId === null || state.workspaceId === status.workspaceId;
  const operationMatches = compatibleOperations(state.operation, status.operation);
  const claimedPhase = state.phase === "starting" || state.phase === "replaying";
  return (
    sameWorkflow &&
    workspaceMatches &&
    operationMatches &&
    claimedPhase &&
    (state.recordingId === null || sameRecording)
  );
}

type StartedDisposition = "ignore" | "preserve" | "fresh" | null;

function sameRecordingStartedDisposition(
  state: BrowserRecordingState,
  sameWorkflow: boolean,
  claimed: boolean,
): StartedDisposition {
  if (!sameWorkflow) return null;
  const alreadyActive = state.phase === "idle" || state.phase === "recording" || state.phase === "picking";
  return alreadyActive ? "ignore" : claimed ? "preserve" : null;
}

function unmatchedStartedDisposition(state: BrowserRecordingState, claimed: boolean): StartedDisposition {
  const idle = state.phase === "idle";
  if (state.recordingId !== null) return idle && !hasUnsettled(state) ? "fresh" : null;
  if (!idle) return claimed ? "preserve" : null;
  return hasUnsettled(state) ? null : "fresh";
}

function startedDisposition(state: BrowserRecordingState, status: BrowserRecordingStatus): StartedDisposition {
  const sameWorkflow = state.workflowId === status.workflowId;
  const sameRecording = state.recordingId === status.recordingId;
  const claimed = localClaimedStarted(state, status, sameWorkflow, sameRecording);
  return sameRecording
    ? sameRecordingStartedDisposition(state, sameWorkflow, claimed)
    : unmatchedStartedDisposition(state, claimed);
}

function handleStarted(event: Extract<BrowserRecordingEvent, { kind: "started" }>): void {
  const status = event.status;
  if (status.recordingId !== event.recordingId || status.workflowId !== event.workflowId) return;
  if (status.operation === "repick") return;
  if (discardedScopes.has(scopeKey(status.workspaceId, status.workflowId))) return;
  const state = useBrowserRecordingStore.getState();
  const disposition = startedDisposition(state, status);
  if (disposition === null || disposition === "ignore") return;
  activateStarted(status, state, disposition === "preserve");
}

function freshStartedFields(): BrowserRecordingPatch {
  return {
    steps: [],
    placedSteps: [],
    picked: null,
    lastSeq: 0,
    appliedSeq: 0,
    placedSeq: 0,
    ackedSeq: 0,
    acknowledgedStepIds: [],
    resyncPending: false,
    stepSeqById: {},
  };
}

function startedPlacement(
  status: BrowserRecordingStatus,
  local: BrowserRecordingState | null,
): BrowserRecordingPatch {
  if (local !== null) {
    return {
      anchorId: local.anchorId,
      frameId: local.frameId,
      frameLabel: local.frameLabel,
      rerecordScope: initialScope(status, local.rerecordScope),
    };
  }
  return {
    anchorId: initialAnchor(status),
    frameId: null,
    frameLabel: "Recording",
    rerecordScope: initialScope(status, null),
  };
}

function startedMetadata(
  status: BrowserRecordingStatus,
  local: BrowserRecordingState | null,
): BrowserRecordingPatch {
  return {
    phase: "recording",
    stopping: local?.stopping ?? false,
    operation: status.operation,
    workspaceId: status.workspaceId,
    workflowId: status.workflowId,
    nodeId: status.nodeId ?? local?.nodeId ?? null,
    recordingId: status.recordingId,
    ...startedPlacement(status, local),
    browser: statusBrowser(status),
  };
}

function activateStarted(
  status: BrowserRecordingStatus,
  state: BrowserRecordingState,
  preserveLocal: boolean,
): void {
  const local = preserveLocal ? state : null;
  if (local === null) resetFirstSeq();
  noteLaunchRecordingId(syncGeneration, state, status.recordingId);
  useBrowserRecordingStore.setState({
    ...startedMetadata(status, local),
    ...(local === null ? freshStartedFields() : {}),
  });
}

function applyEvent(event: BrowserRecordingEvent): void {
  if (event.kind === "started") {
    handleStarted(event);
    return;
  }
  const state = useBrowserRecordingStore.getState();
  if (!matchesRecording(state, event)) return;
  if (event.kind === "picked") {
    handlePicked(event);
    return;
  }
  if (event.kind === "step") {
    // Not gated on the phase: after `ended` the last steps may still be resent.
    handleStep(event);
    return;
  }
  if (state.phase === "idle") return;
  if (event.kind === "warning") {
    queueToast("recording", "warning", event.message);
    return;
  }
  if (event.kind === "replayed") {
    handleReplayed(event, state);
    return;
  }
  handleEnded(event, state);
}

function receive(event: BrowserRecordingEvent): void {
  // Events arriving while `recordingStatus()` is in flight are applied in
  // order on top of its snapshot, so none is lost or applied out of order.
  if (inFlightResync !== null) {
    bufferedEvents.push(event);
    arrivalsSinceDrain = true;
    return;
  }
  applyEvent(event);
  if (inFlightResync !== null || bufferedEvents.length === 0) return;
  // A later event may fill a gap whose earlier resync attempts were bounded.
  drainBuffered();
  if (!hasUnresolvedGap(useBrowserRecordingStore.getState())) {
    useBrowserRecordingStore.setState({ resyncPending: false });
  }
}

/** Deliver each currently buffered event once; a still-missing step stays buffered. */
function drainBuffered(): void {
  if (bufferedEvents.length === 0) return;
  const pending = bufferedEvents;
  bufferedEvents = [];
  for (const event of pending) applyEvent(event);
}

function hasUnresolvedGap(state: Pick<BrowserRecordingState, "appliedSeq" | "lastSeq">): boolean {
  return bufferedEvents.length > 0 || state.appliedSeq < state.lastSeq;
}

/** Apply a step whose sequence number is exactly the next one. */
function applyStep(seq: number, step: RecordedBrowserStep, recordingId: string): void {
  const state = useBrowserRecordingStore.getState();
  const index = state.steps.findIndex((candidate) => candidate.stepId === step.stepId);
  rememberFirstSeq(recordingId, step.stepId, seq, index !== -1);
  const steps = index === -1 ? [...state.steps, step] : state.steps.map((candidate, at) => (at === index ? step : candidate));
  useBrowserRecordingStore.setState({
    steps,
    stepSeqById: { ...state.stepSeqById, [step.stepId]: seq },
    lastSeq: Math.max(state.lastSeq, seq),
    appliedSeq: Math.max(state.appliedSeq, seq),
    recordingId,
  });
}

function handleStep(event: Extract<BrowserRecordingEvent, { kind: "step" }>): void {
  const state = useBrowserRecordingStore.getState();
  if (event.seq <= state.appliedSeq) return;
  if (event.seq > state.appliedSeq + 1) {
    bufferedEvents.push(event);
    void resync();
    return;
  }
  applyStep(event.seq, event.step, event.recordingId);
}

interface MergedSteps {
  steps: RecordedBrowserStep[];
  stepSeqById: Record<string, number>;
  lastSeq: number;
  appliedSeq: number;
}

function freshResumedSteps(resumed: readonly SequencedRecordedStep[], resumeLastSeq: number): MergedSteps {
  const steps: RecordedBrowserStep[] = [];
  const stepSeqById: Record<string, number> = {};
  let lastSeq = resumeLastSeq;
  for (const entry of resumed) {
    const index = steps.findIndex((step) => step.stepId === entry.step.stepId);
    if (index === -1) steps.push(entry.step);
    else steps[index] = entry.step;
    const previous = stepSeqById[entry.step.stepId] ?? 0;
    if (entry.seq > previous) stepSeqById[entry.step.stepId] = entry.seq;
    if (entry.seq > lastSeq) lastSeq = entry.seq;
  }
  return { steps, stepSeqById, lastSeq, appliedSeq: lastSeq };
}

function mergeSameResumedSteps(
  state: BrowserRecordingState,
  resumed: readonly SequencedRecordedStep[],
  resumeLastSeq: number,
): MergedSteps {
  const steps = [...state.steps];
  const stepSeqById: Record<string, number> = { ...state.stepSeqById };
  let lastSeq = Math.max(state.lastSeq, resumeLastSeq);
  let appliedSeq = Math.max(state.appliedSeq, resumeLastSeq);
  for (const entry of resumed) {
    const index = steps.findIndex((step) => step.stepId === entry.step.stepId);
    const previousSeq = stepSeqById[entry.step.stepId] ?? 0;
    if (index === -1) {
      steps.push(entry.step);
    } else if (entry.seq > previousSeq) {
      const existing = steps[index];
      if (existing !== undefined && !sameStep(existing, entry.step)) steps[index] = entry.step;
    }
    if (entry.seq > previousSeq) stepSeqById[entry.step.stepId] = entry.seq;
    lastSeq = Math.max(lastSeq, entry.seq);
    appliedSeq = Math.max(appliedSeq, entry.seq);
  }
  return { steps, stepSeqById, lastSeq, appliedSeq };
}

function mergeResumedSteps(
  state: BrowserRecordingState,
  resumed: readonly SequencedRecordedStep[],
  resumeLastSeq: number,
  sameRecording: boolean,
): MergedSteps {
  return sameRecording
    ? mergeSameResumedSteps(state, resumed, resumeLastSeq)
    : freshResumedSteps(resumed, resumeLastSeq);
}

function resumedPhase(active: boolean, operation: BrowserRecordingStatus["operation"]): RecordingPhase {
  if (!active) return "idle";
  return operation === "repick" ? "picking" : "recording";
}

function seedFirstSeqsFromState(state: BrowserRecordingState): void {
  for (const step of state.steps) {
    const seq = state.stepSeqById[step.stepId];
    if (seq !== undefined) firstSeqByStep.set(step.stepId, seq);
  }
}

function initializeResumedFirstSeqs(
  status: BrowserRecordingStatus,
  state: BrowserRecordingState,
  resumed: readonly SequencedRecordedStep[],
  acknowledgedStepIds: readonly string[],
  sameRecording: boolean,
): void {
  const reset = !sameRecording || firstSeqRecordingId !== status.recordingId;
  if (reset) {
    resetFirstSeq();
    firstSeqRecordingId = status.recordingId;
    if (sameRecording) seedFirstSeqsFromState(state);
  }
  const acknowledged = new Set(acknowledgedStepIds);
  for (const entry of resumed) {
    const stepId = entry.step.stepId;
    if (!firstSeqByStep.has(stepId)) {
      firstSeqByStep.set(stepId, acknowledged.has(stepId) ? 0 : entry.seq);
    }
  }
}

interface ResumeOwner {
  readonly sameRecording: boolean;
  readonly localClaimed: boolean;
}

function localClaimedResume(state: BrowserRecordingState, status: BrowserRecordingStatus): boolean {
  return (
    state.recordingId === null &&
    state.workflowId === status.workflowId &&
    (state.phase === "starting" || state.phase === "replaying") &&
    compatibleOperations(state.operation, status.operation) &&
    (state.workspaceId === null || state.workspaceId === status.workspaceId)
  );
}

function resumeOwner(state: BrowserRecordingState, status: BrowserRecordingStatus, onlyIfIdle: boolean): ResumeOwner | null {
  if (onlyIfIdle && state.phase !== "idle") return null;
  const sameRecording = state.recordingId === status.recordingId && state.workflowId === status.workflowId;
  if (sameRecording) return { sameRecording: true, localClaimed: false };
  if (localClaimedResume(state, status)) return { sameRecording: false, localClaimed: true };
  if (state.phase !== "idle") return null;
  if (state.lastSeq > state.ackedSeq || state.appliedSeq < state.lastSeq) return null;
  return { sameRecording: false, localClaimed: false };
}

function resumePlacementFields(
  state: BrowserRecordingState,
  status: BrowserRecordingStatus,
  owner: ResumeOwner,
): BrowserRecordingPatch {
  const local = owner.sameRecording || owner.localClaimed;
  return {
    anchorId: local ? state.anchorId : initialAnchor(status),
    frameId: local ? state.frameId : null,
    frameLabel: local ? state.frameLabel : "Recording",
    rerecordScope: initialScope(status, local ? state.rerecordScope : null),
    browser: statusBrowser(status),
  };
}

function resumeStepState(
  state: BrowserRecordingState,
  merged: MergedSteps,
  owner: ResumeOwner,
): BrowserRecordingPatch {
  if (!owner.sameRecording) {
    return {
      placedSteps: [],
      placedSeq: 0,
      picked: null,
      ackedSeq: owner.localClaimed ? state.ackedSeq : 0,
    };
  }
  return {
    placedSteps: state.placedSteps,
    placedSeq: placedSequence({ steps: merged.steps, stepSeqById: merged.stepSeqById }, state.placedSteps),
    picked: state.picked,
    ackedSeq: state.ackedSeq,
  };
}

function resumeLifecycleFields(
  state: BrowserRecordingState,
  status: BrowserRecordingStatus,
  owner: ResumeOwner,
  active: boolean,
): BrowserRecordingPatch {
  const local = owner.sameRecording || owner.localClaimed;
  const terminal = owner.sameRecording && state.phase === "idle";
  return {
    phase: resumedPhase(active && !terminal, status.operation),
    stopping: active && local && !terminal ? state.stopping : false,
    operation: status.operation,
    workspaceId: status.workspaceId,
    nodeId: status.nodeId ?? (local ? state.nodeId : null),
    workflowId: status.workflowId,
    recordingId: status.recordingId,
    ...resumePlacementFields(state, status, owner),
  };
}

/** Merge a resume snapshot by step id, keeping first-arrival order and placing new steps after existing ones. */
function applyResume(resume: BrowserRecordingResume, onlyIfIdle: boolean): void {
  const { status, active, steps: resumed, lastSeq, acknowledgedStepIds: resumedAcknowledged } = resume;
  if (discardedScopes.has(scopeKey(status.workspaceId, status.workflowId))) return;
  const state = useBrowserRecordingStore.getState();
  const owner = resumeOwner(state, status, onlyIfIdle);
  if (owner === null) return;
  const merged = mergeResumedSteps(state, resumed, lastSeq, owner.sameRecording);
  const acknowledgedStepIds = owner.sameRecording
    ? appendUnique(state.acknowledgedStepIds, resumedAcknowledged)
    : [...resumedAcknowledged];
  initializeResumedFirstSeqs(status, state, resumed, resumedAcknowledged, owner.sameRecording);
  useBrowserRecordingStore.setState({
    ...resumeLifecycleFields(state, status, owner, active),
    acknowledgedStepIds,
    ...merged,
    ...resumeStepState(state, merged, owner),
  });
}

/**
 * One resync attempt: ask main and apply a current snapshot. Null when a
 * newer operation superseded this attempt; otherwise whether a gap remains.
 */
async function resyncPass(onlyIfIdle: boolean, generation: number): Promise<boolean | null> {
  let resume: BrowserRecordingResume | null = null;
  try {
    resume = await browser.recordingStatus();
  } catch {
    resume = null;
  }
  if (generation !== syncGeneration) return null;
  if (resume !== null) applyResume(resume, onlyIfIdle);
  if (generation !== syncGeneration) return null;
  drainBuffered();
  arrivalsSinceDrain = false;
  if (generation !== syncGeneration) return null;
  return hasUnresolvedGap(useBrowserRecordingStore.getState());
}

/** Ask main for the latest snapshot, then apply the events that arrived while it was in flight. */
function resync(onlyIfIdle = false): Promise<void> {
  if (inFlightResync !== null) return inFlightResync;
  const generation = syncGeneration;
  arrivalsSinceDrain = false;
  useBrowserRecordingStore.setState({ resyncPending: true });
  let task: Promise<void> | null = null;
  const run = async (): Promise<void> => {
    try {
      for (let attempt = 0; attempt < MAX_RESYNC_ATTEMPTS; attempt++) {
        const remaining = await resyncPass(onlyIfIdle, generation);
        if (generation !== syncGeneration || remaining !== true) break;
      }
    } finally {
      const hadNewArrivals = arrivalsSinceDrain;
      arrivalsSinceDrain = false;
      finalizeResync(task, generation, onlyIfIdle, hadNewArrivals);
    }
  };
  task = run();
  inFlightResync = task;
  return task;
}

function finalizeResync(
  task: Promise<void> | null,
  generation: number,
  onlyIfIdle: boolean,
  hadNewArrivals: boolean,
): void {
  if (generation !== syncGeneration) {
    if (inFlightResync === task) inFlightResync = null;
    if (bufferedEvents.length > 0) drainBuffered();
    return;
  }
  if (bufferedEvents.length > 0) drainBuffered();
  if (inFlightResync === task) inFlightResync = null;
  const unresolved = hasUnresolvedGap(useBrowserRecordingStore.getState());
  useBrowserRecordingStore.setState({ resyncPending: unresolved });
  if (hadNewArrivals && unresolved) void resync(onlyIfIdle);
}

/**
 * Listen to main once for the life of the renderer, and pick up a recording
 * that was already running when the renderer (re)loaded, so Stop still works.
 */
export function subscribeToRecording(): void {
  if (subscribed) return;
  subscribed = true;
  browser.onRecording(receive);
  void resync(true);
}
