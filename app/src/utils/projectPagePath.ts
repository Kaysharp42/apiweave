/**
 * The project page's route for a project in the current workspace.
 *
 * Projects have exactly one route shape —
 * `/:orgSlug/:workspaceSlug/projects/:projectId` — unlike workflows, which also
 * match a single-slug path. The org segment is the fixed `personal`:
 * organizations are not part of the app any more (`WorkspaceContext.currentOrg`
 * is always null, and its org list is empty), and the router resolves the
 * workspace from the second segment, so the same workspace slug addresses the
 * same workspace under either prefix.
 *
 * The workspace slug is the resolved one from `useScopeContext`, never the raw
 * route parameter: a row rendered during a workspace switch must not open a
 * project in the workspace the user just left.
 */
export function projectPagePath(
  workspaceSlug: string,
  projectId: string,
): string {
  return `/personal/${workspaceSlug}/projects/${projectId}`;
}
