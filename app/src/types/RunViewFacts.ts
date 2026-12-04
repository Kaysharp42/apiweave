import type { Run } from "@shared/types/Run";
import type { RunSummary } from "@shared/types/RunSummary";

/** What the run view's header shows about one run, read from the list row or the full record. */
export interface RunViewFacts {
  readonly status: RunSummary["status"];
  readonly createdAt: string | null;
  readonly duration: Run["duration"];
  readonly trigger: RunSummary["trigger"] | undefined;
  readonly resumeFromRunId: string | null;
  readonly failedCount: number;
  readonly iteration: RunSummary["iteration"];
}
