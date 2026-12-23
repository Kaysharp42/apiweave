import { beforeEach, describe, expect, it } from "vitest";
import useWorkspaceDialogsStore from "./WorkspaceDialogsStore";

beforeEach(() => {
  useWorkspaceDialogsStore.setState({
    isNewWorkflowPromptOpen: false,
    isOpenFromGitOpen: false,
  });
});

describe("WorkspaceDialogsStore", () => {
  it("opens and closes the new-workflow prompt", () => {
    useWorkspaceDialogsStore.getState().showNewWorkflowPrompt();
    expect(useWorkspaceDialogsStore.getState().isNewWorkflowPromptOpen).toBe(true);

    useWorkspaceDialogsStore.getState().hideNewWorkflowPrompt();
    expect(useWorkspaceDialogsStore.getState().isNewWorkflowPromptOpen).toBe(false);
  });

  it("opens and closes the open-from-git dialog independently", () => {
    useWorkspaceDialogsStore.getState().showOpenFromGit();
    expect(useWorkspaceDialogsStore.getState().isOpenFromGitOpen).toBe(true);
    expect(useWorkspaceDialogsStore.getState().isNewWorkflowPromptOpen).toBe(false);

    useWorkspaceDialogsStore.getState().hideOpenFromGit();
    expect(useWorkspaceDialogsStore.getState().isOpenFromGitOpen).toBe(false);
  });
});
