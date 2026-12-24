import type { BranchReviewFeed } from "./BranchReviewFeed";
import type { LoadedBranchReview } from "./LoadedBranchReview";

/** The review on screen, and the later one waiting to be asked for. */
export interface BranchReviewView {
  readonly shown: LoadedBranchReview | null;
  readonly pending: LoadedBranchReview | null;
  readonly marks: BranchReviewFeed["marks"];
}
