import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { WorkspaceSwitcherView } from "./WorkspaceSwitcherView";

export interface WorkspaceSwitcherState {
  readonly view: WorkspaceSwitcherView;
  /** Every tracked workspace's status, as the switcher's host reads it. */
  readonly statuses: ReadonlyMap<string, WorkspaceGitStatus>;
  readonly toggleMenu: () => void;
  readonly openMenu: () => void;
  readonly openNewBranch: (
    workspaceId: string,
    name?: string,
    from?: string,
  ) => void;
  readonly close: () => void;
}
