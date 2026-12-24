import type { LoadedBranchReview } from "./LoadedBranchReview";

export interface BranchReviewFeed {
  /** The review on screen; what a merge sends the fingerprint of. */
  readonly shown: LoadedBranchReview | null;
  /**
   * A later review differs from `shown`, and nothing is swapped until asked:
   * `entries` when it lists something else, `moved` when the list reads the same.
   */
  readonly changed: "entries" | "moved" | null;
  /** By path: the entries that are new or edited since the last shown review. */
  readonly marks: ReadonlyMap<string, "new" | "edited">;
  readonly error: string | null;
  /** The remote is being asked. */
  readonly refreshing: boolean;
  readonly showChanges: () => void;
  readonly retry: () => void;
}
