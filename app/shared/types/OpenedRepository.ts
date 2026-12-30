/** The workspace a host that starts on a repository has open for it. */
export interface OpenedRepository {
  readonly workspaceId: string
  readonly slug: string
  readonly name: string
  /** The branch that is open. */
  readonly branch: string
  /**
   * Why the branch asked for is not the one that is open: `own_work`, the open
   * one holds work that exists only here; `branch_gone`, there is no branch of
   * that name; `no_answer`, the remote did not answer or refused; `unusable`,
   * the branch is there and cannot be opened, such as one without this
   * workspace. Absent when it is open, or none was asked for.
   */
  readonly stayed?: "own_work" | "branch_gone" | "no_answer" | "unusable"
  /** What the import left out or changed, when this call created the workspace. */
  readonly warnings: readonly string[]
}
