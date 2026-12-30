import { create } from "zustand";
import type { Workflow } from "../types/Workflow";
import type { WorkflowListItem } from "../types/WorkflowListItem";
import type { SidebarState } from "../types/SidebarState";
import { toWorkflowListItem } from "../utils/toWorkflowListItem";
import { apiweave } from "../utils/apiweaveClient";
import { getLogger } from "../utils/logger";

const sidebarLog = getLogger("SidebarStore");

const useSidebarStore = create<SidebarState>()((set, get) => ({
  workflows: [],
  allWorkflows: [],
  projects: [],

  isRefreshing: false,
  workflowsFailed: false,
  projectsFailed: false,
  searchQuery: "",

  workflowVersion: 0,
  projectVersion: 0,
  activeWorkspaceId: null,

  setSearchQuery: (q: string) => set({ searchQuery: q }),

  signalWorkflowsRefresh: () =>
    set((s) => ({ workflowVersion: s.workflowVersion + 1 })),

  applyWorkflowChange: (workflow: Workflow) =>
    set((s) => {
      const id = workflow.workflowId;
      const inWorkflows = s.workflows.some((w) => w.workflowId === id);
      const inAllWorkflows = s.allWorkflows.some((w) => w.workflowId === id);
      // Cached in neither list: nothing on screen is stale.
      if (!inWorkflows && !inAllWorkflows) {
        return { workflows: s.workflows, allWorkflows: s.allWorkflows };
      }

      const inWorkspace =
        s.activeWorkspaceId === null ||
        workflow.workspaceId === s.activeWorkspaceId;
      // `fetchWorkflows` passes includeAttached: false, so the flat list holds
      // unattached rows only, while `allWorkflows` holds every row in the
      // workspace. A change can therefore carry a row out of one list, out of
      // both, or into one — patching in place only covers the first two.
      const belongsInWorkflows =
        inWorkspace && (workflow.collectionId ?? null) === null;

      // Detaching a row from its project makes it newly eligible for the flat
      // list, and its position there follows server ordering — only a refetch
      // can place it correctly.
      if (belongsInWorkflows && !inWorkflows) {
        return { workflowVersion: s.workflowVersion + 1 };
      }

      const row = toWorkflowListItem(workflow);
      const merge = (rows: WorkflowListItem[], keep: boolean): WorkflowListItem[] =>
        keep
          ? rows.map((w) => (w.workflowId === id ? row : w))
          : rows.filter((w) => w.workflowId !== id);

      return {
        workflows: inWorkflows
          ? merge(s.workflows, belongsInWorkflows)
          : s.workflows,
        // A row that moved into a project is what tells why the flat list is empty.
        allWorkflows: inAllWorkflows
          ? merge(s.allWorkflows, inWorkspace)
          : inWorkspace && !belongsInWorkflows
            ? [...s.allWorkflows, row]
            : s.allWorkflows,
      };
    }),

  signalProjectsRefresh: () =>
    set((s) => ({ projectVersion: s.projectVersion + 1 })),

  setActiveWorkspaceId: (workspaceId: string | null) => {
    const prev = get().activeWorkspaceId;
    if (prev === workspaceId) return;
    set({
      activeWorkspaceId: workspaceId,
      workflows: [],
      allWorkflows: [],
      projects: [],
      isRefreshing: false,
      workflowsFailed: false,
      projectsFailed: false,
    });
    if (workspaceId) {
      void get().fetchProjects();
      void get().fetchWorkflows();
    }
  },

  // The workspace's unattached workflows, all of them: the list handler does
  // not page.
  fetchWorkflows: async () => {
    const { activeWorkspaceId } = get();
    if (!activeWorkspaceId) {
      set({ isRefreshing: false });
      return;
    }

    try {
      const data = await apiweave.workflows.listItems(activeWorkspaceId, false);
      // An empty list may only mean that every workflow is in a project.
      const all = data.items.length === 0 ? await apiweave.workflows.listItems(activeWorkspaceId, true) : null;
      // Switched workspace while this was in flight: its rows belong to the old one.
      if (get().activeWorkspaceId !== activeWorkspaceId) return;
      set({
        workflows: [...data.items],
        ...(all && { allWorkflows: [...all.items] }),
        workflowsFailed: false,
        isRefreshing: false,
      });
    } catch (err) {
      sidebarLog.error("error fetching workflows", err);
      if (get().activeWorkspaceId === activeWorkspaceId) set({ workflowsFailed: true, isRefreshing: false });
    }
  },

  fetchProjects: async () => {
    const { activeWorkspaceId } = get();
    if (!activeWorkspaceId) return;
    try {
      const data = await apiweave.projects.list(activeWorkspaceId);
      // Switched workspace while this was in flight: its rows belong to the old one.
      if (get().activeWorkspaceId !== activeWorkspaceId) return;
      set({ projects: [...data.items], projectsFailed: false, isRefreshing: false });
    } catch (err) {
      sidebarLog.error("error fetching projects", err);
      if (get().activeWorkspaceId === activeWorkspaceId) set({ projectsFailed: true, isRefreshing: false });
    }
  },

  refreshAll: async (selectedNav: string) => {
    set({ isRefreshing: true });
    const { fetchWorkflows, fetchProjects, fetchAllWorkflows } = get();
    // Home shows the workflow list beside it.
    if (selectedNav === "workflows" || selectedNav === "home") {
      await fetchWorkflows();
    } else if (selectedNav === "projects") {
      await fetchProjects();
      await fetchAllWorkflows();
    } else {
      set({ isRefreshing: false });
    }
  },

  fetchAllWorkflows: async () => {
    const { activeWorkspaceId } = get();
    if (!activeWorkspaceId) {
      set({ isRefreshing: false });
      return;
    }
    try {
      const data = await apiweave.workflows.listItems(activeWorkspaceId, true);
      // Switched workspace while this was in flight: its rows belong to the old one.
      if (get().activeWorkspaceId !== activeWorkspaceId) return;
      set({ allWorkflows: [...data.items], workflowsFailed: false, isRefreshing: false });
    } catch (err) {
      sidebarLog.error("error fetching workflows", err);
      if (get().activeWorkspaceId === activeWorkspaceId) set({ workflowsFailed: true, isRefreshing: false });
    }
  },

  setIsRefreshing: (v: boolean) => set({ isRefreshing: v }),
}));

export default useSidebarStore;
