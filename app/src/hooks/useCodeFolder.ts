import { useEffect } from "react";
import type { CodeFolder } from "@shared/types/CodeFolder";
import useCodeFolderStore from "../stores/CodeFolderStore";
import { git } from "../utils/apiweaveClient";

/** A workspace's linked code folder, read again when first shown; `undefined` until known. */
export function useCodeFolder(
  workspaceId: string | null,
): CodeFolder | null | undefined {
  const folder = useCodeFolderStore((state) =>
    workspaceId === null ? undefined : state.folders.get(workspaceId),
  );
  useEffect(() => {
    if (workspaceId !== null && git.isAvailable())
      void useCodeFolderStore.getState().read(workspaceId);
  }, [workspaceId]);
  return folder;
}
