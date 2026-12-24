import { useNavigate } from "react-router";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { Button } from "../atoms/Button";
import type { Workspace } from "../../types/Workspace";

interface WorkspaceSwitcherSetupProps {
  readonly workspace: Workspace;
  /** Left arrow: back to the workspaces. */
  readonly onLeave: () => void;
}

/** In place of the branches of a workspace with no version history. */
export function WorkspaceSwitcherSetup({
  workspace,
  onLeave,
}: WorkspaceSwitcherSetupProps) {
  const { currentOrg } = useWorkspace();
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-3 p-3">
      <p className="text-body text-text-secondary">
        Turn on version history to use branches in {workspace.name}.
      </p>
      <Button
        variant="secondary"
        size="sm"
        data-branch-setup
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") onLeave();
        }}
        onClick={() => {
          close();
          navigate(
            `/${currentOrg?.slug ?? "personal"}/${workspace.slug}/settings/version-history`,
          );
        }}
      >
        Version history
      </Button>
    </div>
  );
}
