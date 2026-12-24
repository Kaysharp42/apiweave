import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../stores/BranchActionStore";
import { useWorkspaceBranches } from "./useWorkspaceBranches";
import { useCodeFolder } from "./useCodeFolder";
import { codeBranchIn } from "../utils/codeBranchIn";
import { branchEntries } from "../utils/branchEntries";

/**
 * What the switcher knows of the previewed workspace's branches: its status,
 * the rows the typed `query` leaves, and whether an action is under way there.
 */
export function useSwitcherBranches(
  selectedId: string | null,
  currentId: string | null,
  query: string,
) {
  const statuses = useWorkspaceSwitcherStore((state) => state.statuses);
  const acting = useBranchActionStore(
    (state) => selectedId !== null && state.running[selectedId] !== undefined,
  );
  const status = selectedId === null ? undefined : statuses.get(selectedId);
  const tracked = status?.tracked === true;
  const feed = useWorkspaceBranches(
    tracked ? selectedId : null,
    selectedId === currentId,
  );
  const folder = useCodeFolder(tracked ? selectedId : null);
  const codeBranch = tracked ? codeBranchIn(folder, status.baseBranch) : null;
  const entries =
    tracked && feed.branches !== null
      ? branchEntries(feed.branches, status, query, codeBranch)
      : [];
  return { statuses, status, feed, entries, acting, codeBranch };
}
