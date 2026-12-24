/**
 * The order a workspace lists its projects, and its workflows outside a
 * project, in. An id that no longer exists is ignored, and a record that is
 * not named comes before the ones that are.
 */
export interface WorkspaceListOrder {
  readonly projectOrder: readonly string[]
  readonly workflowOrder: readonly string[]
}
