import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { RunOverviewPrefsState } from "../types/RunOverviewPrefsState";
import type { RunOverviewViewPrefs } from "../types/RunOverviewViewPrefs";
import { keptAs } from "../utils/pageStorage";

const DEFAULT_PREFS: RunOverviewViewPrefs = { filter: "all", sort: "latest", tab: "workflows", operationsFilter: "all" };

/** The Home page's tab, filters and sort, kept per workspace in the page's memory. */
const useRunOverviewPrefsStore = create<RunOverviewPrefsState>()(
  persist(
    (set) => ({
      byWorkspace: {},

      setFilter: (workspaceId, filter) =>
        set((state) => ({
          byWorkspace: {
            ...state.byWorkspace,
            [workspaceId]: { ...(state.byWorkspace[workspaceId] ?? DEFAULT_PREFS), filter },
          },
        })),

      setSort: (workspaceId, sort) =>
        set((state) => ({
          byWorkspace: {
            ...state.byWorkspace,
            [workspaceId]: { ...(state.byWorkspace[workspaceId] ?? DEFAULT_PREFS), sort },
          },
        })),

      setTab: (workspaceId, tab) =>
        set((state) => ({
          byWorkspace: {
            ...state.byWorkspace,
            [workspaceId]: { ...(state.byWorkspace[workspaceId] ?? DEFAULT_PREFS), tab },
          },
        })),

      setOperationsFilter: (workspaceId, operationsFilter) =>
        set((state) => ({
          byWorkspace: {
            ...state.byWorkspace,
            [workspaceId]: { ...(state.byWorkspace[workspaceId] ?? DEFAULT_PREFS), operationsFilter },
          },
        })),
    }),
    keptAs<RunOverviewPrefsState>("apiweave:v1:runOverviewPrefs"),
  ),
);

export default useRunOverviewPrefsStore;
