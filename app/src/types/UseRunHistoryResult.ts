import type { ReportFormat } from "@shared/types/ReportFormat";
import type { RunSummary } from "@shared/types/RunSummary";
import type { RunDeleteTarget } from "./RunDeleteTarget";

/** The state and calls the run history list is built on. */
export interface UseRunHistoryResult {
  readonly runs: readonly RunSummary[];
  readonly nextCursor: string | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  /** The delete a confirm dialog is asking about, if any. */
  readonly pendingDelete: RunDeleteTarget | null;
  /** Fetch the next page and append it. */
  readonly loadMore: () => void;
  /** Fetch page 1 again — after a delete, a clear, or a new run. */
  readonly refresh: () => void;
  /** Ask for confirmation before deleting one run or clearing the list. */
  readonly requestDelete: (target: RunDeleteTarget) => void;
  /** Dismiss the pending delete without doing it. */
  readonly cancelDelete: () => void;
  /** Delete or clear the pending target, then refresh. */
  readonly confirmDelete: () => Promise<void>;
  /** Delete one run and its results, then refresh. */
  readonly deleteRun: (runId: string) => Promise<void>;
  /** Delete every finished run of the workflow, then refresh. */
  readonly clearHistory: () => Promise<void>;
  /** Download a finished run's report; nothing is kept on disk. */
  readonly exportReport: (runId: string, format: ReportFormat) => Promise<void>;
}
