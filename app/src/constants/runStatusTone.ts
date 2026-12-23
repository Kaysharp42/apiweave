import type { RunStatusTone } from "../types/RunStatusTone";

/** The ink a status line is written in. */
export const RUN_STATUS_TONE_TEXT: Record<RunStatusTone, string> = {
  success: "text-status-success",
  error: "text-status-error",
  warning: "text-status-warning",
  running: "text-status-running",
  neutral: "text-text-secondary",
};
