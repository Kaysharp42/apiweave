import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";
import { GitBranch } from "lucide-react";
import type { AgentBranchChange } from "@shared/types/AgentBranchChange";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { git } from "../utils/apiweaveClient";
import { agentName } from "../utils/agentName";
import { errorText } from "../utils/gitRemote";
import { openWorkspaceBranch } from "../utils/openWorkspaceBranch";
import { Button } from "../components/atoms/Button";

/**
 * The notices up, by workspace. Kept outside React, so that a remount of the
 * host still knows them.
 */
const shown = new Map<
  string,
  {
    readonly id: string;
    readonly branch: string;
    readonly previousBranch: string;
  }
>();
let raised = 0;

/** Whether an agent's notice is up about this branch of the workspace. */
export function agentNoticeAbout(workspaceId: string, branch: string): boolean {
  const notice = shown.get(workspaceId);
  return notice?.branch === branch || notice?.previousBranch === branch;
}

function withdraw(workspaceId: string): void {
  const notice = shown.get(workspaceId);
  if (notice === undefined) return;
  shown.delete(workspaceId);
  toast.dismiss(notice.id);
}

/** A failed switch back is said; the notice stays, to try again. */
async function switchBack({
  workspaceId,
  branch,
  previousBranch,
}: AgentBranchChange): Promise<void> {
  try {
    if (await openWorkspaceBranch(workspaceId, branch, previousBranch))
      withdraw(workspaceId);
  } catch (reason) {
    toast.error(errorText(reason));
  }
}

/** Put up the workspace's one notice, which stays: the user is often in their terminal. */
function raise(
  { workspaceId, branch, previousBranch }: AgentBranchChange,
  title: string,
  description: ReactNode,
): void {
  withdraw(workspaceId);
  // Never an id used before: Sonner drops a toast that takes the id of one it
  // is still dismissing.
  const id = `agent-branch:${workspaceId}:${++raised}`;
  shown.set(workspaceId, { id, branch, previousBranch });
  toast(title, {
    id,
    duration: Infinity,
    onDismiss: () => {
      if (shown.get(workspaceId)?.id === id) shown.delete(workspaceId);
    },
    icon: (
      <GitBranch
        className="h-4 w-4 text-(--aw-branch-edge)"
        aria-hidden="true"
      />
    ),
    description,
  });
}

const branchName = (name: string) => (
  <span className="font-mono text-(--aw-branch-edge)">{name}</span>
);

/** No way back is offered: switching would not undo the merge. */
function announceMerge(change: AgentBranchChange, workspaceName: string): void {
  raise(
    change,
    `${agentName(change.agent)} merged a branch`,
    <p className="break-words">
      {branchName(change.previousBranch)} is now part of {change.branch} in{" "}
      {workspaceName}.
    </p>,
  );
}

function announceSwitch(change: AgentBranchChange, workspaceName: string): void {
  const { branch, previousBranch, created } = change;
  let switching = false;
  const onSwitchBack = (): void => {
    if (switching) return;
    switching = true;
    void switchBack(change).finally(() => {
      switching = false;
    });
  };
  raise(
    change,
    `${agentName(change.agent)} ${created ? "started a" : "switched"} branch`,
    // The button is under the text: a branch name is too long to sit beside it.
    <>
      <p className="break-words">
        {workspaceName} is now on {branchName(branch)}
        {created && `, started from ${previousBranch}`}. Your work on{" "}
        {previousBranch} stays there.
      </p>
      <Button
        variant="secondary"
        size="xs"
        className="mt-2 h-auto! min-h-6 py-0.5 text-left break-all"
        onClick={onSwitchBack}
      >
        Switch back to {previousBranch}
      </Button>
    </>,
  );
}

/**
 * Says when an agent changes a workspace's branch, whichever workspace is open,
 * until the user dismisses it or the branch changes again.
 */
export function useAgentBranchNotice(): void {
  const { availableWorkspaces } = useWorkspace();
  const workspaces = useRef(availableWorkspaces);
  workspaces.current = availableWorkspaces;

  useEffect(() => {
    // Nothing is listed while the workspaces load.
    if (availableWorkspaces.length === 0) return;
    for (const workspaceId of shown.keys()) {
      if (!availableWorkspaces.some((ws) => ws.workspaceId === workspaceId))
        withdraw(workspaceId);
    }
  }, [availableWorkspaces]);

  useEffect(() => {
    const offChange = git.onAgentBranch((change) => {
      (change.merged ? announceMerge : announceSwitch)(
        change,
        workspaces.current.find((ws) => ws.workspaceId === change.workspaceId)
          ?.name ?? "The workspace",
      );
    });
    const offStatus = git.isAvailable()
      ? git.onStatusChanged((status) => {
          const notice = shown.get(status.workspaceId);
          if (notice !== undefined && status.branch !== notice.branch)
            withdraw(status.workspaceId);
        })
      : undefined;
    return () => {
      offChange();
      offStatus?.();
    };
  }, []);
}
