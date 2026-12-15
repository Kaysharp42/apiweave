import type { RunOverviewFilter } from "./RunOverviewFilter";
import type { RunOverviewSort } from "./RunOverviewSort";

export interface RunOverviewViewPrefs {
  readonly filter: RunOverviewFilter;
  readonly sort: RunOverviewSort;
}
