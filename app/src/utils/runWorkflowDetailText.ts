import type { RunWorkflowEditMarker } from "@shared/types/RunWorkflowEditMarker";
import type { RunWorkflowStep } from "@shared/types/RunWorkflowStep";
import { formatRunDuration } from "./formatRunTime";
import { formatRunClock } from "./runOverviewText";

/** A step is slow on the same terms as a workflow: 1.3× its usual time and at least 50 ms over it. */
const STEP_SLOWER_RATIO = 1.3;
const STEP_SLOWER_MIN_DELTA_MS = 50;

/** Who wrote a revision, in words: "You" on the canvas, the agent's name, else what brought the change in. */
export function editSourceLabel(source: RunWorkflowEditMarker["source"]): string | null {
  if (source === null) return null;
  if (source.startsWith("agent:")) return source.slice("agent:".length);
  switch (source) {
    case "canvas":
      return "You";
    case "home":
      return "You";
    case "import":
      return "An import";
    case "restore":
      return "A restore";
    case "git":
      return "A git pull";
    case "cloud":
      return "A sync";
    default:
      return null;
  }
}

/**
 * An edit marker's sentence: who changed the workflow and when, as far as the
 * retained revisions say. An approximate marker says only that it changed.
 */
export function editMarkerText(marker: RunWorkflowEditMarker, now?: Date): string {
  const who = editSourceLabel(marker.source);
  const when = marker.at === null ? null : formatRunClock(marker.at, now);
  if (marker.approximate || who === null || when === null) {
    return when === null ? "Workflow edited between these runs" : `Workflow edited around ${when}`;
  }
  return `Edited by ${who} at ${when}`;
}

/** Whether one step of a run took clearly longer than it usually does. */
export function isSlowStep(step: RunWorkflowStep): boolean {
  if (step.status !== "passed" || step.usualMs === null || step.usualMs <= 0) return false;
  return step.durationMs >= step.usualMs * STEP_SLOWER_RATIO && step.durationMs - step.usualMs >= STEP_SLOWER_MIN_DELTA_MS;
}

/** One step in words, for its bar's tooltip and the run's accessible summary: "Log in · 340ms · usually 120ms". */
export function stepText(step: RunWorkflowStep, label: string): string {
  const parts = [label, step.status === "failed" ? `failed after ${formatRunDuration(step.durationMs)}` : formatRunDuration(step.durationMs)];
  if (step.usualMs !== null && step.status === "passed") parts.push(`usually ${formatRunDuration(Math.round(step.usualMs))}`);
  return parts.join(" · ");
}

/**
 * The task a failed run is handed to an agent with: which run, where it
 * failed, and where to start reading. The agent is already briefed on the
 * workspace and attached to the workflow; this names the run.
 */
export function handoffPrompt(
  workflowName: string,
  runId: string,
  at: string,
  environmentName: string | null,
  failureMessage: string | null,
): string {
  const where = environmentName === null ? "" : ` on ${environmentName}`;
  const why = failureMessage === null ? "." : `: ${failureMessage}`;
  return (
    `The workflow "${workflowName}" failed its run ${runId} at ${new Date(at).toLocaleString()}${where}${why} ` +
    `Find out why: start with workflows_debugContext for that run. If the workflow is wrong, fix it; ` +
    `if the API changed instead, tell me what changed.`
  );
}
