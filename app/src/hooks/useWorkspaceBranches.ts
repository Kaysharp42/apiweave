import { useEffect, useState } from "react";
import { git } from "../utils/apiweaveClient";
import { errorText } from "../utils/gitRemote";
import type { WorkspaceBranchesFeed } from "../types";

/** How long a workspace that is not open stays selected before its remote is asked. */
const REFRESH_DELAY_MS = 600;

const EMPTY: WorkspaceBranchesFeed = { branches: null, error: null };

/**
 * A workspace's branches: what this device knows at once, then the remote's,
 * quietly. The current workspace refreshes straight away; another one only
 * once it has stayed selected, so pointing across the list asks nothing of the
 * network. `workspaceId` null reads nothing.
 */
export function useWorkspaceBranches(
  workspaceId: string | null,
  isCurrent: boolean,
): WorkspaceBranchesFeed {
  const [feeds, setFeeds] = useState<ReadonlyMap<string, WorkspaceBranchesFeed>>(
    () => new Map(),
  );

  useEffect(() => {
    if (workspaceId === null) return;
    let live = true;
    let timer: number | undefined;
    const show = (feed: WorkspaceBranchesFeed): void => {
      if (live) setFeeds((all) => new Map(all).set(workspaceId, feed));
    };
    const refresh = (): void => {
      git
        .listBranches(workspaceId, true)
        .then((branches) => show({ branches, error: null }))
        .catch(() => {
          // The list already shown stays.
        });
    };
    git
      .listBranches(workspaceId)
      .then((branches) => {
        if (!live) return;
        show({ branches, error: null });
        if (isCurrent) refresh();
        else timer = window.setTimeout(refresh, REFRESH_DELAY_MS);
      })
      .catch((error: unknown) =>
        show({ branches: null, error: errorText(error) }),
      );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [workspaceId, isCurrent]);

  return (workspaceId !== null && feeds.get(workspaceId)) || EMPTY;
}
