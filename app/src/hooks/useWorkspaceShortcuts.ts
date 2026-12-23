import { useLocation } from "react-router";
import useTabStore from "../stores/TabStore";
import { confirmCloseTabs } from "../stores/PendingEditsStore";
import useShortcutsHelpStore from "../stores/ShortcutsHelpStore";
import useKeyboardShortcuts from "./useKeyboardShortcuts";
import { useScopeContext } from "./useScopeContext";
import { useWorkspaceTabs } from "./useWorkspaceTabs";
import { isHomeRoute } from "../utils/isHomeRoute";

/**
 * The canvas's keyboard shortcuts: new workflow, close/cycle tabs and the
 * shortcuts sheet. Disabled while a page route covers the canvas — see
 * `useKeyboardShortcuts` — except that Ctrl+N still opens the new-workflow
 * prompt on Home. The sidebar's Ctrl+B is a shell shortcut and lives in
 * `useSidebarShortcut`, because it works on those page routes too.
 */
export function useWorkspaceShortcuts(
  enabled: boolean,
  onNewWorkflow: () => void,
): void {
  const { closeTab, activateNextTab, activatePrevTab } = useTabStore();
  const { workspaceId } = useScopeContext();
  const { activeTabId } = useWorkspaceTabs();
  const onHome = isHomeRoute(useLocation().pathname);

  useKeyboardShortcuts({
    enabled: enabled || onHome,
    onNewWorkflow,
    // Everything else belongs to the canvas, not to Home.
    ...(enabled
      ? {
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
        }
      : {}),
    onShowShortcutsHelp: () => useShortcutsHelpStore.getState().open(),
  });
}
