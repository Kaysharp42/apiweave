import type { BranchReview } from "@shared/types/BranchReview";
import type { LoadedBranchReview } from "../types";

const entries = ({ changes, files }: BranchReview) => [...changes, ...files];

/**
 * Which entries of `next` were not on screen before, or are workflows saved
 * again since. A review carries no per-entry content, so an edit of another
 * kind of record or file cannot be told apart and is left unmarked.
 */
export function changedSinceShown(
  shown: LoadedBranchReview,
  next: LoadedBranchReview,
): ReadonlyMap<string, "new" | "edited"> {
  const before = new Map(
    entries(shown.review).map((entry) => [entry.path, entry.change]),
  );
  const marks = new Map<string, "new" | "edited">();
  for (const { path, change } of entries(next.review))
    if (!before.has(path)) marks.set(path, "new");
    else if (before.get(path) !== change) marks.set(path, "edited");
  for (const { path, recordId } of next.review.changes)
    if (
      recordId !== null &&
      before.has(path) &&
      shown.workflows.get(recordId)?.rev !== next.workflows.get(recordId)?.rev
    )
      marks.set(path, "edited");
  return marks;
}

/** Whether the two list anything differently; false when only a branch under them moved. */
export function listsDiffer(
  shown: LoadedBranchReview,
  next: LoadedBranchReview,
): boolean {
  return (
    changedSinceShown(shown, next).size > 0 ||
    entries(shown.review).length !== entries(next.review).length
  );
}
