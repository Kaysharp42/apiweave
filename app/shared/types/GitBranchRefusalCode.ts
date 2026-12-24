/**
 * Why a review, merge, delete or pull request call did nothing.
 *
 * - `on_base`: the main branch is open, and the call is about another one.
 * - `merging`: a merge is waiting to be resolved or cancelled.
 * - `busy`: a run or a recording is in progress.
 * - `changed`: the branch differs from what was reviewed; review it again.
 * - `offline`: the remote could not be reached.
 * - `author_needed`: git has no name and email to commit as.
 * - `branch_diverged`: the open branch and its remote copy were left apart; sync it first.
 * - `no_branch`: there is no such branch.
 * - `is_base` / `is_open`: the main branch or the open one cannot be deleted.
 * - `unmerged`: the branch holds work the main branch does not; delete by sending back `confirm`.
 * - `behind_base`: the main branch has commits this one lacks; update from it first.
 * - `base_diverged`: the main branch on this computer and on the remote clash; open it and sync.
 * - `nothing_to_merge`: the main branch already holds everything.
 * - `edited`: the workspace kept changing; try again.
 * - `push_refused`: the host does not allow this push (protected branch, no permission).
 * - `remote_moved`: the remote branch changed while this ran; try again.
 * - `no_remote` / `unknown_host`: there is no pull request page to open.
 * - `push_failed`: the branch could not be pushed; the message says why.
 */
export type GitBranchRefusalCode =
  | "on_base"
  | "merging"
  | "busy"
  | "changed"
  | "offline"
  | "author_needed"
  | "branch_diverged"
  | "no_branch"
  | "is_base"
  | "is_open"
  | "unmerged"
  | "behind_base"
  | "base_diverged"
  | "nothing_to_merge"
  | "edited"
  | "push_refused"
  | "remote_moved"
  | "no_remote"
  | "unknown_host"
  | "push_failed"
