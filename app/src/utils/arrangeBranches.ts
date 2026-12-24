import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { BranchEntry } from "../types";

/**
 * Where the rows `branchEntries` gave fall in the switcher's lists: the open
 * branch off the main one (`cardAt`, -1 for none) and the run of branches that
 * are only on the remote (`firstRemote` to `remoteEnd`, -1 for none).
 */
export function arrangeBranches(
  entries: readonly BranchEntry[],
  status: WorkspaceGitStatus,
  query: string,
  codeBranch: string | null = null,
) {
  const listedFirst = [
    query.trim(),
    status.branch,
    status.baseBranch,
    codeBranch,
  ];
  const isRemote = (entry: BranchEntry): boolean =>
    entry.kind === "branch" &&
    !entry.branch.local &&
    !listedFirst.includes(entry.branch.name);
  const isCard = (entry: BranchEntry): boolean =>
    entry.kind === "branch" &&
    entry.branch.name === status.branch &&
    status.branch !== status.baseBranch;
  const firstRemote = entries.findIndex(isRemote);
  const cardAt = entries.findIndex(isCard);
  const card = entries[cardAt];
  return {
    cardAt,
    // Edits not yet committed are not on the main branch.
    cardMerged:
      card?.kind === "branch" &&
      card.branch.merged === true &&
      !status.uncommitted,
    firstRemote,
    remoteEnd: firstRemote + entries.filter(isRemote).length,
  };
}
