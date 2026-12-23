import type { LastPassedVersion } from "./LastPassedVersion";
import type { NodeChange } from "./NodeChange";

/** What `LastPassCompareDialog` shows: the version compared against and what changed since. */
export interface LastPassComparison {
  readonly version: LastPassedVersion;
  /** Who wrote the workflow since the pass, as far as the kept versions say. */
  readonly editors: readonly string[];
  readonly changes: readonly NodeChange[] | null;
  readonly connectionsChanged: boolean;
}
