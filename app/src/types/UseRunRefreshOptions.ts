/** How `useRunRefresh` listens: whether at all, and how long a burst of events may grow before one call. */
export interface UseRunRefreshOptions {
  /** Listen to run events; default true. */
  readonly enabled?: boolean;
  /** Milliseconds a burst coalesces for; default 400. */
  readonly coalesceMs?: number;
}
