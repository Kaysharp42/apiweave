import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { subscribeToRecording, useBrowserRecordingStore } from "../stores/BrowserRecordingStore";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useTabStore from "../stores/TabStore";
import { isWorkflowUnsaved } from "../stores/PendingEditsStore";
import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { UseBrowserRecordingParams } from "../types/UseBrowserRecordingParams";
import type { UseBrowserRecordingResult } from "../types/UseBrowserRecordingResult";
import { isFrameNode } from "../utils/canvasGroups";
import { resolveInheritedVariables } from "../utils/environmentInheritance";
import { isRecordControlDisabled, recordingControlView } from "../utils/recordingControl";
import { pendingRecordedSteps, planRecordingPlacement } from "../utils/recordingPlacement";
import { browser } from "../utils/apiweaveClient";

const MISSING_ANCHOR_WARNING = "Select a step or add a Start node before recording.";
const PLACEMENT_CONFLICT_WARNING =
  "The workflow changed while recording, so the new steps were not placed. Restore the workflow this recording needs and retry, or discard the recording.";

let placementToastSequence = 0;

/** One ack in flight at a time; a newer placement waits for the next trigger. */
let ackInFlight: { readonly recordingId: string; readonly seq: number } | null = null;

interface AckTarget {
  readonly recordingId: string;
  readonly seq: number;
}

function ackableRecordingId(
  state: ReturnType<typeof useBrowserRecordingStore.getState>,
  workflowId: string,
  isHydrated: boolean,
): string | null {
  if (!isHydrated) return null;
  if (state.recordingId === null) return null;
  if (state.workflowId !== workflowId) return null;
  if (state.placedSeq <= state.ackedSeq) return null;
  if (ackInFlight !== null) return null;
  return state.recordingId;
}

function hasSavedWorkflow(workflowId: string): boolean {
  return useTabStore.getState().tabs.find((tab) => tab.id === workflowId)?.workflow !== undefined;
}

/** The sequence number that may be acknowledged now, if any. */
function ackTarget(workflowId: string, isHydrated: boolean): AckTarget | null {
  const state = useBrowserRecordingStore.getState();
  const recordingId = ackableRecordingId(state, workflowId, isHydrated);
  if (recordingId === null) return null;
  if (!hasSavedWorkflow(workflowId)) return null;
  if (isWorkflowUnsaved(workflowId) !== false) return null;
  return { recordingId, seq: state.placedSeq };
}

/** Record an acknowledged sequence number; true when a newer placement still needs an ack. */
function recordAck(target: AckTarget): boolean {
  const current = useBrowserRecordingStore.getState();
  if (current.recordingId !== target.recordingId || target.seq <= current.ackedSeq) return false;
  current.setAcked(target.seq);
  return current.placedSeq > target.seq;
}

/**
 * Tell main every placed step up to `placedSeq` is in the workflow's saved
 * copy. Nothing is acked while its canvas has unsaved edits or is not
 * registered. Failure is ignored; the next placement or saved revision retries.
 */
async function tryAck(workflowId: string, isHydrated: boolean): Promise<void> {
  const target = ackTarget(workflowId, isHydrated);
  if (target === null) return;
  ackInFlight = target;
  let advanced = false;
  try {
    await browser.ackRecording(target);
    advanced = recordAck(target);
  } catch {
    // Ignored: the next placement or saved revision retries.
  } finally {
    ackInFlight = null;
  }
  if (advanced) void tryAck(workflowId, isHydrated);
}

/** The selected non-frame node when exactly one is selected, else Start; null when Start is missing. */
function anchorFor(nodes: readonly CanvasNode[]): string | null {
  const selected = nodes.filter((node) => node.selected === true && !isFrameNode(node));
  if (selected.length === 1 && selected[0] !== undefined) return selected[0].id;
  return nodes.find((node) => node.type === "start")?.id ?? null;
}

const recordingLabel = (): string =>
  `Recording ${new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;

/** True when the canvas was re-hydrated or replaced since the last placement pass. */
function placementWasReset(lastResetKeyRef: { current: number | null }, resetKey: number): boolean {
  if (lastResetKeyRef.current === null) {
    lastResetKeyRef.current = resetKey;
    return false;
  }
  if (lastResetKeyRef.current === resetKey) return false;
  lastResetKeyRef.current = resetKey;
  return true;
}

interface ActivePlacementToast {
  readonly id: string;
  readonly recordingId: string;
  readonly workflowId: string | undefined;
  readonly workspaceId: string | null;
}

interface PlacementSnapshot {
  readonly recordingId: string;
  readonly workflowId: string | undefined;
  readonly workspaceId: string | null;
  readonly operation: BrowserRecordingStatus["operation"];
  readonly nodeId: string | null;
  readonly anchorId: string | null;
  readonly frameId: string | null;
  readonly rerecordScope: BrowserRerecordScope | null;
  readonly steps: readonly RecordedBrowserStep[];
  readonly placedSteps: readonly RecordedBrowserStep[];
  readonly acknowledgedStepIds: readonly string[];
  readonly resyncPending: boolean;
  readonly resetKey: number;
  readonly nodes: CanvasNode[];
  readonly edges: CanvasEdge[];
  readonly nodeItems: readonly CanvasNode[];
  readonly edgeItems: readonly CanvasEdge[];
}

type BrowserRecordingState = ReturnType<typeof useBrowserRecordingStore.getState>;

function sameRecordingOwner(current: BrowserRecordingState, snapshot: PlacementSnapshot): boolean {
  return (
    current.recordingId === snapshot.recordingId &&
    current.workflowId === snapshot.workflowId &&
    current.workspaceId === snapshot.workspaceId
  );
}

function samePlacementIntent(current: BrowserRecordingState, snapshot: PlacementSnapshot): boolean {
  const pairs: ReadonlyArray<readonly [unknown, unknown]> = [
    [current.operation, snapshot.operation],
    [current.nodeId, snapshot.nodeId],
    [current.anchorId, snapshot.anchorId],
    [current.frameId, snapshot.frameId],
    [current.rerecordScope, snapshot.rerecordScope],
  ];
  return pairs.every(([left, right]) => left === right);
}

function samePendingInputs(current: BrowserRecordingState, snapshot: PlacementSnapshot): boolean {
  return (
    current.steps === snapshot.steps &&
    current.placedSteps === snapshot.placedSteps &&
    current.acknowledgedStepIds === snapshot.acknowledgedStepIds &&
    current.resyncPending === snapshot.resyncPending
  );
}

function sameItems<T>(current: readonly T[], expected: readonly T[]): boolean {
  return current.length === expected.length && current.every((item, index) => item === expected[index]);
}

function graphInputsAreCurrent(
  snapshot: PlacementSnapshot,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
): boolean {
  return (
    nodes === snapshot.nodes &&
    edges === snapshot.edges &&
    sameItems(nodes, snapshot.nodeItems) &&
    sameItems(edges, snapshot.edgeItems)
  );
}

/**
 * Put the recording's steps on this canvas as they arrive, when it is the
 * workflow being recorded. Placement is planned fully before one edit through
 * `setNodes`/`setEdges`, so auto-save persists the steps and undo takes them
 * back. A changed graph is a conflict that changes nothing and keeps pending
 * steps until the user restores the graph or explicitly discards.
 */
function usePlaceRecordedSteps(
  workflowId: string | undefined,
  isThisWorkflow: boolean,
  resetKey: number,
  params: UseBrowserRecordingParams,
): void {
  const { isHydrated, nodesRef, edgesRef, setNodes, setEdges } = params;
  const workspaceIdProp = params.workspaceId;
  // Both fields are compared by identity: the recording's id is a primitive and
  // `steps` is replaced on every edit, so this re-renders exactly when the two
  // separate subscriptions did.
  const { recordingId, steps, placedSteps, lastSeq, resyncPending, acknowledgedStepIds } = useBrowserRecordingStore(
    useShallow((state) => ({
      recordingId: state.recordingId,
      steps: state.steps,
      placedSteps: state.placedSteps,
      lastSeq: state.lastSeq,
      resyncPending: state.resyncPending,
      acknowledgedStepIds: state.acknowledgedStepIds,
    })),
  );
  const lastResetKeyRef = useRef<number | null>(null);
  const placementRunRef = useRef(0);
  const activeToastRef = useRef<ActivePlacementToast | null>(null);
  const [placementAttempt, setPlacementAttempt] = useState(0);
  const latestResetKeyRef = useRef(resetKey);
  latestResetKeyRef.current = resetKey;
  const latestWorkflowIdRef = useRef(workflowId);
  latestWorkflowIdRef.current = workflowId;
  const latestIsHydratedRef = useRef(isHydrated);
  latestIsHydratedRef.current = isHydrated;
  const latestIsThisWorkflowRef = useRef(isThisWorkflow);
  latestIsThisWorkflowRef.current = isThisWorkflow;
  const dismissConflictToast = useCallback((): void => {
    const activeToast = activeToastRef.current;
    if (activeToast === null) return;
    activeToastRef.current = null;
    toast.dismiss(activeToast.id);
  }, []);

  useEffect(() => () => dismissConflictToast(), [dismissConflictToast]);

  useEffect(() => {
    if (!isHydrated || !isThisWorkflow || recordingId === null) {
      dismissConflictToast();
      return;
    }
    if (placementWasReset(lastResetKeyRef, resetKey)) useBrowserRecordingStore.getState().resetPlacement();
    const store = useBrowserRecordingStore.getState();
    const activeToast = activeToastRef.current;
    if (
      activeToast !== null &&
      (activeToast.recordingId !== recordingId ||
        activeToast.workflowId !== workflowId ||
        activeToast.workspaceId !== store.workspaceId)
    ) {
      dismissConflictToast();
    }
    const pending = pendingRecordedSteps(steps, store.placedSteps);
    if (pending.length === 0) {
      dismissConflictToast();
      if (workflowId !== undefined) void tryAck(workflowId, isHydrated);
      return;
    }

    const nodes = nodesRef.current;
    const edges = edgesRef.current;
    const snapshot: PlacementSnapshot = {
      recordingId,
      workflowId,
      workspaceId: store.workspaceId,
      operation: store.operation,
      nodeId: store.nodeId,
      anchorId: store.anchorId,
      frameId: store.frameId,
      rerecordScope: store.rerecordScope,
      steps: store.steps,
      placedSteps: store.placedSteps,
      acknowledgedStepIds: store.acknowledgedStepIds,
      resyncPending: store.resyncPending,
      resetKey,
      nodes,
      edges,
      nodeItems: [...nodes],
      edgeItems: [...edges],
    };
    const run = ++placementRunRef.current;
    let active = true;
    const placementInputsAreCurrent = (): boolean => {
      if (!active || run !== placementRunRef.current) return false;
      if (latestResetKeyRef.current !== snapshot.resetKey) return false;
      if (!latestIsHydratedRef.current || !latestIsThisWorkflowRef.current) return false;
      if (latestWorkflowIdRef.current !== snapshot.workflowId) return false;
      const current = useBrowserRecordingStore.getState();
      return (
        sameRecordingOwner(current, snapshot) &&
        samePlacementIntent(current, snapshot) &&
        samePendingInputs(current, snapshot)
      );
    };
    const isCurrent = (): boolean =>
      placementInputsAreCurrent() &&
      graphInputsAreCurrent(snapshot, nodesRef.current, edgesRef.current);
    const rerunAfterGraphChange = (): void => {
      if (!placementInputsAreCurrent()) return;
      if (graphInputsAreCurrent(snapshot, nodesRef.current, edgesRef.current)) return;
      setPlacementAttempt((attempt) => attempt + 1);
    };
    const canActOnToast = (toastId: string, owner: PlacementSnapshot): boolean => {
      if (activeToastRef.current?.id !== toastId) return false;
      if (!latestIsHydratedRef.current || !latestIsThisWorkflowRef.current) return false;
      if (latestWorkflowIdRef.current !== owner.workflowId) return false;
      return sameRecordingOwner(useBrowserRecordingStore.getState(), owner);
    };
    const discardConflict = (toastId: string, owner: PlacementSnapshot): void => {
      if (!canActOnToast(toastId, owner)) return;
      const discardWorkspaceId = owner.workspaceId ?? workspaceIdProp ?? null;
      if (discardWorkspaceId === null || owner.workflowId === undefined) return;
      const discarding = useBrowserRecordingStore.getState().discardFor(discardWorkspaceId, owner.workflowId);
      const activeToastNow = activeToastRef.current;
      if (activeToastNow !== null && activeToastNow.id === toastId) {
        activeToastRef.current = null;
        toast.dismiss(toastId);
      }
      void discarding;
    };
    const reportConflict = (): void => {
      const activeToastNow = activeToastRef.current;
      if (
        activeToastNow !== null &&
        activeToastNow.recordingId === snapshot.recordingId &&
        activeToastNow.workflowId === snapshot.workflowId &&
        activeToastNow.workspaceId === snapshot.workspaceId
      ) {
        return;
      }
      if (activeToastNow !== null) dismissConflictToast();
      const id = `browser-recording-placement-${snapshot.recordingId}-${++placementToastSequence}`;
      activeToastRef.current = {
        id,
        recordingId: snapshot.recordingId,
        workflowId: snapshot.workflowId,
        workspaceId: snapshot.workspaceId,
      };
      const retry = (event: { preventDefault(): void }): void => {
        event.preventDefault();
        if (!canActOnToast(id, snapshot)) return;
        setPlacementAttempt((attempt) => attempt + 1);
      };
      const discardButton = createElement(
        "button",
        {
          type: "button",
          "data-button": true,
          "data-cancel": true,
          onClick: () => discardConflict(id, snapshot),
        },
        "Discard",
      );
      toast.warning(PLACEMENT_CONFLICT_WARNING, {
        id,
        duration: Infinity,
        dismissible: false,
        closeButton: false,
        action: { label: "Retry", onClick: retry },
        cancel: discardButton,
      });
    };

    void (async () => {
      let plan: Awaited<ReturnType<typeof planRecordingPlacement>>;
      try {
        plan = await planRecordingPlacement({
          graph: { nodes, edges },
          recordingId: snapshot.recordingId,
          operation: snapshot.operation,
          nodeId: snapshot.nodeId,
          anchorId: snapshot.anchorId,
          frameId: snapshot.frameId,
          rerecordScope: snapshot.rerecordScope,
          frameLabel: store.frameLabel,
          steps: snapshot.steps,
          placedSteps: snapshot.placedSteps,
          acknowledgedStepIds: snapshot.acknowledgedStepIds,
        });
      } catch {
        if (isCurrent()) reportConflict();
        else rerunAfterGraphChange();
        return;
      }
      if (!isCurrent()) {
        rerunAfterGraphChange();
        return;
      }
      if (plan.kind === "conflict") {
        reportConflict();
        return;
      }
      if (plan.changed) {
        // A save reads the refs: set them first, so Ctrl+S right after a step keeps it.
        nodesRef.current = plan.graph.nodes;
        edgesRef.current = plan.graph.edges;
        setNodes(plan.graph.nodes);
        setEdges(plan.graph.edges);
      }
      if (plan.derived !== null) {
        useBrowserRecordingStore.getState().setAnchor(plan.derived.anchorId, plan.derived.frameId);
      }
      useBrowserRecordingStore.getState().setPlaced(plan.placed);
      dismissConflictToast();
      if (workflowId !== undefined) void tryAck(workflowId, isHydrated);
    })();

    return () => {
      active = false;
      if (placementRunRef.current === run) placementRunRef.current += 1;
    };
  }, [
    acknowledgedStepIds,
    dismissConflictToast,
    edgesRef,
    isHydrated,
    isThisWorkflow,
    lastSeq,
    nodesRef,
    placedSteps,
    placementAttempt,
    recordingId,
    resetKey,
    resyncPending,
    setEdges,
    setNodes,
    steps,
    workflowId,
    workspaceIdProp,
  ]);
}

/**
 * Recording a page into this workflow: the Record control's state, the start
 * dialog, and placing each step on the canvas as it arrives.
 */
export function useBrowserRecording(params: UseBrowserRecordingParams): UseBrowserRecordingResult {
  const { workflowId, workspaceId, environmentId, isHydrated, isRunning, nodesRef, resetKey = 0 } = params;
  // One selector rather than four. `useShallow` compares the four primitive
  // fields, so the object changes identity exactly when one of them does —
  // the same re-renders the four subscriptions produced, in one hook call.
  const { phase, stopping, recordingWorkflowId, stepCount } = useBrowserRecordingStore(
    useShallow((state) => ({
      phase: state.phase,
      stopping: state.stopping,
      recordingWorkflowId: state.workflowId,
      stepCount: state.steps.length,
    })),
  );
  const environments = useEnvironmentStore((state) => state.environments);
  const savedRev = useTabStore((state) => state.tabs.find((tab) => tab.id === workflowId)?.workflow?.rev);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => subscribeToRecording(), []);

  const isThisWorkflow = workflowId !== undefined && recordingWorkflowId === workflowId;
  usePlaceRecordedSteps(workflowId, isThisWorkflow, resetKey, params);

  useEffect(() => {
    if (!isHydrated || workflowId === undefined || savedRev === undefined) return;
    void tryAck(workflowId, isHydrated);
  }, [isHydrated, savedRev, workflowId]);

  const defaultUrl = useMemo(() => {
    const chain = resolveInheritedVariables(environmentId, environments);
    return chain.some((link) => link.variables["BASE_URL"] !== undefined) ? "{{env.BASE_URL}}/" : "https://";
  }, [environmentId, environments]);

  const onStart = useCallback(
    (startUrl: string) => {
      if (workflowId === undefined || workspaceId === undefined) return;
      const anchorId = anchorFor(nodesRef.current);
      if (anchorId === null) {
        toast.warning(MISSING_ANCHOR_WARNING);
        return;
      }
      void useBrowserRecordingStore
        .getState()
        .start(
          { workspaceId, workflowId, environmentId, startUrl, anchorId },
          recordingLabel(),
        );
    },
    [environmentId, nodesRef, workflowId, workspaceId],
  );

  return {
    control: {
      ...recordingControlView(phase, isThisWorkflow, stopping, stepCount),
      disabled: isRecordControlDisabled(isRunning, isHydrated, workflowId, workspaceId),
      onRecord: () => setDialogOpen(true),
      onStop: () => void useBrowserRecordingStore.getState().stop(),
    },
    dialog: { open: dialogOpen, defaultUrl, onClose: () => setDialogOpen(false), onStart },
  };
}
