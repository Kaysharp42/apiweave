import { useNavigate } from "react-router";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../stores/BranchActionStore";
import type { useSwitcherOpener } from "./useSwitcherOpener";
import type { BranchActionKind, BranchEntry } from "../types";
import type { Workspace } from "../types/Workspace";

/** What the branch column asks of the previewed workspace: open, create, review or delete. */
export function useSwitcherBranchCommands(
  selected: Workspace | null,
  status: WorkspaceGitStatus | undefined,
  {
    switching,
    open,
    openBranch,
  }: ReturnType<typeof useSwitcherOpener>,
) {
  const { currentOrg } = useWorkspace();
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const openNewBranch = useWorkspaceSwitcherStore(
    (state) => state.openNewBranch,
  );
  const navigate = useNavigate();

  /** The review page of the selected workspace, which runs `kind` once it is ready. */
  const openReview = (kind?: BranchActionKind): void => {
    if (selected === null || switching.current) return;
    useBranchActionStore.setState({
      queued:
        kind === undefined ? null : { workspaceId: selected.workspaceId, kind },
    });
    open(selected);
    navigate(`/${currentOrg?.slug ?? "personal"}/${selected.slug}/review`);
  };

  const deleteBranch = (name: string): void => {
    if (selected === null || status?.tracked !== true || switching.current)
      return;
    close();
    useBranchActionStore.setState({
      deleting: {
        workspaceId: selected.workspaceId,
        branch: name,
        baseBranch: status.baseBranch,
        isOpen: name === status.branch,
      },
    });
  };

  const pick = (entry: BranchEntry): void => {
    if (selected === null || status?.tracked !== true) return;
    if (entry.kind === "create")
      openNewBranch(selected.workspaceId, entry.name);
    else void openBranch(selected, entry.branch.name, status.branch);
  };

  return { onPick: pick, onReview: openReview, onDelete: deleteBranch };
}
