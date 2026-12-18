import { Suspense, useCallback } from "react";
import { toast } from "sonner";
import { PromptDialog } from "../molecules/PromptDialog";
import useWorkspaceDialogsStore from "../../stores/WorkspaceDialogsStore";
import useSidebarStore from "../../stores/SidebarStore";
import useShortcutsHelpStore from "../../stores/ShortcutsHelpStore";
import { useScopeContext } from "../../hooks/useScopeContext";
import { useShowWorkflow } from "../../hooks/useShowWorkflow";
import { createBlankWorkflow } from "../../utils/createBlankWorkflow";
import { getLogger } from "../../utils/logger";
import { lazyNamed } from "../../utils/lazyNamed";

const workspaceLog = getLogger("Workspace");

const KeyboardShortcutsHelp = lazyNamed(
  () => import("../organisms/KeyboardShortcutsHelp"),
  "KeyboardShortcutsHelp",
);
const OpenWorkspaceFromGitModal = lazyNamed(
  () => import("../organisms/OpenWorkspaceFromGitModal"),
  "OpenWorkspaceFromGitModal",
);

/**
 * The workspace's own overlays: the new-workflow prompt, the shortcuts sheet
 * and the open-from-git dialog. Mounted once by `MainLayout` so either the
 * canvas or Home can open them.
 */
export function WorkspaceDialogs() {
  const shortcutsHelpOpen = useShortcutsHelpStore((state) => state.isOpen);
  const closeShortcutsHelp = useShortcutsHelpStore((state) => state.close);
  const newWorkflowPromptOpen = useWorkspaceDialogsStore(
    (state) => state.isNewWorkflowPromptOpen,
  );
  const closeNewWorkflowPrompt = useWorkspaceDialogsStore(
    (state) => state.hideNewWorkflowPrompt,
  );
  const openFromGitOpen = useWorkspaceDialogsStore(
    (state) => state.isOpenFromGitOpen,
  );
  const closeOpenFromGit = useWorkspaceDialogsStore(
    (state) => state.hideOpenFromGit,
  );
  const { workspaceId, isReady: isScopeReady } = useScopeContext();
  const showWorkflow = useShowWorkflow();

  const handleCreateWorkflow = useCallback(
    async (name: string) => {
      if (!isScopeReady || !workspaceId) {
        toast.error(
          "Workspace context is still loading. Please retry once a workspace is selected.",
        );
        return;
      }

      try {
        const workflow = await createBlankWorkflow(workspaceId, name);
        showWorkflow(workflow);
        useSidebarStore.getState().signalWorkflowsRefresh();
      } catch (error) {
        workspaceLog.error("Error creating workflow:", error);
      }
    },
    [isScopeReady, showWorkflow, workspaceId],
  );

  return (
    <>
      {shortcutsHelpOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsHelp open onClose={closeShortcutsHelp} />
        </Suspense>
      )}

      {newWorkflowPromptOpen && (
        <PromptDialog
          open={true}
          onClose={closeNewWorkflowPrompt}
          onSubmit={handleCreateWorkflow}
          title="New workflow"
          message="Enter a name for your workflow."
          placeholder="My workflow"
          submitLabel="Create"
        />
      )}

      {openFromGitOpen && (
        <Suspense fallback={null}>
          <OpenWorkspaceFromGitModal isOpen onClose={closeOpenFromGit} />
        </Suspense>
      )}
    </>
  );
}
