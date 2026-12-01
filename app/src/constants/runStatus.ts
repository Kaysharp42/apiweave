import type { RunSummary } from "@shared/types/RunSummary";
import type { StatusBadgeProps } from "../types";

/**
 * One label for a run's status everywhere it is shown. `completed` reads
 * "Passed" (the same state ProjectRunPanel used to call "Passed" and the
 * history modal "Completed"); `cancelled` is the neutral "Cancelled";
 * running is its own amber state, never info blue.
 */
export const RUN_STATUS_BADGE: Record<
  RunSummary["status"] | "skipped",
  { status: StatusBadgeProps["status"]; label: string }
> = {
  pending: { status: "idle", label: "Pending" },
  running: { status: "running", label: "Running" },
  completed: { status: "success", label: "Passed" },
  failed: { status: "error", label: "Failed" },
  cancelled: { status: "skipped", label: "Cancelled" },
  interrupted: { status: "warning", label: "Interrupted" },
  skipped: { status: "skipped", label: "Skipped" },
};

/** A node result's badge, keyed by the run's node status strings. */
export const NODE_RESULT_BADGE: Readonly<
  Record<string, { status: StatusBadgeProps["status"]; label: string }>
> = {
  passed: { status: "success", label: "Passed" },
  failed: { status: "error", label: "Failed" },
  skipped: { status: "skipped", label: "Skipped" },
  running: { status: "running", label: "Running" },
  pending: { status: "idle", label: "Pending" },
};

/**
 * The node result's badge: a known status uses its own label, anything else
 * is an idle badge carrying the raw value rather than inventing a name.
 */
export function nodeResultBadge(status: string): {
  status: StatusBadgeProps["status"];
  label: string;
} {
  return NODE_RESULT_BADGE[status] ?? { status: "idle", label: status };
}
