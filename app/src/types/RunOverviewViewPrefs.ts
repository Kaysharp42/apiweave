import type { RunOverviewFilter } from "./RunOverviewFilter";
import type { RunOperationsFilter } from "./RunOperationsFilter";
import type { RunOverviewSort } from "./RunOverviewSort";
import type { RunOverviewTab } from "./RunOverviewTab";

export interface RunOverviewViewPrefs {
  readonly filter: RunOverviewFilter;
  readonly sort: RunOverviewSort;
  readonly tab: RunOverviewTab;
  readonly operationsFilter: RunOperationsFilter;
}
