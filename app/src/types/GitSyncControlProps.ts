import type { WorkspaceGitStatusFeed } from "./WorkspaceGitStatusFeed";

export interface GitSyncControlProps {
  /** The current workspace's status, as `useWorkspaceGitStatus` follows it. */
  readonly feed: WorkspaceGitStatusFeed;
  /** Render the trigger as a 32px icon button for the sidebar rail. */
  readonly compact?: boolean;
}
