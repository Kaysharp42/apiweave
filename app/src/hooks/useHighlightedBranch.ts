import { useEffect, useState } from "react";
import { branchEntryKey } from "../utils/branchEntries";
import type { BranchEntry } from "../types";

/**
 * The highlighted row of the branch list, held by name, so a refresh cannot
 * move Enter to another one. `setHighlight(null)` goes back to the first row.
 */
export function useHighlightedBranch(
  entries: readonly BranchEntry[],
  query: string,
) {
  const [highlight, setHighlight] = useState<string | null>(null);
  const activeIndex = Math.max(
    0,
    entries.findIndex((entry) => branchEntryKey(entry) === highlight),
  );
  const activeEntry = entries[activeIndex];
  const activeKey =
    activeEntry === undefined ? null : branchEntryKey(activeEntry);
  const exact =
    entries[0]?.kind === "branch" && entries[0].branch.name === query.trim();

  // A branch named exactly what is typed takes the highlight when it appears.
  useEffect(() => {
    if (exact) setHighlight(null);
  }, [exact]);
  useEffect(() => {
    if (activeKey !== null && activeKey !== highlight) setHighlight(activeKey);
  }, [activeKey, highlight]);

  return { activeIndex, setHighlight };
}
