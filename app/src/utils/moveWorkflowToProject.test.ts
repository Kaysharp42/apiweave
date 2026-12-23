import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { apiweave } from "./apiweaveClient";
import { moveWorkflowToProject } from "./moveWorkflowToProject";
import useTabStore from "../stores/TabStore";
import type { Workflow } from "../types/Workflow";

vi.mock("./apiweaveClient", () => ({
  apiweave: { workflows: { attachToCollection: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const attachToCollection = vi.mocked(apiweave.workflows.attachToCollection);

function workflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf-1",
    workspaceId: "ws-1",
    name: "Log in",
    description: null,
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    collectionId: null,
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 0,
    createdAt: "2026-07-20T00:00:00.000Z",
    updatedAt: "2026-07-20T00:00:00.000Z",
    ...overrides,
  };
}

function openTab(overrides: Partial<Workflow> = {}) {
  useTabStore.setState({
    tabs: [
      {
        id: "tab-1",
        workflowId: "wf-1",
        workspaceId: "ws-1",
        name: "Log in",
        workflow: workflow(overrides),
        isDirty: false,
      },
    ],
    activeTabIdByWorkspace: { "ws-1": "tab-1" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
});

describe("moveWorkflowToProject", () => {
  it("attaches through workflows.attachToCollection, with null to leave every project", async () => {
    const moved = workflow({ collectionId: null });
    attachToCollection.mockResolvedValue(moved);
    openTab();

    await moveWorkflowToProject("ws-1", "wf-1", null);

    expect(attachToCollection).toHaveBeenCalledWith("ws-1", "wf-1", null);
    expect(toast.success).toHaveBeenCalledWith(
      "Workflow removed from its project",
    );
  });

  it("writes the server's answer back into the open tab", async () => {
    const moved = workflow({ collectionId: "project-1" });
    attachToCollection.mockResolvedValue(moved);
    openTab();

    await moveWorkflowToProject("ws-1", "wf-1", "project-1");

    expect(useTabStore.getState().tabs[0]?.workflow?.collectionId).toBe(
      "project-1",
    );
    expect(toast.success).toHaveBeenCalledWith("Workflow moved to project");
  });

  it("leaves the tab list alone when the workflow is not open", async () => {
    attachToCollection.mockResolvedValue(workflow({ collectionId: "project-1" }));

    await moveWorkflowToProject("ws-1", "wf-1", "project-1");

    expect(useTabStore.getState().tabs).toEqual([]);
  });

  it("rethrows so each caller can report the failure", async () => {
    attachToCollection.mockRejectedValue(new Error("not found"));

    await expect(moveWorkflowToProject("ws-1", "wf-1", "project-1")).rejects.toThrow(
      "not found",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
