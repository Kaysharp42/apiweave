/** The folder of the user's code that a workspace follows. APIWeave only ever reads it. */
export interface CodeFolder {
  readonly folder: string
  /** The branch checked out there; null while HEAD is detached, as during a rebase, or when `problem` is set. */
  readonly branch: string | null
  /** That branch is the code's main one, so it goes with the workspace's main branch whatever the two are called. */
  readonly onMain: boolean
  /** Why no branch can be read: the folder is gone, or is not in a git repository. */
  readonly problem: "missing" | "not_git" | null
}
