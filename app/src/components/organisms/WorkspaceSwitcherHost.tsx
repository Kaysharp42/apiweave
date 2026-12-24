import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { useWorkspaceGitStatuses } from "../../hooks/useWorkspaceGitStatuses";
import { CreateWorkspaceModal } from "./CreateWorkspaceModal";
import { NewBranchDialog } from "./NewBranchDialog";
import { DeleteBranchDialog } from "./DeleteBranchDialog";
import useBranchActionStore from "../../stores/BranchActionStore";
import { WorkspaceSwitcherMenu } from "./WorkspaceSwitcherMenu";
import type { Workspace } from "../../types/Workspace";

const MergeView = lazy(() =>
  import("./MergeView").then((module) => ({ default: module.MergeView })),
);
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
  const { refresh, switchTo, currentWorkspace, currentOrg } = useWorkspace();
  const navigate = useNavigate();
  const returnTo = useBranchActionStore((state) => state.returnTo);
  const conflict = useBranchActionStore((state) => state.conflict);
  const deleting = useBranchActionStore((state) => state.deleting);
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

  const closeMerge = (): void => {
    // Read the review again: the merge may have changed what it shows.
    useBranchActionStore.setState(({ finished }) => ({
      conflict: null,
      finished: finished + 1,
      returnTo: conflict?.workspaceId ?? null,
    }));
  };

  // Back to the review the merge came from, unless the user has moved to another workspace.
  useEffect(() => {
    if (returnTo === null) return;
    useBranchActionStore.setState({ returnTo: null });
    if (currentWorkspace?.workspaceId !== returnTo) return;
    navigate(
      `/${currentOrg?.slug ?? "personal"}/${currentWorkspace.slug}/review`,
    );
  }, [returnTo, currentWorkspace, currentOrg, navigate]);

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
      {deleting !== null && <DeleteBranchDialog deletion={deleting} />}
      {conflict?.state === "merging" && (
        <Suspense fallback={null}>
          <MergeView
            key={conflict.workspaceId}
            status={conflict}
            onClose={closeMerge}
            onStatus={(next) => {
              if (next.state === "merging")
                useBranchActionStore.setState({ conflict: next });
            }}
          />
        </Suspense>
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
