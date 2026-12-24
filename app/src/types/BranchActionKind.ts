/** What can be asked of the open branch from the review page or the switcher. */
export type BranchActionKind =
  | "merge"
  | "update"
  | "pullRequest"
  | "sync"
  | "openBase";
