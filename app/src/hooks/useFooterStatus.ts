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
function runLabel(phase: FooterRunPhase, durationMs: number | null): string {
  if (phase === "running") return LABELS.running;
  const duration = formatDuration(durationMs);
  return duration === null ? LABELS[phase] : `${LABELS[phase]} · ${duration}`;
}

function leftOutSuffix(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? " · 1 step not connected" : ` · ${count} steps not connected`;
}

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
      label: `${runLabel(run.phase, run.durationMs)}${leftOutSuffix(leftOutSteps)}`,
      leftOutSteps,
    };
  }, [run, canvasVisible, workflowName]);
}

