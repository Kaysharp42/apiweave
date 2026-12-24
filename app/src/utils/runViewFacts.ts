import type { Run } from "@shared/types/Run";
import type { RunSummary } from "@shared/types/RunSummary";
import type { RunViewFacts } from "../types";

/** The statuses a row's menu and its figures read differently while live. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(["pending", "running"]);

export function isLiveRunStatus(status: string): boolean {
  return LIVE_STATUSES.has(status);
}

/** Whether a run can be watched: finished, and not one of a load run's many. */
export function hasRunFilm(run: Pick<RunSummary, "status" | "iteration">): boolean {
  return !isLiveRunStatus(run.status) && run.iteration?.load !== true;
}

/** The list row is read first; the full record fills in until the list has the run. */
export function deriveRunViewFacts(
  runs: readonly RunSummary[],
  viewRunId: string | null,
  fullRun: Run | null,
): RunViewFacts {
  const summary =
    viewRunId !== null
      ? (runs.find((candidate) => candidate.runId === viewRunId) ?? null)
      : null;
  const run = summary ?? fullRun;
  return {
    status: run?.status ?? "pending",
    createdAt: run?.createdAt ?? null,
    duration: run?.duration,
    trigger: run?.trigger,
    resumeFromRunId: run?.resumeFromRunId ?? null,
    failedCount: summary
      ? summary.failedNodeCount
      : (fullRun?.failedNodes?.length ?? 0),
    iteration: run?.iteration ?? null,
  };
}

/**
 * The note under the header when the canvas and the view disagree: a live run
 * owns the canvas, or a run read meanwhile has not been loaded onto it.
 */
export function runViewNotice(
  viewRunId: string | null,
  shownRunId: string | null,
  isLiveCanvas: boolean,
  staleLiveRunId: string | null,
): string | null {
  if (viewRunId === null || viewRunId === shownRunId) return null;
  if (isLiveCanvas) {
    return "The canvas is showing the live run. This run is shown here only.";
  }
  if (staleLiveRunId === viewRunId) {
    return "The canvas shows the latest run. Select this run again to load it.";
  }
  return null;
}
