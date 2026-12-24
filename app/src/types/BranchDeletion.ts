/** The branch the delete dialog is about. */
export interface BranchDeletion {
  readonly workspaceId: string;
  readonly branch: string;
  readonly baseBranch: string;
  /** The branch is the open one, so the main branch is opened first. */
  readonly isOpen: boolean;
}
