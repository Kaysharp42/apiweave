import { lazy, Suspense, useEffect, useState } from "react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { useWorkspaceGitStatuses } from "../../hooks/useWorkspaceGitStatuses";
import { CreateWorkspaceModal } from "./CreateWorkspaceModal";
import { NewBranchDialog } from "./NewBranchDialog";
import { WorkspaceSwitcherMenu } from "./WorkspaceSwitcherMenu";
import type { Workspace } from "../../types/Workspace";

const OpenWorkspaceFromGitModal = lazy(() =>
  import("./OpenWorkspaceFromGitModal").then((module) => ({
    default: module.OpenWorkspaceFromGitModal,
  })),
);

/**
 * The switcher's menu and dialogs, mounted once by the shell: they work with
 * the sidebar collapsed, and stay mounted across a workspace list refresh. A
 * workspace is created and switched to before the list reloads, and a dialog
 * replaced then would lose what it was saying about it: the author it asks
 * for, or the sync it could not finish.
 */
export function WorkspaceSwitcherHost() {
  const { refresh, switchTo } = useWorkspace();
  const view = useWorkspaceSwitcherStore((state) => state.view);
  const [createOpen, setCreateOpen] = useState(false);
  const [openFromGitOpen, setOpenFromGitOpen] = useState(false);
  const statuses = useWorkspaceGitStatuses();

  // The buttons live in the sidebar, so the one reading of every status is handed to them here.
  useEffect(() => {
    useWorkspaceSwitcherStore.setState({ statuses });
  }, [statuses]);
  useEffect(
    () => () =>
      useWorkspaceSwitcherStore.setState({
        view: { kind: "closed" },
        statuses: new Map(),
      }),
    [],
  );

  const handleCreated = async (workspace: Workspace): Promise<void> => {
    await refresh();
    switchTo(workspace.slug);
  };

  return (
    <>
      {view.kind === "menu" && (
        <WorkspaceSwitcherMenu
          onNewWorkspace={() => setCreateOpen(true)}
          onOpenFromGit={() => setOpenFromGitOpen(true)}
        />
      )}
      {view.kind === "newBranch" && (
        <NewBranchDialog workspaceId={view.workspaceId} name={view.name} />
      )}
      <CreateWorkspaceModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={handleCreated}
      />
      {openFromGitOpen && (
        <Suspense fallback={null}>
          <OpenWorkspaceFromGitModal
            isOpen
            onClose={() => setOpenFromGitOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
