import { toast } from "sonner";
import { GitBranch } from "lucide-react";
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import useWorkspaceSwitcherStore from "./WorkspaceSwitcherStore";
import useBranchActionStore from "./BranchActionStore";
import useCodeFolderStore from "./CodeFolderStore";
import { agentNoticeAbout } from "../hooks/useAgentBranchNotice";
import { git } from "../utils/apiweaveClient";
import { forgetHandled, markHandled } from "../utils/codeBranchHandled";
import { codeBranchIn, sameBranch } from "../utils/codeBranchIn";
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

export const offerFor = (workspaceId: string): Offer | undefined =>
  offers.get(workspaceId);

export const offeredWorkspaces = (): readonly string[] => [...offers.keys()];

export function withdraw(workspaceId: string): void {
  const offer = offers.get(workspaceId);
  if (offer === undefined) return;
  offers.delete(workspaceId);
  toast.dismiss(offer.id);
}

/** Withdraw an offer that cannot stand right now, so that it can return. */
export function suspend(workspaceId: string): void {
  if (!offers.has(workspaceId)) return;
  forgetHandled(workspaceId);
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

/** The workspace's own spelling of the branch, or null when it has none. */
const named = (
  branches: readonly WorkspaceBranch[],
  name: string,
): string | null =>
  (
    branches.find((branch) => branch.name === name) ??
    branches.find((branch) => sameBranch(branch.name, name))
  )?.name ?? null;

/** The workspace's branch of that name, asking the remote when it looks absent. */
async function branchNamed(
  workspaceId: string,
  name: string,
): Promise<string | null> {
  const known = await git.listBranches(workspaceId);
  // Offline, what is known here stands.
  return (
    named(known, name) ??
    named(await git.listBranches(workspaceId, true).catch(() => known), name)
  );
}

/**
 * The button. The offer may be old by now, so the folder and the branches are
 * read again: code that has moved on withdraws it, and nothing else happens.
 */
async function accept(
  workspaceId: string,
  offer: Offer,
  review: boolean,
): Promise<void> {
  const stillUp = () => offers.get(workspaceId) === offer;
  const folder = await useCodeFolderStore.getState().read(workspaceId);
  if (!stillUp()) return;
  // A detached HEAD or an unreadable folder says nothing against the offer.
  if (folder === null || (folder?.branch ?? offer.code) !== offer.code)
    return withdraw(workspaceId);
  const status = useWorkspaceSwitcherStore.getState().statuses.get(workspaceId);
  if (status?.tracked !== true) return withdraw(workspaceId);
  const target = codeBranchIn(folder, status.baseBranch) ?? offer.target;
  if (sameBranch(status.branch, target)) return withdraw(workspaceId);
  if (review) {
    withdraw(workspaceId);
    // The switcher's host goes to the workspace's review page.
    useBranchActionStore.setState({ returnTo: workspaceId });
    return;
  }

  const existing =
    target === status.baseBranch
      ? target
      : await branchNamed(workspaceId, target);
  if (!stillUp()) return;
  if (existing === null) {
    // The offer stays: a cancelled dialog leaves it, a new branch withdraws it.
    useWorkspaceSwitcherStore
      .getState()
      .openNewBranch(workspaceId, target, status.baseBranch);
    return;
  }
  // Through the switcher's own path, with all its questions.
  if (await openWorkspaceBranch(workspaceId, status.branch, existing))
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
  /** The code is on its main branch. */
  onMain: boolean,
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
  let existing: string | null;
  let merged = false;
  try {
    const known = await git.listBranches(workspaceId);
    existing = target === baseBranch ? target : named(known, target);
    if (onMain) {
      // Only a refreshed list says what is merged. Offline, what is known here stands.
      const fresh = await git
        .listBranches(workspaceId, true)
        .catch(() => known);
      merged = fresh.find((branch) => branch.name === open)?.merged === true;
    }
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
  // Back on main with work that is not there yet: merging comes before leaving.
  // Edits not yet committed are not on the main branch.
  const review = onMain && !(merged && !now.uncommitted);
  show(workspaceName, offer, existing, review);
  if (existing !== null) return;
  // Only the remote may have it. Offline or withdrawn meanwhile, nothing changes.
  const fresh = await git.listBranches(workspaceId, true).catch(() => []);
  const there = named(fresh, target);
  if (offers.get(workspaceId) === offer && there !== null)
    show(workspaceName, offer, there, false);
}

function label(existing: string | null, review: boolean): string {
  if (review) return "Review and merge";
  return existing === null ? "New branch…" : `Switch to ${existing}`;
}

/** Put the offer up, or redraw the one that is. */
function show(
  workspaceName: string,
  offer: Offer,
  /** The workspace's spelling of the branch to switch to, or null when it has none. */
  existing: string | null,
  /** The open branch is to be reviewed and merged instead. */
  review: boolean,
): void {
  const { workspaceId, code, open, target } = offer;
  toast(`Your code is ${review ? "back " : ""}on ${code}`, {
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
          {workspaceName} is still on {branchName(open)}
          {review && `, which is not merged into ${target} yet`}.
        </p>
        <CodeBranchOfferAction
          label={label(existing, review)}
          onAct={() =>
            accept(workspaceId, offer, review).catch((reason) => {
              toast.error(errorText(reason));
            })
          }
        />
      </>
    ),
  });
}
