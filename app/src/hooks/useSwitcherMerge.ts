import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useBranchActionStore from "../stores/BranchActionStore";

/**
 * The merge an update or sync left waiting, as the switcher shows it, and the
 * way back to the review page once a merge view closes.
 */
export function useSwitcherMerge() {
  const { currentWorkspace, currentOrg } = useWorkspace();
  const navigate = useNavigate();
  const returnTo = useBranchActionStore((state) => state.returnTo);
  const conflict = useBranchActionStore((state) => state.conflict);

  const closeMerge = (): void => {
    // Read the review again: the merge may have changed what it shows.
    useBranchActionStore.setState(({ finished }) => ({
      conflict: null,
      finished: finished + 1,
      returnTo: conflict?.workspaceId ?? null,
    }));
  };

  // Back to the review the merge came from, unless the user has moved to another workspace.
  useEffect(() => {
    if (returnTo === null) return;
    useBranchActionStore.setState({ returnTo: null });
    if (currentWorkspace?.workspaceId !== returnTo) return;
    navigate(
      `/${currentOrg?.slug ?? "personal"}/${currentWorkspace.slug}/review`,
    );
  }, [returnTo, currentWorkspace, currentOrg, navigate]);

  return { conflict, closeMerge };
}
