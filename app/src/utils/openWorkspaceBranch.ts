import { confirmLeaveBranch } from "../stores/LeaveBranchStore";
import { git } from "./apiweaveClient";
import { settleWorkspaceTabs } from "./confirmCloseWorkspaceTabs";

/**
 * The user opening another branch of a workspace: a working agent is asked
 * about first, then unsaved canvas edits. False when the user stayed; a refusal
 * is thrown.
 */
export async function openWorkspaceBranch(
  workspaceId: string,
  from: string,
  branch: string,
  { deleting = false } = {},
): Promise<boolean> {
  if (!(await confirmLeaveBranch(workspaceId, from, branch, { deleting })))
    return false;
  const edits = await settleWorkspaceTabs(workspaceId);
  if (edits === null) return false;
  try {
    await git.switchBranch(workspaceId, branch);
  } catch (reason) {
    edits.keep();
    throw reason;
  }
  await edits.discard();
  return true;
}
