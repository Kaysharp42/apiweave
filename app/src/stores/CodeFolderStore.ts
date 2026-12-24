import { create } from "zustand";
import type { CodeFolder } from "@shared/types/CodeFolder";
import { git } from "../utils/apiweaveClient";
import { forgetHandled } from "../utils/codeBranchHandled";
import type { CodeFolderState } from "../types";

/** The one read under way per workspace. */
const reading = new Map<string, Promise<CodeFolder | null | undefined>>();
/** How many choices and unlinks have answered, per workspace. */
const changes = new Map<string, number>();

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
    const folder = await action();
    if (folder === undefined) return;
    // Another folder's branches were never offered.
    if (
      folder === null ||
      folder.folder !== get().folders.get(workspaceId)?.folder
    )
      forgetHandled(workspaceId);
    changes.set(workspaceId, (changes.get(workspaceId) ?? 0) + 1);
    keep(workspaceId, folder);
  };

  return {
    folders: new Map(),
    read: (workspaceId) => {
      let pending = reading.get(workspaceId);
      if (pending === undefined) {
        const before = changes.get(workspaceId);
        pending = git
          .codeFolder(workspaceId)
          .then((folder) => {
            // A choice or an unlink that answered meanwhile knows better.
            if (changes.get(workspaceId) !== before)
              return get().folders.get(workspaceId);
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
