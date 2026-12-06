import type { Run } from "@shared/types/Run";

/** One run's full record, fetched for the timeline. */
export interface UseRunRecordResult {
  readonly run: Run | null;
  readonly loading: boolean;
  readonly error: string | null;
  /** Fetch the same run again after a failure. */
  readonly retry: () => void;
}
