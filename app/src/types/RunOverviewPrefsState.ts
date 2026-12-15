import type { RunOverviewFilter } from "./RunOverviewFilter";
import type { RunOverviewSort } from "./RunOverviewSort";
import type { RunOverviewViewPrefs } from "./RunOverviewViewPrefs";

export interface RunOverviewPrefsState {
  readonly byWorkspace: Readonly<Record<string, RunOverviewViewPrefs>>;
  setFilter: (workspaceId: string, filter: RunOverviewFilter) => void;
  setSort: (workspaceId: string, sort: RunOverviewSort) => void;
}
