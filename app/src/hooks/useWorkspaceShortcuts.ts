import useTabStore from "../stores/TabStore";
import { confirmCloseTabs } from "../stores/PendingEditsStore";
import useNavigationStore from "../stores/NavigationStore";
import useShortcutsHelpStore from "../stores/ShortcutsHelpStore";
import useKeyboardShortcuts from "./useKeyboardShortcuts";
import { AUTO_RAIL_QUERY } from "./useSidebarChrome";
import { useScopeContext } from "./useScopeContext";
import { useWorkspaceTabs } from "./useWorkspaceTabs";

/**
 * The workspace's keyboard shortcuts: new workflow, close/cycle tabs, sidebar
 * and the shortcuts sheet. Disabled while a page route covers the canvas — see
 * `useKeyboardShortcuts`.
 */
export function useWorkspaceShortcuts(
  enabled: boolean,
  onNewWorkflow: () => void,
): void {
  const { closeTab, activateNextTab, activatePrevTab } = useTabStore();
  const { workspaceId } = useScopeContext();
  const { activeTabId } = useWorkspaceTabs();

  useKeyboardShortcuts({
    enabled,
    onNewWorkflow,
    onCloseTab: () => {
      if (!activeTabId) return;
      void confirmCloseTabs([activeTabId]).then((ok) => {
        if (ok) closeTab(activeTabId);
      });
    },
    onNextTab: () => {
      if (workspaceId) activateNextTab(workspaceId);
    },
    onPrevTab: () => {
      if (workspaceId) activatePrevTab(workspaceId);
    },
    // While the viewport forces the rail, the preference has no visible effect,
    // so the shortcut opens and closes the overlay instead — the same thing the
    // rail's own toggle does there (`useSidebarChrome`).
    onToggleSidebar: () => {
      const nav = useNavigationStore.getState();
      const autoRail =
        typeof window.matchMedia === "function" &&
        window.matchMedia(AUTO_RAIL_QUERY).matches;
      if (autoRail) nav.toggleSidebarOverlay();
      else nav.toggleNavBarCollapse();
    },
    onShowShortcutsHelp: () => useShortcutsHelpStore.getState().open(),
  });
}
