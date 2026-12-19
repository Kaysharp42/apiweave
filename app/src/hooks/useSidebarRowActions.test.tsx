// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../types/Project";
import type { Workflow } from "../types/Workflow";
import type { WorkflowListItem } from "../types/WorkflowListItem";

const { apiMock, toastMock } = vi.hoisted(() => ({
  apiMock: {
    workflows: {
      get: vi.fn(),
      update: vi.fn(),
      duplicate: vi.fn(),
      moveToWorkspace: vi.fn(),
    },
    projects: { moveToWorkspace: vi.fn(), update: vi.fn() },
  },
  toastMock: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../utils/apiweaveClient", () => ({ apiweave: apiMock }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("./useShowWorkflow", () => ({ useShowWorkflow: () => vi.fn() }));

import useTabStore from "../stores/TabStore";
import { useSidebarRowActions } from "./useSidebarRowActions";

function fullWorkflow(
  workflowId: string,
  workspaceId = "ws-1",
  nodeCount = 2,
): Workflow {
  return {
    workflowId,
    workspaceId,
    name: "Workflow",
    description: null,
    nodes: Array.from({ length: nodeCount }, (_, i) => ({
      nodeId: `n-${i}`,
      type: "http-request",
      position: { x: 0, y: 0 },
    })) as Workflow["nodes"],
    edges: [],
    variables: {},
    tags: [],
    collectionId: "p-1",
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function listItem(workflowId: string): WorkflowListItem {
  return {
    workflowId,
    workspaceId: "ws-1",
    name: "Workflow",
    description: null,
    collectionId: "p-1",
    selectedEnvironmentId: null,
    rev: 1,
    nodeCount: 2,
    callTargetIds: [],
  };
}

const project: Project = {
  id: "p-1",
  collectionId: "p-1",
  name: "Project",
  workflowCount: 2,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  apiMock.projects.moveToWorkspace.mockResolvedValue(null);
  apiMock.workflows.get.mockImplementation(
    async (_workspaceId: string, workflowId: string) =>
      fullWorkflow(workflowId, "ws-2", 2),
  );
});

describe("useSidebarRowActions project move", () => {
  it("re-reads only open members after moving a project and relocates their full tabs", async () => {
    const { result } = renderHook(() =>
      useSidebarRowActions({
        workspaceId: "ws-1",
        isScopeReady: true,
        selectedNav: "projects",
        refreshAll: vi.fn().mockResolvedValue(undefined),
        allWorkflows: [listItem("wf-1"), listItem("wf-2")],
        onWorkflowLeft: vi.fn(),
        onProjectLeft: vi.fn(),
      }),
    );
    useTabStore.getState().openTab(fullWorkflow("wf-1", "ws-1", 2));

    act(() => result.current.open.moveProjectToWorkspace(project));
    await act(async () => {
      await result.current.submit.moveProjectToWorkspace("ws-2");
    });

    expect(apiMock.workflows.get).toHaveBeenCalledTimes(1);
    expect(apiMock.workflows.get).toHaveBeenCalledWith("ws-2", "wf-1");
    const tab = useTabStore.getState().tabs[0];
    expect(tab?.workflow?.nodes).toHaveLength(2);
    expect(tab?.workflow?.workspaceId).toBe("ws-2");
  });

  it("leaves the move successful when re-reading an open member rejects", async () => {
    const refreshAll = vi.fn().mockResolvedValue(undefined);
    apiMock.workflows.get.mockRejectedValue(new Error("not found"));
    const { result } = renderHook(() =>
      useSidebarRowActions({
        workspaceId: "ws-1",
        isScopeReady: true,
        selectedNav: "projects",
        refreshAll,
        allWorkflows: [listItem("wf-1"), listItem("wf-2")],
        onWorkflowLeft: vi.fn(),
        onProjectLeft: vi.fn(),
      }),
    );
    useTabStore.getState().openTab(fullWorkflow("wf-1", "ws-1", 2));

    act(() => result.current.open.moveProjectToWorkspace(project));
    await act(async () => {
      await result.current.submit.moveProjectToWorkspace("ws-2");
    });

    await waitFor(() => expect(refreshAll).toHaveBeenCalledWith("projects"));
    expect(toastMock.success).toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});
