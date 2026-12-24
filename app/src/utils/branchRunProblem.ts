import type { BranchReviewRun } from "@shared/types/BranchReviewRun";

const STILL_RUNNING: readonly string[] = ["running", "pending"];

/** Why a workflow's last run on the branch does not count as passed, or null when it does. */
export function branchRunProblem(run: BranchReviewRun | null): string | null {
  if (run === null) return "has not run on this branch";
  if (run.editedSince) return "was edited since its last run";
  if (run.status === "completed") return null;
  return STILL_RUNNING.includes(run.status)
    ? "is still running"
    : "did not pass its last run";
}
