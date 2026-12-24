import type { CodeFolder } from "@shared/types/CodeFolder";

/** The same branch to APIWeave, which refuses two names differing only in case. */
export const sameBranch = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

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
