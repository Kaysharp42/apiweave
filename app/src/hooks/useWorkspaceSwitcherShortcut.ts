import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { WORKSPACE_SWITCHER_TRIGGER } from "../utils/focusWorkspaceSwitcherTrigger";
import useKeyboardShortcuts from "./useKeyboardShortcuts";

/** Any dialog but the floating sidebar, which holds the switcher's own button. */
function isDialogOpen(): boolean {
  return [
    ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
  ].some(
    (dialog) =>
      dialog.querySelector(`[${WORKSPACE_SWITCHER_TRIGGER}]`) === null,
  );
}

/** Ctrl+Shift+B, mounted by the shell so it works on every route and with the sidebar collapsed. */
export function useWorkspaceSwitcherShortcut(): void {
  useKeyboardShortcuts({
    onSwitchBranch: () => {
      if (!isDialogOpen()) useWorkspaceSwitcherStore.getState().openMenu();
    },
  });
}
