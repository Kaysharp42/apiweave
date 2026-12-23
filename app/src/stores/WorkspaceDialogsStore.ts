import { create } from "zustand";

interface WorkspaceDialogsState {
  isNewWorkflowPromptOpen: boolean;
  isOpenFromGitOpen: boolean;
  showNewWorkflowPrompt: () => void;
  hideNewWorkflowPrompt: () => void;
  showOpenFromGit: () => void;
  hideOpenFromGit: () => void;
}

/**
 * The open state of the workspace's new-workflow prompt and open-from-git
 * dialog. A store because both are opened from the canvas and from Home, while
 * the dialogs themselves are mounted once for the shell.
 */
const useWorkspaceDialogsStore = create<WorkspaceDialogsState>()((set) => ({
  isNewWorkflowPromptOpen: false,
  isOpenFromGitOpen: false,
  showNewWorkflowPrompt: () => set({ isNewWorkflowPromptOpen: true }),
  hideNewWorkflowPrompt: () => set({ isNewWorkflowPromptOpen: false }),
  showOpenFromGit: () => set({ isOpenFromGitOpen: true }),
  hideOpenFromGit: () => set({ isOpenFromGitOpen: false }),
}));

export default useWorkspaceDialogsStore;
