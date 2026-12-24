import { useState } from "react";
import { git } from "../utils/apiweaveClient";
import { errorText } from "../utils/gitRemote";
import { settleWorkspaceTabs } from "../utils/confirmCloseWorkspaceTabs";
import { confirmLeaveBranch } from "../stores/LeaveBranchStore";
import type { SettledEdits } from "../types";

/**
 * Creating a branch and opening it. Starting from another than `openBranch`
 * leaves that one, so unsaved canvas edits are settled first. A refusal is
 * `error`; `onCreated` follows a success.
 */
export function useCreateBranch(
  workspaceId: string,
  openBranch: string,
  onCreated: () => void,
) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (name: string, from: string): Promise<void> => {
    setCreating(true);
    setError(null);
    let edits: SettledEdits | null = null;
    try {
      // The open branch changes its name either way.
      if (!(await confirmLeaveBranch(workspaceId, openBranch, name))) return;
      if (from !== openBranch) {
        edits = await settleWorkspaceTabs(workspaceId);
        if (edits === null) return;
      }
      await git.createBranch(workspaceId, name, from);
      await edits?.discard();
      onCreated();
    } catch (reason) {
      edits?.keep();
      setError(errorText(reason));
    } finally {
      setCreating(false);
    }
  };

  return { creating, error, create };
}
