import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { BranchEntry } from "../types";

/**
 * The branch rows for what is typed: the branch named exactly that, the open
 * branch (when it is not main), main, this device's others, then those only
 * the remote has. A name no branch has exactly ends with the row that creates
 * it.
 */
/** What a row is, whatever its position: the list reorders as it is refreshed. */
export function branchEntryKey(entry: BranchEntry): string {
  return entry.kind === "create"
    ? `create:${entry.name}`
    : `branch:${entry.branch.name}`;
}

export function branchEntries(
  branches: readonly WorkspaceBranch[],
  status: WorkspaceGitStatus,
  query: string,
  codeBranch: string | null = null,
): readonly BranchEntry[] {
  const typed = query.trim();
  const all = branches.some((branch) => branch.name === status.branch)
    ? branches
    : [
        { name: status.branch, local: true, lastAuthor: "", lastCommitAt: "" },
        ...branches,
      ];
  const rank = (branch: WorkspaceBranch): number => {
    if (branch.name === typed) return -1;
    if (branch.name === status.branch)
      return branch.name === status.baseBranch ? 1 : 0;
    // The code's branch comes right after the open one.
    if (branch.name === codeBranch)
      return status.branch === status.baseBranch ? 1.5 : 0.5;
    if (branch.name === status.baseBranch) return 1;
    return branch.local ? 2 : 3;
  };
  const entries: BranchEntry[] = all
    .filter((branch) =>
      branch.name.toLowerCase().includes(typed.toLowerCase()),
    )
    .sort((a, b) => rank(a) - rank(b))
    .map((branch) => ({ kind: "branch", branch }));
  if (typed !== "" && !all.some((branch) => branch.name === typed))
    entries.push({ kind: "create", name: typed });
  return entries;
}
