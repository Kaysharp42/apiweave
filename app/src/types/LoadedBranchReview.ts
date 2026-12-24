import type { BranchReview } from "@shared/types/BranchReview";
import type { Project } from "./Project";
import type { WorkflowListItem } from "@shared/types/WorkflowListItem";

/** A review with what the page needs to group its changes and to tell what was edited. */
export interface LoadedBranchReview {
  readonly review: BranchReview;
  readonly workflows: ReadonlyMap<string, WorkflowListItem>;
  readonly projects: readonly Project[];
}
