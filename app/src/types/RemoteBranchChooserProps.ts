import type { GitRemoteSelection } from "./GitRemoteSelection";

/** The remote whose branches are listed, and the branch chosen from them. */
export interface RemoteBranchChooserProps {
  readonly selection: GitRemoteSelection;
  /** The branch chosen, or "" for the first option: `ownBranch`, or else the remote's default. */
  readonly branch: string;
  /** The branch the workspace's history is on, which a connect keeps unless another is chosen. */
  readonly ownBranch?: string;
  /** The line under the field: what the chosen branch means for this workspace. */
  readonly hint: string;
  /** A submit is under way, so neither the list nor the choice may change. */
  readonly disabled: boolean;
  readonly onBranchChange: (branch: string) => void;
}
