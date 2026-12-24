import type { GitBranchRefusal } from "./GitBranchRefusal"
import type { WorkspaceGitStatus } from "./WorkspaceGitStatus"

/** A branch call that ran, with the status it left behind, or why it did nothing. */
export type BranchStatusResult = { readonly ok: true; readonly status: WorkspaceGitStatus } | GitBranchRefusal
