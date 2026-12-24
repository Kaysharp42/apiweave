import type { CodeFolder } from "@shared/types/CodeFolder";

/**
 * The workspace's branch that goes with the code's: its main one when the code
 * is on its main one, whatever the two are called. Null when no branch can be
 * read.
 */
export function codeBranchIn(
  folder: CodeFolder | null | undefined,
  baseBranch: string,
): string | null {
  if (folder == null || folder.branch === null) return null;
  return folder.onMain ? baseBranch : folder.branch;
}
