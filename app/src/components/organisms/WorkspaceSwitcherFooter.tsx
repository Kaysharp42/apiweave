import { GitBranch, Plus } from "lucide-react";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { shortcutLabel } from "../../constants/keyboardShortcuts";
import { Button } from "../atoms/Button";
import { Kbd } from "../atoms/Kbd";
import type { Workspace } from "../../types/Workspace";

interface WorkspaceSwitcherFooterProps {
  readonly hasGit: boolean;
  /** The workspace whose branches are listed; null with none. */
  readonly branchesOf: Workspace | null;
  /** A branch is being opened: the menu stays until that settles. */
  readonly busy: boolean;
  readonly query: string;
  readonly onNewWorkspace: () => void;
  readonly onOpenFromGit: () => void;
}

/** The switcher's foot: what makes a new workspace or branch. */
export function WorkspaceSwitcherFooter({
  hasGit,
  branchesOf,
  busy,
  query,
  onNewWorkspace,
  onOpenFromGit,
}: WorkspaceSwitcherFooterProps) {
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const openNewBranch = useWorkspaceSwitcherStore(
    (state) => state.openNewBranch,
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border p-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          disabled={busy}
          onClick={() => {
            close();
            onNewWorkspace();
          }}
        >
          New workspace
        </Button>
        {hasGit && (
          <Button
            variant="ghost"
            size="sm"
            icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}
            disabled={busy}
            onClick={() => {
              close();
              onOpenFromGit();
            }}
          >
            Open from git…
          </Button>
        )}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Kbd>{shortcutLabel("switchBranch")}</Kbd>
        {branchesOf !== null && (
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            disabled={busy}
            onClick={() => openNewBranch(branchesOf.workspaceId, query.trim())}
          >
            New branch
          </Button>
        )}
      </div>
    </div>
  );
}
