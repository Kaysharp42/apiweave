import type { BranchReview } from "./BranchReview"
import type { GitBranchRefusal } from "./GitBranchRefusal"

export type BranchReviewResult = { readonly ok: true; readonly review: BranchReview } | GitBranchRefusal
