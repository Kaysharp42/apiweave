import type { RunOperationsFilter } from "./RunOperationsFilter";
import type { RunOverviewFilter } from "./RunOverviewFilter";
import type { RunOverviewSort } from "./RunOverviewSort";
import type { RunOverviewTab } from "./RunOverviewTab";
import type { RunOverviewViewPrefs } from "./RunOverviewViewPrefs";

export interface RunOverviewPrefsState {
  readonly byWorkspace: Readonly<Record<string, RunOverviewViewPrefs>>;
  setFilter: (workspaceId: string, filter: RunOverviewFilter) => void;
  setSort: (workspaceId: string, sort: RunOverviewSort) => void;
  setTab: (workspaceId: string, tab: RunOverviewTab) => void;
  setOperationsFilter: (workspaceId: string, filter: RunOperationsFilter) => void;
}
