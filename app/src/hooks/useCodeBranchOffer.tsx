import { useEffect, useRef } from "react";
import type { CodeFolder } from "@shared/types/CodeFolder";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../stores/BranchActionStore";
import useCodeFolderStore from "../stores/CodeFolderStore";
import {
  mustWait,
  offeredWorkspaces,
  offerFor,
  raise,
  suspend,
  withdraw,
} from "../stores/codeBranchOffers";
import { git } from "../utils/apiweaveClient";
import { isHandled, markHandled } from "../utils/codeBranchHandled";
import { codeBranchIn, sameBranch } from "../utils/codeBranchIn";

const READ_EVERY_MS = 5000;

/** What one fresh read of the code folder means for the open workspace. */
function follow(
  workspaceName: string,
  status: WorkspaceGitStatus,
  folder: CodeFolder | null,
): void {
  const { workspaceId, branch, baseBranch } = status;
  if (folder === null) return withdraw(workspaceId);
  const offer = offerFor(workspaceId);
  // Switched elsewhere: what the offer says is no longer so.
  if (offer !== undefined && offer.open !== branch) withdraw(workspaceId);
  const code = folder.branch;
  const target = codeBranchIn(folder, baseBranch);
  // A detached HEAD, as during a rebase, or a folder that cannot be read for
  // now says nothing; an offer that is up still waits its turn.
  if (code === null || target === null) {
    const up = offerFor(workspaceId);
    if (up !== undefined && mustWait(status, up.target)) suspend(workspaceId);
    return;
  }

  if (offerFor(workspaceId)?.code !== code) withdraw(workspaceId);
  if (sameBranch(branch, target)) {
    withdraw(workspaceId);
    markHandled(workspaceId, code);
    return;
  }
  if (mustWait(status, target)) return suspend(workspaceId);
  if (offerFor(workspaceId) !== undefined || isHandled(workspaceId, code))
    return;
  void raise(workspaceName, status, code, target, folder.onMain);
}
/**
 * Offers the branch named like the code's when the code folder of the open
 * workspace is on another. It never switches by itself. The folder is read when
 * the workspace opens or changes, when the window gets focus and every few
 * seconds while it is visible.
 */
export function useCodeBranchOffer(): void {
  const { availableWorkspaces, currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.workspaceId ?? null;
  const name = useRef("");
  name.current = currentWorkspace?.name ?? "The workspace";

  const statuses = useWorkspaceSwitcherStore((state) => state.statuses);
  const status =
    workspaceId === null ? undefined : statuses.get(workspaceId);
  const running = useBranchActionStore((state) =>
    workspaceId === null ? undefined : state.running[workspaceId],
  );
  const linked = useCodeFolderStore((state) =>
    workspaceId === null ? undefined : state.folders.get(workspaceId),
  );
  const tracked = status?.tracked === true;

  // A workspace that is gone, or no longer tracked, takes its offer with it.
  useEffect(() => {
    for (const id of offeredWorkspaces()) {
      const gone =
        availableWorkspaces.length > 0 &&
        !availableWorkspaces.some((ws) => ws.workspaceId === id);
      if (gone || statuses.get(id)?.tracked === false) withdraw(id);
    }
  }, [availableWorkspaces, statuses]);

  // An offer is about the open workspace; the others' return with them.
  useEffect(() => {
    for (const id of offeredWorkspaces()) {
      if (id !== workspaceId) suspend(id);
    }
  }, [workspaceId]);

  // Unlinking says so at once; the reads below find everything else.
  useEffect(() => {
    if (workspaceId !== null && linked === null) withdraw(workspaceId);
  }, [workspaceId, linked]);

  useEffect(() => {
    if (workspaceId === null || !tracked || !git.isAvailable()) return;
    let live = true;
    const look = async (): Promise<void> => {
      if (document.visibilityState !== "visible") return;
      const folder = await useCodeFolderStore.getState().read(workspaceId);
      const now = useWorkspaceSwitcherStore.getState().statuses.get(workspaceId);
      if (live && folder !== undefined && now?.tracked === true)
        follow(name.current, now, folder);
    };
    const onLook = (): void => void look();
    onLook();
    const timer = window.setInterval(onLook, READ_EVERY_MS);
    window.addEventListener("focus", onLook);
    document.addEventListener("visibilitychange", onLook);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onLook);
      document.removeEventListener("visibilitychange", onLook);
    };
    // The branch, a waiting merge and a running action each change the answer.
  }, [workspaceId, tracked, status?.branch, status?.state, running]);
}
