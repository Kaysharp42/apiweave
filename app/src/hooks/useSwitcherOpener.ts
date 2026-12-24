import { useRef, useState } from "react";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { errorText } from "../utils/gitRemote";
import { openWorkspaceBranch } from "../utils/openWorkspaceBranch";
import { restoreSwitcherFocus } from "../utils/focusWorkspaceSwitcherTrigger";
import type { Workspace } from "../types/Workspace";

/**
 * Leaving the switcher: dismissed, for another workspace, or for a branch of
 * one. While a branch is being opened `switching` is set and nothing else is.
 */
export function useSwitcherOpener(currentId: string | null) {
  const { switchTo } = useWorkspace();
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const switching = useRef(false);

  const dismiss = (): void => {
    if (switching.current) return;
    close();
    restoreSwitcherFocus();
  };

  const open = (workspace: Workspace): void => {
    if (switching.current) return;
    if (workspace.workspaceId !== currentId) switchTo(workspace.slug);
    dismiss();
  };

  /** Open the branch, then move to its workspace: one click from anywhere to anywhere. */
  const openBranch = async (
    workspace: Workspace,
    branch: string,
    openBranchName: string,
  ): Promise<void> => {
    if (switching.current) return;
    switching.current = true;
    setBusy(branch);
    setError(null);
    let switched = false;
    try {
      switched =
        branch === openBranchName ||
        (await openWorkspaceBranch(
          workspace.workspaceId,
          openBranchName,
          branch,
        ));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      switching.current = false;
      setBusy(null);
    }
    if (switched) open(workspace);
  };

  const clearError = (): void => setError(null);

  return { busy, error, clearError, switching, dismiss, open, openBranch };
}
