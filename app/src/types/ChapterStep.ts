import type { NodeStatus } from "./NodeStatus";

/** One mark on a chapter's card. */
export interface ChapterStep {
  readonly status: NodeStatus;
  /** Does something itself, rather than checking, waiting or joining. */
  readonly isCall: boolean;
}
