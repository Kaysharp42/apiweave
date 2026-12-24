import { toast } from "sonner";
import { GitBranch } from "lucide-react";
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import useWorkspaceSwitcherStore from "./WorkspaceSwitcherStore";
import useBranchActionStore from "./BranchActionStore";
import useCodeFolderStore from "./CodeFolderStore";
import { agentNoticeAbout } from "../hooks/useAgentBranchNotice";
import { git } from "../utils/apiweaveClient";
import { codeBranchIn } from "../utils/codeBranchIn";
import { createGuardedLocalStorage } from "../utils/guardedStorage";
import { errorText } from "../utils/gitRemote";
import { openWorkspaceBranch } from "../utils/openWorkspaceBranch";
import { CodeBranchOfferAction } from "../components/molecules/CodeBranchOfferAction";

/**
 * The offers to follow the code's branch: what is up, what was already answered
 * for, and what the button does. `useCodeBranchOffer` decides when.
 */

interface Offer {
  readonly id: string;
  readonly workspaceId: string;
  /** The code branch it is about, and the workspace's branch it was raised over. */
  readonly code: string;
  readonly open: string;
  /** The workspace's branch that goes with the code's. */
  readonly target: string;
}

/** The offers up, by workspace. Kept outside React, so that a remount still knows them. */
const offers = new Map<string, Offer>();
let raised = 0;

/**
 * The code branch last answered for, per workspace and across restarts: offered
 * once, or already matched. Only a move of the code brings an offer back.
 */
const storage = createGuardedLocalStorage();
const handledKey = (workspaceId: string) => `apiweave:v1:codeBranch:${workspaceId}`;

export const offerFor = (workspaceId: string): Offer | undefined =>
  offers.get(workspaceId);

export const offeredWorkspaces = (): readonly string[] => [...offers.keys()];

export const isHandled = (workspaceId: string, code: string): boolean =>
  storage.getItem(handledKey(workspaceId)) === code;

export const markHandled = (workspaceId: string, code: string): void =>
  storage.setItem(handledKey(workspaceId), code);

export function withdraw(workspaceId: string): void {
  const offer = offers.get(workspaceId);
  if (offer === undefined) return;
  offers.delete(workspaceId);
  toast.dismiss(offer.id);
}

/** Withdraw an offer that cannot stand right now, so that it can return. */
export function suspend(workspaceId: string): void {
  if (!offers.has(workspaceId)) return;
  storage.removeItem(handledKey(workspaceId));
  withdraw(workspaceId);
}

/** A waiting merge, a branch action or an agent's notice about the same branch. */
export function mustWait(status: WorkspaceGitStatus, target: string): boolean {
  return (
    status.state === "merging" ||
    useBranchActionStore.getState().running[status.workspaceId] !== undefined ||
    agentNoticeAbout(status.workspaceId, target)
  );
}

const has = (branches: readonly WorkspaceBranch[], name: string): boolean =>
  branches.some((branch) => branch.name === name);

/** Whether the workspace has the branch, asking the remote when it looks absent. */
async function branchExists(
  workspaceId: string,
  name: string,
): Promise<boolean> {
  const known = await git.listBranches(workspaceId);
  if (has(known, name)) return true;
  // Offline, what is known here stands.
  const fresh = await git.listBranches(workspaceId, true).catch(() => known);
  return has(fresh, name);
}

/**
 * The button. The offer may be old by now, so the folder and the branches are
 * read again: code that has moved on withdraws it, and nothing else happens.
 */
async function accept(workspaceId: string, offer: Offer): Promise<void> {
  const stillUp = () => offers.get(workspaceId) === offer;
  const folder = await useCodeFolderStore.getState().read(workspaceId);
  if (!stillUp()) return;
  // A detached HEAD or an unreadable folder says nothing against the offer.
  if (folder === null || (folder?.branch ?? offer.code) !== offer.code)
    return withdraw(workspaceId);
  const status = useWorkspaceSwitcherStore.getState().statuses.get(workspaceId);
  if (status?.tracked !== true) return withdraw(workspaceId);
  const target = codeBranchIn(folder, status.baseBranch) ?? offer.target;
  if (status.branch === target) return withdraw(workspaceId);

  const exists =
    target === status.baseBranch || (await branchExists(workspaceId, target));
  if (!stillUp()) return;
  if (!exists) {
    withdraw(workspaceId);
    useWorkspaceSwitcherStore
      .getState()
      .openNewBranch(workspaceId, target, status.baseBranch);
    return;
  }
  // Through the switcher's own path, with all its questions.
  if (await openWorkspaceBranch(workspaceId, status.branch, target))
    withdraw(workspaceId);
}

const branchName = (name: string) => (
  <span className="font-mono text-(--aw-branch-edge)">{name}</span>
);

export async function raise(
  workspaceName: string,
  status: WorkspaceGitStatus,
  code: string,
  target: string,
): Promise<void> {
  const { workspaceId, branch: open, baseBranch } = status;
  const offer = {
    id: `code-branch:${workspaceId}:${++raised}`,
    workspaceId,
    code,
    open,
    target,
  };
  offers.set(workspaceId, offer);
  let exists: boolean;
  try {
    exists =
      target === baseBranch ||
      has(await git.listBranches(workspaceId), target);
  } catch {
    // The next read tries again.
    if (offers.get(workspaceId) === offer) offers.delete(workspaceId);
    return;
  }
  // Withdrawn while the branches were read, or something started meanwhile.
  if (offers.get(workspaceId) !== offer) return;
  const now = useWorkspaceSwitcherStore.getState().statuses.get(workspaceId);
  if (now === undefined || mustWait(now, target)) {
    offers.delete(workspaceId);
    return;
  }
  markHandled(workspaceId, code);
  show(workspaceName, offer, exists);
  if (exists) return;
  // Only the remote may have it. Offline or withdrawn meanwhile, nothing changes.
  const fresh = await git.listBranches(workspaceId, true).catch(() => []);
  if (offers.get(workspaceId) === offer && has(fresh, target))
    show(workspaceName, offer, true);
}

/** Put the offer up, or redraw the one that is. */
function show(workspaceName: string, offer: Offer, exists: boolean): void {
  const { workspaceId, code, open, target } = offer;
  toast(`Your code is on ${code}`, {
    id: offer.id,
    duration: Infinity,
    // Dismissed by the user: it stays handled.
    onDismiss: () => {
      if (offers.get(workspaceId) === offer) offers.delete(workspaceId);
    },
    icon: (
      <GitBranch
        className="h-4 w-4 text-(--aw-branch-edge)"
        aria-hidden="true"
      />
    ),
    description: (
      <>
        <p className="break-words">
          {workspaceName} is still on {branchName(open)}.
        </p>
        <CodeBranchOfferAction
          label={exists ? `Switch to ${target}` : "New branch…"}
          onAct={() =>
            accept(workspaceId, offer).catch((reason) => {
              toast.error(errorText(reason));
            })
          }
        />
      </>
    ),
  });
}
