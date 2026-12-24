import { useState } from "react";
import type { Workspace } from "../types/Workspace";

/**
 * Which workspace's branches the switcher previews, the current one at first,
 * and what is typed to filter them. `selected` is null with no branch column.
 */
export function useSwitcherSelection(
  workspaces: readonly Workspace[],
  currentId: string | null,
  hasGit: boolean,
) {
  const [previewId, setPreviewId] = useState(currentId);
  const [query, setQuery] = useState("");
  const selected = hasGit
    ? (workspaces.find((ws) => ws.workspaceId === previewId) ??
      workspaces[0] ??
      null)
    : null;
  return {
    previewId,
    setPreviewId,
    query,
    setQuery,
    selected,
    selectedId: selected?.workspaceId ?? null,
  };
}
