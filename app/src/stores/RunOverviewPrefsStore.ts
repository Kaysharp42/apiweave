import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { RunOverviewPrefsState } from "../types/RunOverviewPrefsState";
import type { RunOverviewViewPrefs } from "../types/RunOverviewViewPrefs";

const DEFAULT_PREFS: RunOverviewViewPrefs = { filter: "all", sort: "latest" };

/** The Home page's filter and sort, kept per workspace in localStorage. */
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
    }),
    { name: "apiweave:v1:runOverviewPrefs" },
  ),
);

export default useRunOverviewPrefsStore;
