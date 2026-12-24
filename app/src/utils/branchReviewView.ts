import { changedSinceShown, listsDiffer } from "./changedSinceShown";
import type {
  BranchReviewFeed,
  BranchReviewView,
  LoadedBranchReview,
} from "../types";

/** `next` on screen, marked with what it changed there. */
const taken = (
  shown: LoadedBranchReview,
  next: LoadedBranchReview,
): BranchReviewView => ({
  shown: next,
  pending: null,
  marks: changedSinceShown(shown, next),
});

/** Only the main branch moved: the same list, and Merge gives way to Update. */
const onlyBehind = (
  { pending }: BranchReviewView,
  shown: LoadedBranchReview,
  next: LoadedBranchReview,
): boolean =>
  pending === null &&
  next.review.behind > shown.review.behind &&
  !listsDiffer(shown, next);

/**
 * The view once `next` has been read. It is shown at once when it is the first,
 * when `take` says it is the user's own doing, when it is the content already on
 * screen, or when only the main branch moved; otherwise it waits.
 */
export function viewAfterRead(
  current: BranchReviewView,
  next: LoadedBranchReview,
  take: boolean,
): BranchReviewView {
  const { shown, marks } = current;
  if (shown === null) return { shown: next, pending: null, marks };
  if (take) return taken(shown, next);
  return onlyBehind(current, shown, next) ||
    shown.review.fingerprint === next.review.fingerprint
    ? { shown: next, pending: null, marks }
    : { ...current, pending: next };
}

/** How the waiting review differs from the one on screen, or null with none waiting. */
export function waitingChange({
  shown,
  pending,
}: BranchReviewView): BranchReviewFeed["changed"] {
  if (shown === null || pending === null) return null;
  return listsDiffer(shown, pending) ? "entries" : "moved";
}

/** The view once the waiting review is asked for. */
export function viewShowingPending(current: BranchReviewView): BranchReviewView {
  const { shown, pending } = current;
  return shown === null || pending === null ? current : taken(shown, pending);
}
