import { create } from "zustand";
import type { CodeFolder } from "@shared/types/CodeFolder";
import { git } from "../utils/apiweaveClient";
import type { CodeFolderState } from "../types";

/** The one read under way per workspace. */
const reading = new Map<string, Promise<CodeFolder | null | undefined>>();

/**
 * The code folder linked to each workspace, as last read: `null` for none,
 * absent until the first read answers.
 */
const useCodeFolderStore = create<CodeFolderState>()((set, get) => {
  const keep = (workspaceId: string, folder: CodeFolder | null): void =>
    set(({ folders }) => ({
      folders: new Map(folders).set(workspaceId, folder),
    }));

  /** A choice or an unlink answers for itself; a read begun before it does not. */
  const change = async (
    workspaceId: string,
    action: () => Promise<CodeFolder | null | undefined>,
  ): Promise<void> => {
    await reading.get(workspaceId);
    const folder = await action();
    if (folder !== undefined) keep(workspaceId, folder);
  };

  return {
    folders: new Map(),
    read: (workspaceId) => {
      let pending = reading.get(workspaceId);
      if (pending === undefined) {
        pending = git
          .codeFolder(workspaceId)
          .then((folder) => {
            keep(workspaceId, folder);
            return folder;
          })
          // Nothing is known; the next read tries again.
          .catch(() => get().folders.get(workspaceId))
          .finally(() => reading.delete(workspaceId));
        reading.set(workspaceId, pending);
      }
      return pending;
    },
    // A cancelled dialog leaves what was linked.
    choose: (workspaceId) =>
      change(
        workspaceId,
        async () => (await git.chooseCodeFolder(workspaceId)) ?? undefined,
      ),
    unlink: (workspaceId) =>
      change(workspaceId, async () => {
        await git.clearCodeFolder(workspaceId);
        return null;
      }),
  };
});

export default useCodeFolderStore;
