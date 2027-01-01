import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  type MutableRefObject,
} from "react";
import { toast } from "sonner";
import type { Edge, Node } from "@xyflow/react";
import {
  apiweave,
  onRunProgress,
  onRunStarted,
  IpcError,
} from "../utils/apiweaveClient";
import type { RunProgressEvent } from "@shared/types/RunProgressEvent";
import type { RunIteration } from "@shared/types/RunIteration";
import type { RunResumeRequest } from "@shared/types/RunResumeRequest";
import {
  MAX_ITERATION_DATA_BYTES,
  parseIterationData,
  type IterationRow,
} from "@shared/iteration-data/iterationData";
import { analyzeWorkflowGraph } from "@shared/analysis/workflow_graph_analyzer";
import type { WorkflowGraphInput } from "@shared/types/WorkflowGraphInput";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { WorkflowDiagnostic } from "@shared/types/WorkflowDiagnostic";
import type { WorkflowEdge } from "@shared/types/WorkflowEdge";
import type { WorkflowNode } from "@shared/types/WorkflowNode";
import useRunChoreography from "./useRunChoreography";
import useRunStatusStore from "../stores/RunStatusStore";
import useTabStore from "../stores/TabStore";
import { rememberCompared } from "../utils/comparedConfig";
import type { PacedEvent } from "../utils/runChoreography";
import type { RunCameraHandle } from "../types/RunCameraHandle";
import type { RunResult } from "../types/RunResult";
import type { LoadRunRequest } from "../types/LoadRunRequest";
import { downloadReport } from "../utils/downloadFile";
import useMissingRunInputsStore from "../stores/MissingRunInputsStore";
import useLeftOutStepsStore from "../stores/LeftOutStepsStore";
import { connectLeftOut, leftOutSteps } from "@shared/analysis/left_out_steps";
import { refusedRunInputs, workflowRefusal } from "../utils/refusedRunInputs";
import { runBlockedMessages } from "../utils/runBlockedMessages";
import { dropQueuedToasts, queueToast } from "../utils/toastQueue";

/** The canvas renders nodes by `executionStatus` in {running, success, error,
 * warning, skipped} (see `BaseNode`'s statusConfig). Normalise both vocabularies
 * onto that: the runner stream speaks passed/failed, historical `runs.get`
 * results speak success/error — everything else, `skipped` included, passes
 * through unchanged and is rendered as itself. */
function canvasStatus(status: string): string {
  if (status === "passed") return "success";
  if (status === "failed") return "error";
  return status;
}

/** Wall-clock duration from the run's two timestamps, for the status bar. */
function runDurationMs(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
): number | null {
  if (!startedAt || !completedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? end - start
    : null;
}

interface NodeStatusUpdate {
  status: string;
  result?: unknown;
}

interface NodeStatuses {
  [nodeId: string]: NodeStatusUpdate;
}

// ponytail: closed whitelist (error/message/statusCode only) — intentional tiny failure summary for the streamed node.completed event. If the runner starts emitting more fields here, expand this; live-finish path uses resultFromRunResult (full data).
function resultFromStatusEntry(entry: unknown): unknown | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const data = entry as Record<string, unknown>;
  const error = typeof data.error === "string" ? data.error : undefined;
  const message = typeof data.message === "string" ? data.message : undefined;
  const statusCode =
    typeof data.statusCode === "number" ? data.statusCode : undefined;
  if (!error && !message && statusCode === undefined) return undefined;

  return {
    ...(error ? { error } : {}),
    ...(message ? { message } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
  };
}

function resultFromRunResult(result: unknown): unknown {
  if (typeof result !== "object" || result === null) return result;
  const data = result as Record<string, unknown>;
  const response =
    typeof data.response === "object" && data.response !== null
      ? (data.response as Record<string, unknown>)
      : undefined;
  const statusCode =
    typeof response?.statusCode === "number"
      ? response.statusCode
      : typeof response?.status === "number"
        ? response.status
        : undefined;

  return {
    ...data,
    ...(response ?? {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
  };
}

/** Paint a finished run's per-node results onto `statuses`, in place. Shared by
 * the live-finish hydration path and by opening a historical run — both read
 * the same `Run.results` shape and attach `resolvedSecrets` the same way. */
function applyRunResults(
  statuses: NodeStatuses,
  results: readonly RunResult[],
  resolvedSecrets:
    | readonly {
        readonly name: string;
        readonly scopeType: "environment" | "workspace" | null;
        readonly resolved: boolean;
      }[]
    | undefined,
): void {
  for (const result of results) {
    statuses[result.nodeId] = {
      status: result.status,
      result: {
        ...(resultFromRunResult(result) as Record<string, unknown>),
        ...(resolvedSecrets && resolvedSecrets.length > 0
          ? { resolvedSecrets }
          : {}),
      },
    };
  }
}

/** Read a finished run's per-node statuses into `statuses`, in place.
 *
 * `nodeStatuses` is the wider of the two records a run carries: every node the
 * runner touched appears in it, including the ones that execute nothing and so
 * never produce a `RunResult` — `start` and `end`. Reading only `results` is
 * what used to leave the terminal nodes grey on a run that plainly reached
 * them. `applyRunResults` runs after this and overwrites with the detail. */
function applyRunNodeStatuses(
  statuses: NodeStatuses,
  nodeStatuses: Readonly<Record<string, unknown>> | undefined,
): void {
  for (const [nodeId, entry] of Object.entries(nodeStatuses ?? {})) {
    if (typeof entry === "string") {
      statuses[nodeId] = { status: entry };
      continue;
    }
    if (typeof entry === "object" && entry !== null) {
      const status = (entry as Record<string, unknown>).status;
      if (typeof status === "string") {
        statuses[nodeId] = { status, result: resultFromStatusEntry(entry) };
      }
    }
  }
}

function storedRunComparedConfig(
  workflowId: string,
  run: { readonly workflowRev?: number | null },
): ((node: Node) => unknown) | undefined {
  const tab = useTabStore
    .getState()
    .tabs.find((candidate) => candidate.id === workflowId);
  if (tab === undefined || tab.isDirty || tab.draft !== undefined) {
    return undefined;
  }
  if (run.workflowRev == null || tab.workflow?.rev !== run.workflowRev) {
    return undefined;
  }
  return (node) => (node.data as Record<string, unknown> | undefined)?.config;
}

function selectiveNodeUpdate(
  currentNodes: Node[],
  nodeStatuses: NodeStatuses,
  comparedConfigFor?: (node: Node) => unknown,
): Node[] {
  return currentNodes.map((node) => {
    const update = nodeStatuses[node.id];
    if (!update) return node;

    const mapped = canvasStatus(update.status);
    const data = node.data as Record<string, unknown>;
    if (
      data?.executionStatus === mapped &&
      (update.result === undefined || data?.executionResult === update.result)
    ) {
      return node;
    }

    if (update.result !== undefined && comparedConfigFor !== undefined) {
      const config = comparedConfigFor(node);
      if (config !== undefined) rememberCompared(update.result, config);
    }

    return {
      ...node,
      data: {
        ...data,
        executionStatus: mapped,
        ...(update.result !== undefined
          ? { executionResult: update.result }
          : {}),
        executionTimestamp: Date.now(),
      },
    };
  });
}

/**
 * Build the analyzer's input shape from the live canvas nodes/edges, so the
 * run gate runs the *same* diagnosis as `workflow_diagnose` rather than a
 * reimplementation that drifts. The analyzer only reads `nodeId`, `type`,
 * `label` and `config` from a node, and `edgeId`/`source`/`target`/
 * `sourceHandle` from an edge — the ReactFlow values map directly without a
 * Zod parse, so a malformed node is what the analyzer reports (not what
 * throws here).
 */
function buildAnalyzerGraphInput(
  workflowId: string | undefined,
  canvasNodes: readonly Node[],
  canvasEdges: readonly {
    id?: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  }[],
  browser: WorkflowBrowserSettings,
  workflowName?: string,
): WorkflowGraphInput {
  const nodes = canvasNodes.map((node) => {
    const data = (node.data ?? {}) as Record<string, unknown>;
    const built: WorkflowNode = {
      nodeId: node.id,
      type: (node.type ?? "http-request") as WorkflowNode["type"],
      position: node.position ?? { x: 0, y: 0 },
      ...(node.data && typeof data.label === "string"
        ? { label: data.label }
        : {}),
      ...(data.config !== undefined ? { config: data.config } : {}),
    } as WorkflowNode;
    return built;
  });

  const edges = canvasEdges.map((edge) => {
    const built: WorkflowEdge = {
      edgeId: edge.id ?? `${edge.source}->${edge.target}`,
      source: edge.source,
      target: edge.target,
      sourceHandle: (edge.sourceHandle ?? null) as WorkflowEdge["sourceHandle"],
      targetHandle: (edge.targetHandle ?? null) as WorkflowEdge["targetHandle"],
    } as WorkflowEdge;
    return built;
  });

  return {
    workflowId,
    ...(workflowName !== undefined ? { name: workflowName } : {}),
    browser,
    nodes,
    edges,
  };
}

/**
 * A wired branch whose handle the source node does not have: the run never
 * takes it. Unlike a topology error, this cannot be a half-dragged connection —
 * ReactFlow only offers the sockets a node draws — so it is a graph that looks
 * finished and silently does less than the picture says.
 */
const BRANCH_HANDLE_CODES = new Set([
  "stream_edge_handle_invalid",
  "assertion_branch_handle_invalid",
]);

/** The toast queue's name for the problems that blocked a run. */
const RUN_BLOCKED_TOASTS = "run-blocked";

/**
 * The node a blocking diagnostic should mark. For a branch-handle error the
 * edge itself is the problem, and `nodeIds` is sorted rather than ordered, so
 * its first entry may be the target: read the source off the edge named in
 * `evidence.edgeId`. Every other code marks its first node id as before.
 */
function blockingDiagnosticNodeId(
  diagnostic: WorkflowDiagnostic,
  edgeSources: ReadonlyMap<string, string>,
): string | undefined {
  if (!BRANCH_HANDLE_CODES.has(diagnostic.code)) {
    return diagnostic.nodeIds[0];
  }
  const evidenceEdgeId = diagnostic.evidence["edgeId"];
  const edgeId =
    typeof evidenceEdgeId === "string"
      ? evidenceEdgeId
      : diagnostic.remediation?.edgeId;
  return (
    (edgeId === undefined ? undefined : edgeSources.get(edgeId)) ??
    diagnostic.nodeIds[0]
  );
}

interface FailedNodeOption {
  nodeId: string;
  label: string;
  type: string;
}

interface RunOptions {
  /** Run many iterations in parallel: a load run. */
  load?: LoadRunRequest;
  /** Run once per row: a data-driven run. */
  rows?: readonly IterationRow[];
  /** Rerun part of the workflow — see core/runner/resume.ts. */
  resume?: RunResumeRequest;
  /** Set by "Run anyway": skips only the question about steps left out. */
  allowLeftOut?: boolean;
}

interface UseWorkflowPollingParams {
  workspaceId: string | null;
  workflowId: string | undefined;
  workflowName?: string | undefined;
  browser: WorkflowBrowserSettings;
  nodes: Node[];
  // Topology only, for the playback: which node's traversal has to land before
  // the next one is allowed to light up. Read for the run gate too (the shared
  // analyzer needs `sourceHandle`/`edgeId` to flag missing/invalid branch
  // handles), so this is the full ReactFlow edge subset the gate reads.
  edges: readonly {
    id?: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  }[];
  setNodes: (updater: (nds: Node[]) => Node[]) => void;
  setEdges: (updater: (eds: Edge[]) => Edge[]) => void;
  selectedEnvironment: string | null | undefined;
  /** Brings a step into view, opening its chapter on a map. */
  showStepRef?: MutableRefObject<(nodeId: string) => void>;
  // Latest canvas-save fn, kept in a ref because it's defined after this hook
  // is called in WorkflowCanvas. Awaited before a run so the scheduler loads
  // the current graph, not a copy stale by up to one autosave debounce.
  saveWorkflowRef?: MutableRefObject<
    ((silent: boolean) => Promise<unknown>) | null
  > | null;
  /**
   * Optional run camera. It is told about the run from here rather than from the
   * canvas because the two facts it needs — when a run begins, and when a node
   * actually lights up — are only both visible at this seam: the second one
   * belongs to the playback, not to the runner.
   */
  camera?: RunCameraHandle | null;
}

interface UseWorkflowPollingResult {
  isRunning: boolean;
  currentRunId: string | null;
  /** The iteration on screen when it is one of a data-driven run. */
  currentIteration: RunIteration | null;
  runWorkflow: () => Promise<void>;
  /** Parse a CSV or JSON data file and run the workflow once per row. */
  runWorkflowWithData: (file: File) => Promise<void>;
  /** Run the workflow in parallel and report latency percentiles when it ends. */
  runWorkflowLoad: (request: LoadRunRequest) => Promise<void>;
  cancelRun: () => Promise<void>;
  /** Run from `nodeId` on, reusing `fromRunId`'s results upstream (default: the latest run). */
  runFromNode: (nodeId: string, fromRunId?: string) => void;
  /** Rerun the steps `fromRunId` failed, and what follows them (default: the latest failed run). Resolves the new run's id, or null when the rerun was refused. */
  rerunFailed: (fromRunId?: string) => Promise<string | null>;
  resumeOptions: FailedNodeOption[];
  resumeSourceRunId: string | null;
  isResumeLoading: boolean;
  refreshLatestFailedRun: () => Promise<{
    runId: string | null;
    failedNodes: FailedNodeOption[];
  }>;
  /** Load a recorded run onto the canvas; false when it could not be read or a live run took the canvas first. */
  loadHistoricalRun: (run: { runId: string }) => Promise<boolean>;
  /**
   * True once the mount-time `runs.history` check has finished. A jump waits
   * for it: loading a past run just before this canvas adopts the run already
   * in flight would paint the requested record and then overwrite it.
   */
  hasCheckedInProgressRun: boolean;
}

/**
 * Drives a workflow run and streams its progress into the canvas over the
 * per-run IPC topic (`onRunProgress`) — no HTTP, no `setInterval` polling.
 * Each `node.completed` event repaints one node; the terminal `run.finished`
 * event stops the stream and hydrates per-node results from a single
 * `runs.get`. (Task 20; replaces the old adaptive-poll loop.)
 */
export default function useWorkflowPolling({
  workspaceId,
  workflowId,
  nodes,
  edges,
  setNodes,
  setEdges,
  selectedEnvironment,
  showStepRef,
  saveWorkflowRef,
  camera,
  ...settings
}: UseWorkflowPollingParams): UseWorkflowPollingResult {
  const { workflowName, browser } = settings;
  const [isRunning, setIsRunning] = useState(false);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [currentIteration, setCurrentIteration] = useState<RunIteration | null>(null);
  const currentIterationRef = useRef<RunIteration | null>(null);
  /** Failed iterations of the data-driven run on screen, for its closing summary. */
  const iterationFailuresRef = useRef<{ groupId: string; failed: number } | null>(null);
  const [isResumeLoading, setIsResumeLoading] = useState(false);
  // Flips after the mount-time "is a run already in flight?" lookup settles, so
  // a pending-run jump does not paint a record this canvas is about to adopt
  // over.
  const [hasCheckedInProgressRun, setHasCheckedInProgressRun] =
    useState(false);
  const [latestFailedRun, setLatestFailedRun] = useState<{
    runId: string | null;
    failedNodes: FailedNodeOption[];
  } | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const currentRunIdRef = useRef<string | null>(null);
  // Synchronous guard against double-enqueue from rapid clicks/triggers: set
  // before awaiting runs.create, released once the run has started (or failed).
  const isStartingRef = useRef(false);
  const runConfigsRef = useRef<ReadonlyMap<string, unknown>>(new Map());
  // The "Run anyway" button outlives this render's closure; its second call
  // must still see the current graph and options.
  const executeWorkflowRef = useRef<(options?: RunOptions) => Promise<string | null>>(
    async () => null,
  );
  // The runner is done but the playback may not be. Distinguishes "cancel the
  // run" from "skip the rest of the animation" — see `cancelRun`.
  const runFinishedRef = useRef(false);
  const latestFailedRunRef = useRef<{
    runId: string | null;
    failedNodes: FailedNodeOption[];
  } | null>(null);
  /**
   * The nodes this canvas released itself when the run started — see
   * `executeWorkflow`. Held so the stream's own copy of the same fact, if it
   * ever does arrive, is recognised as a duplicate rather than replayed.
   */
  const entryNodeIdsRef = useRef<ReadonlySet<string>>(new Set());

  // Held in a ref so the camera is never a reason to rebuild `releaseNodeStatus`
  // — it is handed to a live playback timer and to an IPC subscription.
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  // Read for failed-node labels, without making the failed-run lookup depend on every repaint.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const resumeOptions = useMemo(
    () => latestFailedRun?.failedNodes ?? [],
    [latestFailedRun],
  );
  const resumeSourceRunId = useMemo(
    () => latestFailedRun?.runId ?? null,
    [latestFailedRun],
  );

  const stopStream = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  const refreshLatestFailedRun = useCallback(async () => {
    if (!workspaceId || !workflowId) {
      latestFailedRunRef.current = null;
      setLatestFailedRun(null);
      return { runId: null, failedNodes: [] };
    }

    setIsResumeLoading(true);
    try {
      const page = await apiweave.runs.history({
        workspaceId,
        workflowId,
        status: "failed",
        limit: 1,
      });
      const run = page.items[0];
      if (!run) {
        latestFailedRunRef.current = null;
        setLatestFailedRun(null);
        return { runId: null, failedNodes: [] };
      }

      const failedNodes = run.failedNodes.map((nodeId) => {
        const node = nodesRef.current.find((candidate) => candidate.id === nodeId);
        const label = (node?.data as { label?: unknown } | undefined)?.label;
        return {
          nodeId,
          label: typeof label === "string" && label.trim() ? label : nodeId,
          type: node?.type ?? "unknown",
        };
      });

      const nextLatest = { runId: run.runId, failedNodes };
      latestFailedRunRef.current = nextLatest;
      setLatestFailedRun(nextLatest);
      return { runId: run.runId, failedNodes };
    } catch {
      latestFailedRunRef.current = null;
      setLatestFailedRun(null);
      return { runId: null, failedNodes: [] };
    } finally {
      setIsResumeLoading(false);
    }
  }, [workspaceId, workflowId]);

  /** Pull the finished run once and paint per-node request/response detail that
   * the lightweight event stream intentionally omits. */
  const hydrateRunResults = useCallback(
    async (runId: string) => {
      if (!workspaceId) return;
      try {
        const run = await apiweave.runs.get(workspaceId, runId);
        // A second run can start while this one is still in flight — the
        // playback deliberately trails the run, so the gap is wide enough to
        // click Run again inside it. Landing these results on the next run's
        // canvas would repaint it with the previous run's answers.
        if (currentRunIdRef.current !== runId) return;
        if (workflowId) {
          useRunStatusStore
            .getState()
            .setDuration(
              workflowId,
              runId,
              runDurationMs(run.startedAt, run.completedAt),
            );
        }
        const resolvedSecrets = run.resolvedSecrets;
        const statuses: NodeStatuses = {};
        applyRunNodeStatuses(statuses, run.nodeStatuses);
        applyRunResults(statuses, run.results ?? [], resolvedSecrets);
        const stored = workflowId
          ? storedRunComparedConfig(workflowId, run)
          : undefined;
        setNodes((nds) =>
          selectiveNodeUpdate(
            nds,
            statuses,
            (node) => runConfigsRef.current.get(node.id) ?? stored?.(node),
          ),
        );
      } catch {
        // ignore — the canvas keeps the streamed statuses
      }
    },
    [workspaceId, workflowId, setNodes],
  );

  /** One node repaint, on the playback's schedule rather than the runner's. */
  const releaseNodeStatus = useCallback(
    (event: PacedEvent) => {
      setNodes((nds) =>
        selectiveNodeUpdate(
          nds,
          {
            [event.nodeId]: {
              status: event.status,
              ...(event.result !== undefined ? { result: event.result } : {}),
            },
          },
          (node) => runConfigsRef.current.get(node.id),
        ),
      );
      // The camera follows what is on screen, so it is told here and not in
      // `handleEvent`: the runner can report a node running and finished inside
      // one frame, and a camera driven off that would arrive at nodes before
      // they lit up and skip past the ones it paced over.
      cameraRef.current?.onNodeShown(event.nodeId, event.status);
    },
    [setNodes],
  );

  const choreography = useRunChoreography({
    edges,
    release: releaseNodeStatus,
  });

  const handleEvent = useCallback(
    (event: RunProgressEvent) => {
      if (event.kind === "node.status") {
        // The entry point was released locally when the run started, because
        // its real event predates this subscription. On a machine where it does
        // land, it is that same fact arriving late; releasing it a second time
        // would restart the clock on the traversals leaving Start.
        if (entryNodeIdsRef.current.has(event.nodeId)) return;
        // Queued, not applied. The runner reports a 200ms node as running and
        // done inside one frame; the canvas spaces those out so the edge
        // leading into it has somewhere to happen.
        choreography.enqueue({
          nodeId: event.nodeId,
          status: canvasStatus(event.status),
          result: resultFromStatusEntry(event),
        });
        return;
      }
      // Only this one ends the run. The canvas is already reset on enqueue for
      // `run.started`, and `useRunWaiting` shows `run.waiting`.
      if (event.kind !== "run.finished") return;
      stopStream();
      runFinishedRef.current = true;
      const iteration = currentIterationRef.current;
      if (iteration !== null && !iteration.load) {
        // A load run reports through announceLoadResult, not this data-run summary.
        const tally =
          iterationFailuresRef.current?.groupId === iteration.groupId
            ? iterationFailuresRef.current
            : { groupId: iteration.groupId, failed: 0 };
        if (event.status !== "completed") tally.failed += 1;
        iterationFailuresRef.current = tally;
        if (iteration.index === iteration.count) {
          const passed = iteration.count - tally.failed;
          const summary = `Data run finished: ${passed} of ${iteration.count} iterations passed`;
          if (tally.failed === 0) toast.success(summary);
          else toast.error(summary);
        }
      }
      // `isRunning` and the hydration both wait for the playback. The toolbar
      // saying "Run" while the canvas is still narrating is the same defect as
      // the edges being out of step with the nodes, one level up; and hydration
      // repaints every node at once, which would overtake the traversals still
      // in flight.
      const runId = event.runId;
      choreography.whenSettled(() => {
        setIsRunning(false);
        if (workflowId) {
          useRunStatusStore.getState().finish(workflowId, runId, event.status);
        }
        // Released before the hydration, which repaints every node at once: the
        // camera has nothing left to follow, and a retarget racing that repaint
        // would be aiming at whatever landed first.
        cameraRef.current?.onRunSettled();
        void hydrateRunResults(runId);
      });
      void refreshLatestFailedRun();
    },
    [choreography, stopStream, hydrateRunResults, refreshLatestFailedRun, workflowId],
  );

  /**
   * Put the canvas into "a run is about to be shown" state: drop the previous
   * run's unfinished narration, clear every node's result, and recompute the
   * entry points the playback releases locally.
   *
   * Extracted because a run this canvas did not start needs exactly this too —
   * see `adoptRun`. Nothing here depends on *who* started the run.
   */
  const clearCanvasForRun = useCallback((resumed = false) => {
    runConfigsRef.current = new Map();
    stopStream();
    // Anything the previous run's playback had not finished telling is not
    // context for this one.
    choreography.reset();
    runFinishedRef.current = false;
    // Recomputed per run, and before the subscription exists, so the filter
    // in `handleEvent` is already in place for the first event that lands.
    // A rerun never passes through Start: its entries report themselves.
    entryNodeIdsRef.current = resumed
      ? new Set()
      : new Set(
          nodes.filter((node) => node.type === "start").map((node) => node.id),
        );
    setNodes((nds) =>
      nds.map((node) => ({
        ...node,
        data: {
          ...(node.data as Record<string, unknown>),
          executionStatus: undefined,
          executionResult: undefined,
          executionTimestamp: undefined,
        },
      })),
    );
  }, [stopStream, choreography, nodes, setNodes]);

  /**
   * Start showing `runId`: subscribe to its progress, engage the camera, and
   * release the entry points.
   *
   * Both the Run button and an adopted agent-triggered run come through here,
   * so a run started over MCP is narrated, paced and followed by exactly the
   * same machinery — there is no second, dimmer rendering of a run.
   */
  const attachToRun = useCallback(
    (runId: string, iteration: RunIteration | null, leftOutSteps = 0) => {
      setCurrentRunId(runId);
      currentRunIdRef.current = runId;
      setCurrentIteration(iteration);
      currentIterationRef.current = iteration;
      setIsRunning(true);
      if (workflowId) {
        useRunStatusStore.getState().begin(workflowId, runId, leftOutSteps);
      }
      unsubscribeRef.current = onRunProgress(runId, handleEvent);

      // The entry point's result is the one event this subscription can never
      // receive. The progress channel is keyed by runId, so it cannot be
      // opened until the runId is known — and the runner, which starts the run
      // inside `runs.create`, has already stamped the start node as passed by
      // the time that reply (or, for an adopted run, the run-started
      // broadcast) crosses back. Its status therefore only arrived with the
      // end-of-run hydration, which left every edge out of Start grey for the
      // whole run while the rest of the canvas lit up.
      //
      // Nothing has to be told to the canvas here: a run beginning *is* the
      // entry point passing, and this side knows the moment it began. The
      // node goes through the same playback as any other, so the traversal
      // out of Start is drawn rather than snapped.
      //
      // The camera is engaged just before that, not after: enqueuing pumps the
      // playback synchronously, so the entry point's release — the camera's
      // only cue for where the run begins — happens inside the loop below.
      cameraRef.current?.onRunStart([...entryNodeIdsRef.current]);

      for (const nodeId of entryNodeIdsRef.current) {
        choreography.enqueue({ nodeId, status: "success" });
      }
    },
    [handleEvent, choreography, workflowId],
  );

  /** Wait for a load run's aggregate, then say how it went and offer the report. */
  const announceLoadResult = useCallback(
    (loadWorkspaceId: string, groupId: string) => {
      void (async () => {
        for (let attempt = 0; attempt < 7200; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          try {
            const loadRun = await apiweave.runs.loadResult(loadWorkspaceId, groupId);
            if (loadRun === null) continue;
            const failed = loadRun.nodeStats.reduce(
              (sum, stats) => sum + stats.errorCount,
              0,
            );
            const summary = `Load run ${loadRun.status}: ${loadRun.iterationCount} iterations, ${failed} failed steps${
              loadRun.breachedThresholds.length > 0
                ? `, ${loadRun.breachedThresholds.length} thresholds breached`
                : ""
            }`;
            const action = {
              label: "Save report",
              onClick: () => {
                void apiweave.runs
                  .loadReport(loadWorkspaceId, groupId, "html")
                  .then((html) =>
                    downloadReport(`apiweave-load-${groupId}`, "html", html),
                  )
                  .catch(() => toast.error("Could not export the load report."));
              },
            };
            if (loadRun.status === "completed") toast.success(summary, { action });
            else toast.error(summary, { action });
            return;
          } catch {
            return;
          }
        }
      })();
    },
    [],
  );

  const executeWorkflow = useCallback(
    async (runOptions: RunOptions = {}): Promise<string | null> => {
      if (!workspaceId || !workflowId) return null;
      // What blocked the last attempt may be fixed by now.
      dropQueuedToasts(RUN_BLOCKED_TOASTS);

      // One validator: the same `analyzeWorkflowGraph` that powers
      // `workflow_diagnose`, `assertion_validate` and `assertion_apply`. The
      // previous inline gate ran a *truthiness* check on `expectedValue`, which
      // rejected `false`, `0` and `""` — perfectly valid `equals` targets —
      // while the MCP `assertion_validate` accepted them, so a valid workflow
      // was unrunnable from the canvas and the two paths disagreed.
      //
      // Scope the run-block to errors that make the wired graph wrong at run
      // time rather than mid-edit: the per-rule `assertion` validity that
      // `assertion_validate` covers, plus a branch edge whose source node has
      // no such output (`stream_edge_handle_invalid`,
      // `assertion_branch_handle_invalid`), and a recorded browser step that
      // needs review (`browser_needs_review`), which replay refuses to guess. A handle is not a mid-drag state —
      // ReactFlow only offers the sockets a node draws, so a hand-made
      // connection always carries the right one — and a branch wired to a
      // nonexistent output is drawn but silently never run. Topology errors
      // (missing start/end, unreachable nodes, etc.) are not a reason to block
      // a half-edited graph from a Run: the executor reports them as a failed
      // run, and the canvas is a workspace where graphs live mid-edit.
      //
      // `assertion_source_missing`/`assertion_source_ambiguous` share the
      // `assertion` category but are topology, not rule validity — an assertion
      // with zero or two upstream `http-request` nodes is the same "mid-edit"
      // state as a dangling edge, most commonly hit mid-drag while wiring a new
      // connection. Excluded so that state doesn't block a Run either.
      const graphInput = buildAnalyzerGraphInput(
        workflowId,
        nodes,
        edges,
        browser,
        workflowName,
      );
      const diagnosis = analyzeWorkflowGraph(graphInput);
      const blocking = diagnosis.diagnostics.filter(
        (d) =>
          d.severity === "error" &&
          (BRANCH_HANDLE_CODES.has(d.code) ||
            d.code === "browser_needs_review" ||
            d.code === "browser_settings_unsupported" ||
            (d.category === "assertion" &&
              d.code !== "assertion_source_missing" &&
              d.code !== "assertion_source_ambiguous")),
      );

      if (blocking.length > 0) {
        const edgeSources = new Map<string, string>();
        for (const edge of edges) {
          edgeSources.set(
            edge.id ?? `${edge.source}->${edge.target}`,
            edge.source,
          );
        }
        const blockerNodeIds = blocking.map((d) =>
          blockingDiagnosticNodeId(d, edgeSources),
        );
        const invalidIds = new Set(
          blockerNodeIds.filter((id): id is string => typeof id === "string"),
        );
        setNodes((nds) =>
          nds.map((node) =>
            invalidIds.has(node.id)
              ? {
                  ...node,
                  data: {
                    ...(node.data as Record<string, unknown>),
                    invalid: true,
                  },
                }
              : node,
          ),
        );

        const firstId = invalidIds.values().next().value;
        if (firstId) showStepRef?.current(firstId);

        const stepName = (diagnostic: WorkflowDiagnostic): string | undefined => {
          const nodeId = blockingDiagnosticNodeId(diagnostic, edgeSources);
          const label = nodes.find((node) => node.id === nodeId)?.data["label"];
          return typeof label === "string" && label !== "" ? label : nodeId;
        };
        for (const message of runBlockedMessages(blocking, stepName)) {
          queueToast(RUN_BLOCKED_TOASTS, "error", message);
        }

        setTimeout(() => {
          setNodes((nds) =>
            nds.map((node) =>
              (node.data as Record<string, unknown> | undefined)?.invalid
                ? {
                    ...node,
                    data: {
                      ...(node.data as Record<string, unknown>),
                      invalid: false,
                    },
                  }
                : node,
            ),
          );
        }, 6000);

        return null;
      }

      const leftOut = leftOutSteps(diagnosis, graphInput.nodes);
      if (leftOut.leftOut.length > 0) {
        const first = leftOut.leftOut[0]!;
        if (leftOut.nothingRuns) {
          if (!runOptions.allowLeftOut) {
            const connection = connectLeftOut(
              leftOut.leftOut,
              graphInput.nodes,
              graphInput.edges,
            );
            useLeftOutStepsStore.getState().show({
              steps: leftOut.leftOut,
              onConnect:
                connection === null
                  ? null
                  : () => {
                      setEdges((current) => {
                        const rest = current.filter(
                          (edge) =>
                            !(
                              edge.source === connection.startId &&
                              edge.target === connection.endId
                            ),
                        );
                        const make = (source: string, target: string): Edge => ({
                          id: `reactflow__edge-${source}-${target}`,
                          source,
                          target,
                          type: "custom",
                        });
                        return [
                          ...rest,
                          make(connection.startId, connection.stepId),
                          make(connection.stepId, connection.endId),
                        ];
                      });
                    },
              onShow: () => showStepRef?.current(first.id),
              onRunAnyway: () => {
                void executeWorkflowRef.current({
                  ...runOptions,
                  allowLeftOut: true,
                });
              },
            });
            return null;
          }
        } else {
          const count = leftOut.leftOut.length;
          const message =
            count === 1
              ? `Skipping “${first.label}”: no connection to Start.`
              : `Skipping ${count} steps with no connection to Start.`;
          toast.warning(message, {
            id: `run-left-out:${workflowId}`,
            action: {
              label: count === 1 ? "Show" : "Show first step",
              onClick: () => showStepRef?.current(first.id),
            },
          });
        }
      }

      if (isStartingRef.current) return null;
      isStartingRef.current = true;

      try {
        const runEnvId =
          selectedEnvironment && selectedEnvironment.trim()
            ? selectedEnvironment.trim()
            : null;

        // Flush pending canvas edits before the run. The scheduler loads the
        // graph from persisted storage by workflowId, so without this a click
        // less than one autosave debounce (700ms) after an edit would execute
        // the stale graph against external systems. It also makes the input
        // check below read the graph on screen.
        await saveWorkflowRef?.current?.(false);

        // Every `{{env.*}}` and `{{secrets.*}}` the run reads must be set and
        // not empty, or it goes out with the placeholder (or nothing) in it. `runs.create` refuses such a
        // run too; asking first keeps the last run's results on the canvas
        // and shows what is missing instead of an error toast.
        const inputs = await apiweave.runs.checkInputs({
          workspaceId,
          workflowId,
          ...(runEnvId ? { selectedEnvironmentId: runEnvId } : {}),
        });
        if (inputs.missing.length > 0) {
          useMissingRunInputsStore.getState().show(workflowRefusal(inputs), null);
          return null;
        }

        clearCanvasForRun(runOptions.resume !== undefined);
        // This run was saved from this canvas just now. One that somebody else
        // started ran what was saved, which its revision tells when it ends.
        runConfigsRef.current = new Map(
          nodes.map((node) => [
            node.id,
            (node.data as Record<string, unknown> | undefined)?.config,
          ]),
        );

        const request = {
          workspaceId,
          workflowId,
          ...(runEnvId ? { selectedEnvironmentId: runEnvId } : {}),
        };
        // A data-driven run returns iteration 1; the main process starts each
        // next iteration when the previous one ends, and this canvas adopts it
        // from the run-started broadcast like any run it did not start.
        const run = runOptions.load
          ? await apiweave.runs.createLoad({ ...request, ...runOptions.load })
          : runOptions.rows
          ? await apiweave.runs.createIterations({ ...request, rows: runOptions.rows })
          : await apiweave.runs.create(
              runOptions.resume ? { ...request, resume: runOptions.resume } : request,
            );

        attachToRun(run.runId, run.iteration ?? null, leftOut.leftOut.length);
        if (runOptions.load && run.iteration) {
          announceLoadResult(workspaceId, run.iteration.groupId);
        }
        return run.runId;
      } catch (error) {
        // A value removed between the check and the run: the refusal carries
        // the same check, so it opens the same dialog.
        const refused = refusedRunInputs(error);
        if (refused !== null) {
          useMissingRunInputsStore.getState().show(refused, null);
          return null;
        }
        const detail =
          error instanceof IpcError
            ? error.message
            : "Failed to trigger workflow run";
        toast.error(detail);
        return null;
      } finally {
        isStartingRef.current = false;
      }
    },
    [
      workspaceId,
      workflowId,
      workflowName,
      browser,
      setNodes,
      selectedEnvironment,
      nodes,
      edges,
      setEdges,
      showStepRef,
      clearCanvasForRun,
      attachToRun,
      announceLoadResult,
    ],
  );

  executeWorkflowRef.current = executeWorkflow;

  /**
   * Take over the canvas for a run it did not start.
   *
   * Held in a ref, and reassigned every render, for the same reason `cameraRef`
   * is: `clearCanvasForRun` closes over `nodes`, so depending on it directly
   * would tear down and re-open the IPC subscription below on every node
   * repaint — that is, dozens of times inside the run it is trying to watch.
   * Reassignment keeps the closure over the *current* graph without making the
   * subscription's identity depend on it.
   */
  const adoptRunRef = useRef<
    (runId: string, iteration: RunIteration | null) => void
  >(() => undefined);
  adoptRunRef.current = (runId: string, iteration: RunIteration | null) => {
    clearCanvasForRun();
    attachToRun(runId, iteration);
  };

  /** Whether this canvas is free to start showing `runId`. */
  const canAdoptRun = useCallback((runId: string): boolean => {
    // The scheduler publishes `run.started` synchronously inside `runs.create`,
    // so this canvas hears about its OWN run before that call has returned it a
    // runId — there is nothing to compare against yet, only the knowledge that
    // a create of ours is in flight. An agent run starting inside that same
    // window is dropped rather than adopted, which costs one missed narration
    // and never a canvas showing two runs at once.
    if (isStartingRef.current) return false;
    if (currentRunIdRef.current === runId) return false;
    // An open stream is the one honest "a live run is on screen" test.
    // `currentRunIdRef` is also set by `loadHistoricalRun`, which is a record
    // being read rather than a run in progress and must not block adoption;
    // `isRunning` outlasts the runner, because the playback trails it. The
    // stream is opened by `attachToRun` and closed the moment the run reaches
    // a terminal event, so a still-draining playback is adoptable — the same
    // state clicking Run again would replace.
    return unsubscribeRef.current === null;
  }, []);

  /**
   * Show a run this canvas did not start — in practice, one an agent triggered
   * through the MCP `runs_create` tool.
   *
   * The run-started broadcast is unkeyed and fires for every run, so the filter
   * is here rather than at the channel: only a run of the workflow on this
   * canvas has anywhere to be drawn, since `WorkflowCanvas` is mounted per tab.
   */
  useEffect(() => {
    if (!workspaceId || !workflowId) return;
    return onRunStarted((event) => {
      if (event.workspaceId !== workspaceId) return;
      if (event.workflowId !== workflowId) return;
      if (!canAdoptRun(event.runId)) return;
      adoptRunRef.current(event.runId, event.iteration);
    });
  }, [workspaceId, workflowId, canAdoptRun]);

  /**
   * Adopt a run that was already in flight when this canvas mounted.
   *
   * The broadcast above is a live signal, not a backlog: a run an agent started
   * while this workflow's tab was closed — or while the user was looking at
   * another tab, since `WorkflowCanvas` is mounted per tab and unmounts with it
   * — has already announced itself to nobody. Without this, opening the
   * workflow an agent is currently running shows a still canvas.
   *
   * Only future events are streamed, so nodes that finished before this attach
   * stay grey until the end-of-run hydration paints them. Partial narration of
   * a run in progress beats none.
   */
  useEffect(() => {
    if (!workspaceId || !workflowId) return;
    let cancelled = false;
    void (async () => {
      try {
        const page = await apiweave.runs.history({ workspaceId, workflowId, limit: 1 });
        const run = page.items[0];
        if (cancelled || !run) return;
        if (run.status !== "running" && run.status !== "pending") return;
        if (!canAdoptRun(run.runId)) return;
        adoptRunRef.current(run.runId, run.iteration ?? null);
      } catch {
        // No readable run history is not a reason to fail opening a workflow.
      } finally {
        if (!cancelled) setHasCheckedInProgressRun(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId, workflowId, canAdoptRun]);

  const runWorkflowLoad = useCallback(
    async (request: LoadRunRequest) => {
      await executeWorkflow({ load: request });
    },
    [executeWorkflow],
  );

  const runWorkflow = useCallback(async () => {
    if (!workspaceId || !workflowId) return;
    executeWorkflow({});
  }, [workspaceId, workflowId, executeWorkflow]);

  const runWorkflowWithData = useCallback(
    async (file: File) => {
      if (file.size > MAX_ITERATION_DATA_BYTES) {
        toast.error(
          `${file.name} is larger than ${MAX_ITERATION_DATA_BYTES / 1024 / 1024} MB`,
        );
        return;
      }
      let rows: IterationRow[];
      try {
        rows = parseIterationData(await file.text(), file.name);
      } catch (error) {
        toast.error(
          `Cannot run with ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
      await executeWorkflow({ rows });
    },
    [executeWorkflow],
  );

  const cancelRun = useCallback(async () => {
    // The runner already finished and what is left on screen is the playback
    // catching up. Cancel here means "skip the rest", not "stop the run":
    // there is nothing left to stop, and asking the scheduler to cancel a
    // finished run only earns an error toast.
    if (runFinishedRef.current) {
      choreography.flush();
      return;
    }

    const runId = currentRunIdRef.current;
    if (!workspaceId || !runId) return;
    try {
      await apiweave.runs.cancel(workspaceId, runId);
      // The scheduler emits run.finished on cancel, which stops the stream.
    } catch (error) {
      const detail =
        error instanceof IpcError ? error.message : "Failed to cancel run";
      toast.error(detail);
    }
  }, [workspaceId, choreography]);

  const runFromNode = useCallback(
    (nodeId: string, fromRunId?: string) => {
      void executeWorkflow({
        resume: fromRunId ? { fromRunId, nodeId } : { nodeId },
      });
    },
    [executeWorkflow],
  );

  const rerunFailed = useCallback(
    (fromRunId?: string): Promise<string | null> => {
      const source = fromRunId ?? latestFailedRunRef.current?.runId;
      if (!source) {
        toast.error("No failed run to rerun");
        return Promise.resolve(null);
      }
      return executeWorkflow({ resume: { fromRunId: source } });
    },
    [executeWorkflow],
  );

  const loadHistoricalRun = useCallback(
    async (run: { runId: string }): Promise<boolean> => {
      if (!workspaceId || !workflowId) return false;
      try {
        const fullRun = await apiweave.runs.get(workspaceId, run.runId);
        // A live run attached while the record was in flight (a jump into a
        // workflow whose run this canvas adopts on mount): painting the record
        // now would mix it into the run being narrated. The live run wins.
        if (unsubscribeRef.current !== null) return false;
        const resolvedSecrets = fullRun.resolvedSecrets;
        const statuses: NodeStatuses = {};
        applyRunNodeStatuses(statuses, fullRun.nodeStatuses);
        applyRunResults(statuses, fullRun.results ?? [], resolvedSecrets);
        // Not paced: opening a finished run is reading a record, not watching
        // it happen. Dropping the queue first stops a still-draining playback
        // from repainting over the run just loaded.
        choreography.reset();
        setNodes((nds) =>
          selectiveNodeUpdate(
            nds,
            statuses,
            storedRunComparedConfig(workflowId, fullRun),
          ),
        );
        setCurrentRunId(fullRun.runId);
        currentRunIdRef.current = fullRun.runId;
        setCurrentIteration(fullRun.iteration ?? null);
        currentIterationRef.current = fullRun.iteration ?? null;
        return true;
      } catch {
        return false;
      }
    },
    [workspaceId, workflowId, setNodes, choreography],
  );

  useEffect(() => {
    void refreshLatestFailedRun();
  }, [refreshLatestFailedRun]);

  useEffect(
    () => () => {
      stopStream();
      // A run this canvas was narrating cannot be finished by it once it is
      // gone: leaving the status bar saying "Running…" for a workflow whose
      // canvas no longer exists is a lie the next mount would keep repeating.
      if (workflowId) {
        const state = useRunStatusStore.getState();
        if (state.byWorkflow[workflowId]?.phase === "running") {
          state.forget(workflowId);
        }
      }
    },
    [stopStream, workflowId],
  );

  return {
    isRunning,
    currentRunId,
    currentIteration,
    runWorkflow,
    runWorkflowWithData,
    runWorkflowLoad,
    cancelRun,
    runFromNode,
    rerunFailed,
    resumeOptions,
    resumeSourceRunId,
    isResumeLoading,
    refreshLatestFailedRun,
    loadHistoricalRun,
    hasCheckedInProgressRun,
  };
}
