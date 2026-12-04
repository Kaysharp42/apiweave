import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CornerDownRight,
  FileCode,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Timer,
  Trash2,
  Zap,
} from "lucide-react";
import type { RunSummary } from "@shared/types/RunSummary";
import { RUN_STATUS_BADGE } from "../constants/runStatus";
import { useWorkflow } from "../contexts/WorkflowContext";
import { useRunHistory } from "../hooks/useRunHistory";
import { useRunRecord } from "../hooks/useRunRecord";
import { useScopeContext } from "../hooks/useScopeContext";
import useCanvasStore from "../stores/CanvasStore";
import useRunStatusStore from "../stores/RunStatusStore";
import useTabStore from "../stores/TabStore";
import { formatRunDuration, formatRunRelativeTime } from "../utils/formatRunTime";
import { Button } from "./atoms/Button";
import { IconButton } from "./atoms/IconButton";
import { ActionMenu } from "./molecules/ActionMenu";
import { ConfirmDialog } from "./molecules/ConfirmDialog";
import { Notice } from "./molecules/Notice";
import { StatusBadge } from "./molecules/StatusBadge";
import { RunHistoryList } from "./organisms/RunHistoryList";
import { RunTimeline } from "./organisms/RunTimeline";

/** The statuses a row's menu and its figures read differently while live. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(["pending", "running"]);

/**
 * The Runs tab: the run list and, on a row, one run's timeline beside the
 * canvas.
 *
 * Selecting a run hands it to the canvas through `openWorkflowRun` — the same
 * request the Call workflow and project-page jumps use — so the tab and the
 * canvas agree on what is shown. While the view is on the live run it keeps
 * following it (and each data-driven iteration); any other open run stays put.
 * The one exception is a rerun started from this view's own button: it follows
 * that new run as it starts. The list view never changes itself. A node row
 * frames its node on the canvas.
 *
 * It is chrome, not canvas: one scroll region, the shared `ListRow`, status map
 * and `RunTimeline`, and no accent wash (One Voice).
 */
export default function RunsPanel() {
  const { workflowId } = useWorkflow();
  const { workspaceId } = useScopeContext();
  const history = useRunHistory(workspaceId, workflowId ?? null);

  const [viewRunId, setViewRunId] = useState<string | null>(null);
  // The run the tab was reading when a live run took the canvas. After that
  // run ends the canvas keeps it, so the view offers to load this one again
  // rather than switching on its own.
  const [staleLiveRunId, setStaleLiveRunId] = useState<string | null>(null);
  const record = useRunRecord(workspaceId, viewRunId);

  const rootRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const shouldFocusViewRef = useRef(false);
  const returnFocusRunIdRef = useRef<string | null>(null);

  const tab = useTabStore((state) =>
    state.tabs.find((candidate) => candidate.id === workflowId),
  );
  const nodeLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const node of (tab?.draft ?? tab?.workflow)?.nodes ?? []) {
      if (node.label) labels[node.nodeId] = node.label;
    }
    return labels;
  }, [tab]);

  const shownRunId = useCanvasStore((state) =>
    workflowId ? (state.shownRuns[workflowId] ?? null) : null,
  );
  const pendingRun = useCanvasStore((state) => state.pendingRun);
  const pendingRunsFocus = useCanvasStore((state) => state.pendingRunsFocus);
  const isLiveCanvas = useRunStatusStore((state) =>
    workflowId ? state.byWorkflow[workflowId]?.phase === "running" : false,
  );
  const liveRunId = useRunStatusStore((state) =>
    workflowId ? (state.byWorkflow[workflowId]?.runId ?? null) : null,
  );

  const showRunView = useCallback((runId: string) => {
    shouldFocusViewRef.current = true;
    setViewRunId(runId);
  }, []);

  // A jump or a row select asked for this run; show its view. The canvas loads
  // it once hydrated, and this effect releases the request: a live canvas
  // declines to load, so waiting for `shownRuns` would strand it. A loaded run
  // is released here too, after the canvas has painted it.
  useEffect(() => {
    if (!workflowId || pendingRun?.workflowId !== workflowId) return;
    showRunView(pendingRun.runId);
    if (isLiveCanvas || shownRunId === pendingRun.runId) {
      useCanvasStore.getState().clearPendingRun();
    }
  }, [pendingRun, workflowId, isLiveCanvas, shownRunId, showRunView]);

  const summary =
    viewRunId !== null
      ? (history.runs.find((run) => run.runId === viewRunId) ?? null)
      : null;
  const fullRun = record.run;
  const iteration = summary?.iteration ?? fullRun?.iteration ?? null;
  // The main process starts a data-driven run's next iteration only after the
  // previous one has finished, so the canvas can report that iteration's
  // terminal phase before the next one begins.
  const hasNextIteration =
    iteration !== null && iteration.index < iteration.count;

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
        viewRunId !== null &&
        viewRunId === shownRunId &&
        viewRunId === liveRunId
      ) {
        followedLiveRunRef.current = viewRunId;
      }
      return;
    }
    if (followedLiveRunRef.current === viewRunId && hasNextIteration) return;
    followedLiveRunRef.current = null;
  }, [hasNextIteration, isLiveCanvas, liveRunId, shownRunId, viewRunId]);

  // The canvas's run is the truth only while the view was already following
  // the live run. A new live run (or the next data-driven iteration) that
  // begins while a past run is open leaves that past run in place: the list
  // still updates, and the notices below explain the canvas's own live run.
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
  }, [shownRunId]);

  // A run read while a live run owns the canvas is not the canvas's run. Once
  // that live run ends nothing switches: the view keeps this one and offers to
  // load it on a second select.
  useEffect(() => {
    if (viewRunId === null) {
      setStaleLiveRunId(null);
    } else if (isLiveCanvas && viewRunId !== shownRunId) {
      setStaleLiveRunId(viewRunId);
    } else if (viewRunId === shownRunId) {
      setStaleLiveRunId(null);
    }
  }, [isLiveCanvas, shownRunId, viewRunId]);

  useEffect(() => {
    if (viewRunId === null || !shouldFocusViewRef.current) return;
    shouldFocusViewRef.current = false;
    headingRef.current?.focus();
  }, [viewRunId]);

  // A toolbar or command request opens the panel with focus in it. It is read
  // once, like the canvas's `pendingFocus`.
  useEffect(() => {
    if (!pendingRunsFocus) return;
    rootRef.current?.focus();
    useCanvasStore.getState().clearPendingRunsFocus();
  }, [pendingRunsFocus]);

  // Deleting the run the view is showing returns to the list. Only a delete
  // that succeeded counts: a live refresh resets the list to page 1, so a run
  // that merely fell off that page must not close the view.
  const handleConfirmDelete = useCallback(async () => {
    const target = history.pendingDelete;
    const deleted = await history.confirmDelete();
    if (!deleted || target?.kind !== "run") return;
    // The row is gone, so focus falls back to the panel.
    returnFocusRunIdRef.current = target.runId;
    setViewRunId((current) => (current === target.runId ? null : current));
  }, [history]);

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
    returnFocusRunIdRef.current = viewRunId;
    setViewRunId(null);
  }, [viewRunId]);

  // "All runs" returns to the list with focus on the row it came from, or on
  // the panel when that row is not on the page.
  useEffect(() => {
    if (viewRunId !== null) return;
    const target = returnFocusRunIdRef.current;
    if (target === null) return;
    returnFocusRunIdRef.current = null;
    const row = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-run-id]") ?? [],
    ).find((element) => element.dataset.runId === target);
    (row?.closest("button") ?? rootRef.current)?.focus();
  }, [viewRunId, history.runs]);

  // A list row's rerun leaves the list as it is, like every run started
  // outside the run view. The run view's own rerun opens the run it starts:
  // the canvas hands its id back through `openWorkflowRun`.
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

  const status = summary?.status ?? fullRun?.status ?? "pending";
  const isLiveRun = LIVE_STATUSES.has(status);
  const createdAt = summary?.createdAt ?? fullRun?.createdAt ?? null;
  const duration = summary ? summary.duration : fullRun?.duration;
  const trigger = summary?.trigger ?? fullRun?.trigger;
  const resumeFromRunId =
    summary?.resumeFromRunId ?? fullRun?.resumeFromRunId ?? null;
  const failedCount = summary
    ? summary.failedNodeCount
    : (fullRun?.failedNodes?.length ?? 0);

  const clearHistory =
    history.runs.length > 0 ? (
      <Button
        variant="ghost"
        intent="error"
        size="xs"
        icon={<Trash2 className="h-3.5 w-3.5" />}
        onClick={() => history.requestDelete({ kind: "clear" })}
      >
        Clear history
      </Button>
    ) : undefined;

  return (
    <section
      ref={rootRef}
      aria-label="Runs"
      tabIndex={-1}
      className="@container h-full overflow-y-auto p-3 focus-visible:outline-none"
    >
      {viewRunId === null ? (
        <RunHistoryList
          history={history}
          markedLabel="On canvas"
          {...(shownRunId !== null ? { markedRunId: shownRunId } : {})}
          onSelectRun={handleSelectRun}
          onRerunFailed={handleRerunFailed}
          {...(clearHistory !== undefined ? { headerExtra: clearHistory } : {})}
        />
      ) : (
        <div className="space-y-3">
          <Button
            variant="ghost"
            size="xs"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={handleBack}
          >
            All runs
          </Button>

          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="hidden @[480px]:inline-flex">
                  <StatusBadge {...RUN_STATUS_BADGE[status]} size="xs" />
                </span>
                <h2
                  ref={headingRef}
                  tabIndex={-1}
                  title={
                    createdAt !== null
                      ? new Date(createdAt).toLocaleString()
                      : undefined
                  }
                  className="truncate text-heading font-semibold text-text-primary"
                >
                  {createdAt !== null
                    ? formatRunRelativeTime(createdAt)
                    : "Run"}
                </h2>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                <span className="flex items-center @[480px]:hidden">
                  <StatusBadge {...RUN_STATUS_BADGE[status]} size="xs" />
                </span>
                <span className="flex items-center gap-1">
                  <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatRunDuration(duration)}</span>
                </span>
                {trigger !== undefined && (
                  <span className="flex items-center gap-1">
                    <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="capitalize">{trigger}</span>
                  </span>
                )}
                {resumeFromRunId !== null && (
                  <span
                    className="flex items-center gap-1"
                    title={`Reused results from run ${resumeFromRunId}`}
                  >
                    <CornerDownRight
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <span>Rerun of {resumeFromRunId.slice(0, 8)}</span>
                  </span>
                )}
                {iteration !== null && (
                  <span className="flex items-center gap-1">
                    <FileSpreadsheet
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <span>
                      Iteration {iteration.index}/{iteration.count}
                    </span>
                  </span>
                )}
                {status === "failed" && failedCount > 0 && (
                  <span className="text-status-error">
                    {failedCount} node{failedCount > 1 ? "s" : ""} failed
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {status === "failed" && failedCount > 0 && (
                <IconButton
                  onClick={() => handleRerunFailed(viewRunId, true)}
                  variant="ghost"
                  size="xs"
                  tooltip="Rerun failed branches"
                  aria-label={`Rerun the failed branches of run ${viewRunId}`}
                >
                  <RotateCcw className="h-4 w-4" />
                </IconButton>
              )}
              {!isLiveRun && (
                <ActionMenu
                  label={`More actions for run ${viewRunId.slice(0, 8)}`}
                  items={[
                    {
                      label: "Export JUnit XML",
                      icon: FileCode,
                      onSelect: () =>
                        void history.exportReport(viewRunId, "junit"),
                    },
                    {
                      label: "Export HTML report",
                      icon: FileText,
                      onSelect: () =>
                        void history.exportReport(viewRunId, "html"),
                    },
                    {
                      label: "Delete run…",
                      icon: Trash2,
                      intent: "error",
                      separatorBefore: true,
                      onSelect: () =>
                        history.requestDelete({
                          kind: "run",
                          runId: viewRunId,
                        }),
                    },
                  ]}
                />
              )}
            </div>
          </div>

          {/* A failed export or delete from the header above; the list's
              notice is unmounted while this view is open. */}
          {history.error !== null && (
            <Notice tone="error">{history.error}</Notice>
          )}

          {isLiveCanvas && viewRunId !== shownRunId && (
            <Notice tone="info">
              The canvas is showing the live run. This run is shown here only.
            </Notice>
          )}
          {!isLiveCanvas &&
            staleLiveRunId === viewRunId &&
            viewRunId !== shownRunId && (
              <Notice tone="info">
                The canvas shows the latest run. Select this run again to load
                it.
              </Notice>
            )}

          <RunTimeline
            run={fullRun}
            // The first frame of a new run has no record yet and the effect
            // that starts its fetch has not run; show the spinner, not an
            // empty timeline.
            loading={
              record.loading || (fullRun === null && record.error === null)
            }
            error={record.error}
            onRetry={record.retry}
            nodeLabels={nodeLabels}
            onRowSelect={(nodeId) => {
              if (workflowId) {
                useCanvasStore.getState().focusNode(workflowId, nodeId);
              }
            }}
            className=""
          />

          {/* The list's dialog lives in `RunHistoryList`, which is unmounted
              here; the run view's own Delete run… still needs one. */}
          <ConfirmDialog
            open={history.pendingDelete?.kind === "run"}
            onClose={history.cancelDelete}
            onConfirm={() => void handleConfirmDelete()}
            title="Delete run"
            message="Delete this run and its results? This cannot be undone."
            confirmLabel="Delete"
            intent="error"
          />
        </div>
      )}
    </section>
  );
}
