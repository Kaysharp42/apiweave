/** The workspace a host that starts on a repository has open for it. */
export interface OpenedRepository {
  readonly workspaceId: string
  readonly slug: string
  readonly name: string
  /** The branch that is open: another than the one asked for, when the workspace holds work that exists only here. */
  readonly branch: string
  /** What the import left out or changed, when this call created the workspace. */
  readonly warnings: readonly string[]
}
