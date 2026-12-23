import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { RunSummary } from "@shared/types/RunSummary";
import type { UseRunHistoryResult } from "../types";
import useCanvasStore from "../stores/CanvasStore";
import useRunStatusStore from "../stores/RunStatusStore";
import useTabStore from "../stores/TabStore";

/** What the canvas is doing with this workflow's runs, as the Runs tab reads it. */
export function useCanvasRunSignals(workflowId: string | null) {
  const shownRunId = useCanvasStore((state) =>
    workflowId ? (state.shownRuns[workflowId] ?? null) : null,
  );
  const isLiveCanvas = useRunStatusStore((state) =>
    workflowId ? state.byWorkflow[workflowId]?.phase === "running" : false,
  );
  const liveRunId = useRunStatusStore((state) =>
    workflowId ? (state.byWorkflow[workflowId]?.runId ?? null) : null,
  );
  return { shownRunId, isLiveCanvas, liveRunId };
}

/**
 * The run the tab is showing, if any. A jump or a row select asks for a run;
 * the view shows it and takes focus. The canvas loads it once hydrated, and the
 * request is released here: a live canvas declines to load, so waiting for
 * `shownRuns` would strand it. A loaded run is released too, after the canvas
 * has painted it.
 */
export function useRunViewTarget(
  workflowId: string | null,
  shownRunId: string | null,
  isLiveCanvas: boolean,
) {
  const [viewRunId, setViewRunId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const shouldFocusViewRef = useRef(false);
  const pendingRun = useCanvasStore((state) => state.pendingRun);

  const showRunView = useCallback((runId: string) => {
    shouldFocusViewRef.current = true;
    setViewRunId(runId);
  }, []);

  useEffect(() => {
    if (!workflowId || pendingRun?.workflowId !== workflowId) return;
    showRunView(pendingRun.runId);
    if (isLiveCanvas || shownRunId === pendingRun.runId) {
      useCanvasStore.getState().clearPendingRun();
    }
  }, [pendingRun, workflowId, isLiveCanvas, shownRunId, showRunView]);

  useEffect(() => {
    if (viewRunId === null || !shouldFocusViewRef.current) return;
    shouldFocusViewRef.current = false;
    headingRef.current?.focus();
  }, [viewRunId]);

  return { viewRunId, setViewRunId, showRunView, headingRef };
}

/**
 * Whether the canvas's run is the truth: only while the view was already
 * following the live run. A new live run (or the next data-driven iteration)
 * that begins while a past run is open leaves that past run in place.
 * `followsLiveRun` is false for a load run's iteration: parallel iterations
 * have no successor to follow.
 */
export function useFollowLiveRun(
  viewRunId: string | null,
  setViewRunId: Dispatch<SetStateAction<string | null>>,
  signals: ReturnType<typeof useCanvasRunSignals>,
  followsLiveRun: boolean,
  hasNextIteration: boolean,
) {
  const { shownRunId, isLiveCanvas, liveRunId } = signals;

  // The run the view is showing is the live run, so a following move is the
  // live run advancing (or a data-driven run's next iteration) and not a new
  // run hijacking a past one. All three ids must agree: the store's run id can
  // switch a render before `shownRuns` catches up, and matching against that
  // half-updated pair would mark the *previous* run as the live one. A
  // terminal phase clears the mark, so a later run does not inherit it, unless
  // the followed run is an iteration with another one still to come.
  const followedLiveRunRef = useRef<string | null>(null);
  useEffect(() => {
    if (isLiveCanvas) {
      if (
        followsLiveRun &&
        viewRunId !== null &&
        viewRunId === shownRunId &&
        viewRunId === liveRunId
      ) {
        followedLiveRunRef.current = viewRunId;
      } else if (!followsLiveRun && followedLiveRunRef.current === viewRunId) {
        // The record resolved as a load iteration after the mark was set.
        followedLiveRunRef.current = null;
      }
      return;
    }
    if (
      followsLiveRun &&
      followedLiveRunRef.current === viewRunId &&
      hasNextIteration
    )
      return;
    followedLiveRunRef.current = null;
  }, [
    followsLiveRun,
    hasNextIteration,
    isLiveCanvas,
    liveRunId,
    shownRunId,
    viewRunId,
  ]);

  const previousShownRunRef = useRef(shownRunId);
  useEffect(() => {
    const previous = previousShownRunRef.current;
    previousShownRunRef.current = shownRunId;
    if (shownRunId === null || shownRunId === previous) return;
    setViewRunId((current) =>
      current !== null &&
      current === previous &&
      followedLiveRunRef.current === previous
        ? shownRunId
        : current,
    );
  }, [setViewRunId, shownRunId]);
}

/**
 * The run read while a live run owns the canvas. Once that live run ends
 * nothing switches: the view keeps this one and offers to load it on a second
 * select.
 */
export function useStaleLiveRunId(
  viewRunId: string | null,
  shownRunId: string | null,
  isLiveCanvas: boolean,
): string | null {
  const [staleLiveRunId, setStaleLiveRunId] = useState<string | null>(null);
  useEffect(() => {
    if (viewRunId === null) {
      setStaleLiveRunId(null);
    } else if (isLiveCanvas && viewRunId !== shownRunId) {
      setStaleLiveRunId(viewRunId);
    } else if (viewRunId === shownRunId) {
      setStaleLiveRunId(null);
    }
  }, [isLiveCanvas, shownRunId, viewRunId]);
  return staleLiveRunId;
}

/**
 * The panel's root and where focus lands on it. A toolbar or command request
 * opens the panel with focus in it (read once, like the canvas's
 * `pendingFocus`); "All runs" returns to the list with focus on the row it came
 * from, or on the panel when that row is not on the page.
 */
export function useRunsPanelFocus(
  viewRunId: string | null,
  listedRuns: readonly unknown[],
) {
  const rootRef = useRef<HTMLElement | null>(null);
  const returnFocusRunIdRef = useRef<string | null>(null);
  const pendingRunsFocus = useCanvasStore((state) => state.pendingRunsFocus);

  useEffect(() => {
    if (!pendingRunsFocus) return;
    rootRef.current?.focus();
    useCanvasStore.getState().clearPendingRunsFocus();
  }, [pendingRunsFocus]);

  useEffect(() => {
    if (viewRunId !== null) return;
    const target = returnFocusRunIdRef.current;
    if (target === null) return;
    returnFocusRunIdRef.current = null;
    const row = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-run-id]") ?? [],
    ).find((element) => element.dataset.runId === target);
    (row?.closest("button") ?? rootRef.current)?.focus();
  }, [viewRunId, listedRuns]);

  const rememberReturnFocus = useCallback((runId: string | null) => {
    returnFocusRunIdRef.current = runId;
  }, []);

  return { rootRef, rememberReturnFocus };
}

/** The workflow tab's node labels by node id, for the timeline's rows. */
export function useTabNodeLabels(
  workflowId: string | undefined,
): Record<string, string> {
  const tab = useTabStore((state) =>
    state.tabs.find((candidate) => candidate.id === workflowId),
  );
  return useMemo(() => {
    const labels: Record<string, string> = {};
    for (const node of (tab?.draft ?? tab?.workflow)?.nodes ?? []) {
      if (node.label) labels[node.nodeId] = node.label;
    }
    return labels;
  }, [tab]);
}

/**
 * The panel's own commands. Deleting the run the view is showing returns to the
 * list; only a delete that succeeded counts, because a live refresh resets the
 * list to page 1 and a run that merely fell off that page must not close the
 * view. A list row's rerun leaves the list as it is, like every run started
 * outside the run view; the run view's own rerun opens the run it starts, which
 * the canvas hands back through `openWorkflowRun`.
 */
export function useRunsPanelActions({
  workflowId,
  viewRunId,
  history,
  showRunView,
  setViewRunId,
  rememberReturnFocus,
}: {
  readonly workflowId: string | undefined;
  readonly viewRunId: string | null;
  readonly history: UseRunHistoryResult;
  readonly showRunView: (runId: string) => void;
  readonly setViewRunId: Dispatch<SetStateAction<string | null>>;
  readonly rememberReturnFocus: (runId: string | null) => void;
}) {
  const handleConfirmDelete = useCallback(async () => {
    const target = history.pendingDelete;
    const deleted = await history.confirmDelete();
    if (!deleted || target?.kind !== "run") return;
    // The row is gone, so focus falls back to the panel.
    rememberReturnFocus(target.runId);
    setViewRunId((current) => (current === target.runId ? null : current));
  }, [history, rememberReturnFocus, setViewRunId]);

  const handleSelectRun = useCallback(
    (run: RunSummary) => {
      showRunView(run.runId);
      if (workflowId) {
        useCanvasStore.getState().openWorkflowRun(workflowId, run.runId);
      }
    },
    [showRunView, workflowId],
  );

  const handleBack = useCallback(() => {
    rememberReturnFocus(viewRunId);
    setViewRunId(null);
  }, [rememberReturnFocus, setViewRunId, viewRunId]);

  const handleRerunFailed = useCallback(
    (runId: string, openRerun = false) => {
      if (workflowId) {
        useCanvasStore
          .getState()
          .requestRerunFailed(workflowId, runId, openRerun);
      }
    },
    [workflowId],
  );

  return {
    handleConfirmDelete,
    handleSelectRun,
    handleBack,
    handleRerunFailed,
  };
}
