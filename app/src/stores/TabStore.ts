import { create } from "zustand";
import type { Viewport } from "@xyflow/react";
import { canonicalJson } from "../utils/canonicalJson";
import type { WorkspaceTab } from "../types/WorkspaceTab";
import type { TabSaveState } from "../types/TabSaveState";
import type { Workflow } from "../types/Workflow";

interface TabStoreState {
  /**
   * Every open tab, from every workspace visited this session. Tabs are kept
   * rather than dropped on a workspace switch so switching back restores what
   * was open — including tabs with unsaved edits, which closing would discard.
   * Views read their own workspace's slice through `useWorkspaceTabs`.
   */
  tabs: WorkspaceTab[];
  /** Last active tab per workspace, so a switch back lands where it left. */
  activeTabIdByWorkspace: Record<string, string | null>;
  openTab: (workflow: Workflow) => void;
  setActive: (id: string) => void;
  closeTab: (id: string) => void;
  closeOthers: (id: string) => void;
  /** Closes the tabs opened after this one, scoped to its workspace. */
  closeToRight: (id: string) => void;
  /** Scoped to one workspace, or every workspace when the id is omitted. */
  closeAll: (workspaceId?: string) => void;
  markDirty: (id: string) => void;
  /**
   * Clears the unsaved flag and any draft: the tab now matches its workflow.
   * A refused save's "failed" report goes with them, because nothing is left
   * unsaved for it to describe (e.g. "Load latest" after a conflict). A save in
   * flight keeps its "saving" report; its own answer clears it.
   */
  markClean: (id: string) => void;
  /**
   * Reports a save's progress for the status bar, display-only. `null` clears
   * the field; `isDirty` is what still says whether anything remains unsaved.
   * A no-op when the value is already the requested one.
   */
  setSaveState: (id: string, state: TabSaveState | null) => void;
  /**
   * Keeps (or, with null, drops) the content a canvas leaves unsaved as it
   * unmounts. A kept draft marks the tab dirty; dropping one marks it clean.
   */
  stashDraft: (id: string, draft: Workflow | null) => void;
  renameTab: (id: string, name: string) => void;
  /**
   * Remembers where the canvas of one tab was left, so showing the tab again
   * restores that view rather than recomputing an opening one. Memory only.
   */
  setTabViewport: (id: string, viewport: Viewport) => void;
  /**
   * Records a server copy on the tabs with this workflow id. A clean tab takes
   * it whole. A tab with unsaved work takes it as its new base only when its
   * nodes, edges, variables, browser settings and selected environment still
   * match the base (ignoring the environment when the workspace changed); a kept
   * draft keeps its content on top of the copy's revision and metadata. Otherwise the old
   * base stays, so the next save reports a conflict.
   */
  updateTabWorkflow: (workflowId: string, workflow: Workflow) => void;
  /**
   * Adopts a workflow as the tab's new base even while dirty: its own save's
   * answer, a write it made itself, or a server snapshot the canvas is
   * replacing itself with.
   */
  replaceTabWorkflow: (workflowId: string, workflow: Workflow) => void;
  activateNextTab: (workspaceId: string) => void;
  activatePrevTab: (workspaceId: string) => void;
}

/**
 * The tabs of one workspace, in the order they were opened.
 *
 * Cycling and close-neighbour selection are relative to what the user can
 * actually see, so both are computed from this slice rather than from the flat
 * list that spans workspaces.
 */
const tabsIn = (tabs: readonly WorkspaceTab[], workspaceId: string): WorkspaceTab[] =>
  tabs.filter((t) => t.workspaceId === workspaceId);

/** One tab, its workspace's sibling list, and its position in that list. */
function locateTab(
  tabs: readonly WorkspaceTab[],
  id: string,
): { tab: WorkspaceTab; siblings: WorkspaceTab[]; index: number } | null {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return null;
  const siblings = tabsIn(tabs, tab.workspaceId);
  return { tab, siblings, index: siblings.findIndex((t) => t.id === id) };
}

/** Apply `patch` to the one tab with this id; every other row is untouched. */
function patchTabs(
  tabs: readonly WorkspaceTab[],
  id: string,
  patch: (tab: WorkspaceTab) => WorkspaceTab,
): WorkspaceTab[] {
  return tabs.map((t) => (t.id === id ? patch(t) : t));
}

/**
 * Whether `server` carries the same saved content as `base`: the same nodes,
 * edges, variables, browser settings, layout and selected environment. A workspace move clears the
 * environment, which belonged to the old workspace, so it is ignored there.
 */
function sameSavedContent(base: Workflow, server: Workflow): boolean {
  const moved = base.workspaceId !== server.workspaceId;
  const content = (workflow: Workflow) =>
    canonicalJson([
      workflow.nodes,
      workflow.edges,
      workflow.variables,
      workflow.browser ?? {},
      workflow.canvasLayout ?? null,
      moved ? null : (workflow.selectedEnvironmentId ?? null),
    ]);
  return content(base) === content(server);
}

/**
 * Records a server copy on a tab. A clean tab takes it whole. A tab with
 * unsaved work takes it as the new base only when its content still matches
 * the base: the base moves to the copy's revision and metadata, and a kept
 * draft carries the copy's revision, name, project and workspace with the
 * draft's own content on top. Different content leaves the old base in place,
 * so the next save reports a conflict.
 */
function withServerCopy(tab: WorkspaceTab, workflow: Workflow): WorkspaceTab {
  const next: WorkspaceTab = {
    ...tab,
    name: workflow.name || tab.name,
    workspaceId: workflow.workspaceId,
  };
  const base = tab.workflow;
  if (!base || (!tab.isDirty && !tab.draft)) return { ...next, workflow };
  if (!sameSavedContent(base, workflow)) {
    next.workflow = { ...base, workspaceId: workflow.workspaceId };
    return next;
  }
  next.workflow = workflow;
  if (tab.draft) {
    const { nodes, edges, variables, browser, canvasLayout, selectedEnvironmentId } = tab.draft;
    const moved = base.workspaceId !== workflow.workspaceId;
    next.draft = {
      ...workflow,
      nodes,
      edges,
      variables,
      browser,
      canvasLayout,
      selectedEnvironmentId: moved
        ? workflow.selectedEnvironmentId
        : selectedEnvironmentId,
    };
  }
  return next;
}

/** The active-id map with one workspace pointing at `tabId`. */
function withActiveTab(
  activeTabIdByWorkspace: Record<string, string | null>,
  workspaceId: string,
  tabId: string | null,
): Record<string, string | null> {
  return { ...activeTabIdByWorkspace, [workspaceId]: tabId };
}

/** Keep the tabs `keep` accepts, and leave `workspaceId` on `nextActive`. */
function closeTabs(
  tabs: readonly WorkspaceTab[],
  keep: (tab: WorkspaceTab) => boolean,
  activeTabIdByWorkspace: Record<string, string | null>,
  workspaceId: string,
  nextActive: string | null,
): {
  tabs: WorkspaceTab[];
  activeTabIdByWorkspace: Record<string, string | null>;
} {
  return {
    tabs: tabs.filter(keep),
    activeTabIdByWorkspace: withActiveTab(
      activeTabIdByWorkspace,
      workspaceId,
      nextActive,
    ),
  };
}

/**
 * The state change that patches one tab, or the state untouched when the tab
 * is gone or `skip` says the patch would change nothing.
 */
function patchOne(
  state: TabStoreState,
  id: string,
  skip: (tab: WorkspaceTab) => boolean,
  patch: (tab: WorkspaceTab) => WorkspaceTab,
): TabStoreState | { tabs: WorkspaceTab[] } {
  const target = state.tabs.find((t) => t.id === id);
  if (!target || skip(target)) return state;
  return { tabs: patchTabs(state.tabs, id, patch) };
}

const useTabStore = create<TabStoreState>()((set, get) => {
  /** The current snapshot plus the tab this action targets, or null. */
  const tabContext = (id: string) => {
    const { tabs, activeTabIdByWorkspace } = get();
    const located = locateTab(tabs, id);
    return located ? { ...located, tabs, activeTabIdByWorkspace } : null;
  };

  /** Move a workspace's active tab `offset` places around its sibling list. */
  const activateByOffset = (workspaceId: string, offset: number): void => {
    const { tabs, activeTabIdByWorkspace } = get();
    const scoped = tabsIn(tabs, workspaceId);
    if (scoped.length <= 1) return;
    const index = scoped.findIndex(
      (t) => t.id === activeTabIdByWorkspace[workspaceId],
    );
    const nextTab =
      scoped[(Math.max(index, 0) + offset + scoped.length) % scoped.length];
    if (!nextTab) return;
    set({
      activeTabIdByWorkspace: withActiveTab(
        activeTabIdByWorkspace,
        workspaceId,
        nextTab.id,
      ),
    });
  };

  return {
    tabs: [],
    activeTabIdByWorkspace: {},

    openTab: (workflow: Workflow) => {
      const { tabs } = get();
      const existing = tabs.find((t) => t.workflowId === workflow.workflowId);

      if (existing) {
        set((s) => ({
          activeTabIdByWorkspace: withActiveTab(
            s.activeTabIdByWorkspace,
            workflow.workspaceId,
            existing.id,
          ),
          tabs: s.tabs.map((t) =>
            t.workflowId === workflow.workflowId ? withServerCopy(t, workflow) : t,
          ),
        }));
        return;
      }

      const newTab: WorkspaceTab = {
        id: workflow.workflowId,
        workflowId: workflow.workflowId,
        workspaceId: workflow.workspaceId,
        name: workflow.name || "Untitled",
        workflow,
        isDirty: false,
      };

      set((s) => ({
        tabs: [...s.tabs, newTab],
        activeTabIdByWorkspace: withActiveTab(
          s.activeTabIdByWorkspace,
          newTab.workspaceId,
          newTab.id,
        ),
      }));
    },

    setActive: (id: string) =>
      set((s) => {
        const located = locateTab(s.tabs, id);
        if (!located) return s;
        return {
          activeTabIdByWorkspace: withActiveTab(
            s.activeTabIdByWorkspace,
            located.tab.workspaceId,
            id,
          ),
        };
      }),

    closeTab: (id: string) => {
      const context = tabContext(id);
      if (!context) return;
      const { tabs, tab, siblings, index, activeTabIdByWorkspace } = context;
      const remaining = siblings.filter((t) => t.id !== id);

      let nextActive = activeTabIdByWorkspace[tab.workspaceId] ?? null;
      if (nextActive === id) {
        const successor =
          index < remaining.length ? remaining[index] : remaining[remaining.length - 1];
        nextActive = successor?.id ?? null;
      }

      set(
        closeTabs(
          tabs,
          (t) => t.id !== id,
          activeTabIdByWorkspace,
          tab.workspaceId,
          nextActive,
        ),
      );
    },

    closeOthers: (id: string) => {
      const context = tabContext(id);
      if (!context) return;
      const { tabs, tab, activeTabIdByWorkspace } = context;
      set(
        closeTabs(
          tabs,
          (t) => t.workspaceId !== tab.workspaceId || t.id === id,
          activeTabIdByWorkspace,
          tab.workspaceId,
          id,
        ),
      );
    },

    closeToRight: (id: string) => {
      const context = tabContext(id);
      if (!context) return;
      const { tabs, tab, siblings, index, activeTabIdByWorkspace } = context;
      if (index === -1) return;

      const closing = new Set(siblings.slice(index + 1).map((t) => t.id));
      if (closing.size === 0) return;

      const active = activeTabIdByWorkspace[tab.workspaceId] ?? null;
      set(
        closeTabs(
          tabs,
          (t) => !closing.has(t.id),
          activeTabIdByWorkspace,
          tab.workspaceId,
          active !== null && closing.has(active) ? id : active,
        ),
      );
    },

    closeAll: (workspaceId?: string) =>
      set((s) => {
        if (workspaceId === undefined) {
          return { tabs: [], activeTabIdByWorkspace: {} };
        }
        const activeTabIdByWorkspace = { ...s.activeTabIdByWorkspace };
        delete activeTabIdByWorkspace[workspaceId];
        return {
          tabs: s.tabs.filter((t) => t.workspaceId !== workspaceId),
          activeTabIdByWorkspace,
        };
      }),

    markDirty: (id: string) =>
      set((s) =>
        patchOne(
          s,
          id,
          (t) => t.isDirty,
          (t) => ({ ...t, isDirty: true }),
        ),
      ),

    markClean: (id: string) =>
      set((s) =>
        patchOne(
          s,
          id,
          (t) => !t.isDirty && !t.draft && t.saveState !== "failed",
          (t) => {
            const clean: WorkspaceTab = { ...t, isDirty: false };
            delete clean.draft;
            if (clean.saveState === "failed") delete clean.saveState;
            return clean;
          },
        ),
      ),

    setSaveState: (id: string, state: TabSaveState | null) =>
      set((s) =>
        patchOne(
          s,
          id,
          (t) => (t.saveState ?? null) === state,
          (t) => {
            const next: WorkspaceTab = { ...t };
            if (state === null) {
              delete next.saveState;
            } else {
              next.saveState = state;
            }
            return next;
          },
        ),
      ),

    stashDraft: (id: string, draft: Workflow | null) => {
      if (draft === null) {
        get().markClean(id);
        return;
      }
      set((s) => ({
        tabs: patchTabs(s.tabs, id, (t) => ({ ...t, draft, isDirty: true })),
      }));
    },

    renameTab: (id: string, name: string) =>
      set((s) => ({ tabs: patchTabs(s.tabs, id, (t) => ({ ...t, name })) })),

    setTabViewport: (id: string, viewport: Viewport) =>
      set((s) => ({ tabs: patchTabs(s.tabs, id, (t) => ({ ...t, viewport })) })),

    updateTabWorkflow: (workflowId: string, workflow: Workflow) =>
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.workflowId === workflowId ? withServerCopy(t, workflow) : t,
        ),
      })),

    replaceTabWorkflow: (workflowId: string, workflow: Workflow) =>
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.workflowId === workflowId ? { ...t, name: workflow.name, workflow } : t,
        ),
      })),

    activateNextTab: (workspaceId: string) => activateByOffset(workspaceId, 1),

    activatePrevTab: (workspaceId: string) => activateByOffset(workspaceId, -1),
  };
});

export default useTabStore;
