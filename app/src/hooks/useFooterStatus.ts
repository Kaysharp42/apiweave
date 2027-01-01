import { useMemo } from "react";
import useRunStatusStore from "../stores/RunStatusStore";
import { useWorkspaceTabs } from "./useWorkspaceTabs";
import { formatDuration } from "../utils/formatNodeMetrics";
import type { FooterRunPhase, FooterStatus } from "../types";

const LABELS: Readonly<Record<FooterRunPhase, string>> = {
  running: "Running…",
  completed: "Last run passed",
  failed: "Last run failed",
  cancelled: "Last run cancelled",
  interrupted: "Last run interrupted",
};

/** A pass that left steps out says so first, so that nobody reads it as a plain pass. */
function runLabel(phase: FooterRunPhase, durationMs: number | null, leftOut: number): string {
  if (phase === "running") return LABELS.running;
  const notConnected = leftOut === 0 ? null : `${leftOut} ${leftOut === 1 ? "step" : "steps"} not connected`;
  const words =
    phase === "failed" ? [LABELS[phase], notConnected] : [notConnected, LABELS[phase]];
  return [...words, formatDuration(durationMs)].filter((word) => word !== null).join(" · ");
}

/**
 * What the status bar should say about the active workflow tab: nothing while
 * that workflow has not run, "Running…" while its run is being played back,
 * and the run's outcome afterwards. The canvas publishes the run's state to
 * `RunStatusStore`; this only translates it for the footer.
 *
 * On a page route the canvas is covered, so a finished run's outcome belongs
 * to a surface the user cannot see and is hidden. A run still in progress is
 * named there instead, so the footer says which workflow is going.
 */
export function useFooterStatus(canvasVisible: boolean): FooterStatus | null {
  const { activeTab } = useWorkspaceTabs();
  const workflowId = activeTab?.workflowId ?? null;
  const workflowName = activeTab?.name ?? "";
  const run = useRunStatusStore((state) =>
    workflowId === null ? null : (state.byWorkflow[workflowId] ?? null),
  );

  return useMemo<FooterStatus | null>(() => {
    if (run === null) return null;
    if (!canvasVisible) {
      if (run.phase !== "running") return null;
      return {
        phase: "running",
        label: `Running “${workflowName || "Untitled"}”…`,
        leftOutSteps: 0,
      };
    }
    const leftOutSteps = run.phase === "running" ? 0 : run.leftOutSteps;
    return {
      phase: run.phase,
      label: runLabel(run.phase, run.durationMs, leftOutSteps),
      leftOutSteps,
    };
  }, [run, canvasVisible, workflowName]);
}

