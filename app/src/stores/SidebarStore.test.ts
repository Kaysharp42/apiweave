import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "../types/Workflow";
import type { WorkflowListItem } from "../types/WorkflowListItem";
import type { Project } from "../types/Project";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    workflows: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listItems: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    },
    projects: { list: vi.fn().mockResolvedValue({ items: [], total: 0 }) },
  },
}));

import useSidebarStore from "./SidebarStore";
import { apiweave } from "../utils/apiweaveClient";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "Workflow",
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    collectionId: null,
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Workflow;
}

function makeItem(overrides: Partial<WorkflowListItem> = {}): WorkflowListItem {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "Workflow",
    description: null,
    collectionId: null,
    selectedEnvironmentId: null,
    rev: 1,
    nodeCount: 0,
    callTargetIds: [],
    ...overrides,
  };
}

describe("SidebarStore.applyWorkflowChange", () => {
  beforeEach(() => {
    useSidebarStore.setState({
      workflows: [],
      allWorkflows: [],
      activeWorkspaceId: "ws1",
      workflowVersion: 0,
    });
  });

  it("patches a cached row in place without a refetch", () => {
    const cached = makeItem();
    useSidebarStore.setState({
      workflows: [cached, makeItem({ workflowId: "wf2" })],
      allWorkflows: [cached],
    });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ name: "Renamed", rev: 2 }));

    const state = useSidebarStore.getState();
    expect(state.workflows.map((w) => w.name)).toEqual(["Renamed", "Workflow"]);
    expect(state.allWorkflows[0]?.name).toBe("Renamed");
    expect(state.workflowVersion).toBe(0);
  });

  it("stores the projected list row for a change with call nodes", () => {
    useSidebarStore.setState({
      workflows: [makeItem()],
      allWorkflows: [makeItem()],
    });

    useSidebarStore.getState().applyWorkflowChange(
      makeWorkflow({
        nodes: [
          {
            nodeId: "n1",
            type: "http-request",
            position: { x: 0, y: 0 },
          },
          { nodeId: "n2", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "n3", type: "end", position: { x: 0, y: 0 } },
          {
            nodeId: "n4",
            type: "workflow",
            position: { x: 0, y: 0 },
            config: { targetWorkflowId: "wf-target" },
          },
        ] as Workflow["nodes"],
      }),
    );

    const state = useSidebarStore.getState();
    expect(state.workflows[0]?.nodeCount).toBe(4);
    expect(state.workflows[0]?.callTargetIds).toEqual(["wf-target"]);
    expect("nodes" in state.workflows[0]!).toBe(false);
  });

  it("drops a row that became attached to a project from the flat list", () => {
    const cached = makeItem();
    useSidebarStore.setState({ workflows: [cached], allWorkflows: [cached] });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ collectionId: "project-1", rev: 2 }));

    const state = useSidebarStore.getState();
    // `fetchWorkflows` passes includeAttached: false, so an attached row does
    // not belong in `workflows` — leaving it there showed it under the flat
    // section with a collectionId saying otherwise.
    expect(state.workflows).toEqual([]);
    // It is still part of the workspace, so the full list keeps it, updated.
    expect(state.allWorkflows).toHaveLength(1);
    expect(state.allWorkflows[0]?.collectionId).toBe("project-1");
  });

  it("keeps a row that joined a project in the full list, also when that was never read", () => {
    useSidebarStore.setState({ workflows: [makeItem()], allWorkflows: [] });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ collectionId: "project-1", rev: 2 }));

    expect(useSidebarStore.getState().allWorkflows).toHaveLength(1);
  });

  it("drops a row that moved to another workspace from both lists", () => {
    const cached = makeItem();
    useSidebarStore.setState({ workflows: [cached], allWorkflows: [cached] });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ workspaceId: "ws2", rev: 2 }));

    const state = useSidebarStore.getState();
    expect(state.workflows).toEqual([]);
    expect(state.allWorkflows).toEqual([]);
  });

  it("refetches when a row becomes newly eligible for the flat list", () => {
    // Cached as attached in the full list only; detaching it should surface it
    // under the flat section, at a position only the server can decide.
    useSidebarStore.setState({
      workflows: [],
      allWorkflows: [makeItem({ collectionId: "project-1" })],
    });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ collectionId: null, rev: 2 }));

    expect(useSidebarStore.getState().workflowVersion).toBe(1);
  });

  it("ignores a row cached in neither list", () => {
    useSidebarStore.setState({
      workflows: [makeItem({ workflowId: "wf-other" })],
      allWorkflows: [],
    });

    useSidebarStore.getState().applyWorkflowChange(makeWorkflow({ rev: 2 }));

    const state = useSidebarStore.getState();
    // Nothing on screen is stale, so there is nothing to refetch.
    expect(state.workflowVersion).toBe(0);
    expect(state.workflows).toHaveLength(1);
  });
});

describe("SidebarStore fetches", () => {
  beforeEach(() => {
    vi.mocked(apiweave.workflows.listItems)
      .mockReset()
      .mockResolvedValue({ items: [], total: 0 });
    vi.mocked(apiweave.projects.list)
      .mockReset()
      .mockResolvedValue({ items: [], total: 0 });
    useSidebarStore.setState({
      workflows: [],
      allWorkflows: [],
      projects: [],
      activeWorkspaceId: "ws1",
      isRefreshing: false,
    });
  });

  it("fetches the unattached and full lists through listItems", async () => {
    await useSidebarStore.getState().fetchWorkflows();
    await useSidebarStore.getState().fetchAllWorkflows();
    expect(apiweave.workflows.listItems).toHaveBeenCalledWith("ws1", false);
    expect(apiweave.workflows.listItems).toHaveBeenCalledWith("ws1", true);
    expect(apiweave.workflows.list).not.toHaveBeenCalled();
  });

  it("ignores workflows that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: WorkflowListItem[]; total: number }>();
    vi.mocked(apiweave.workflows.listItems).mockImplementationOnce(
      () => pending.promise,
    );

    const fetchPromise = useSidebarStore.getState().fetchWorkflows();
    useSidebarStore.getState().setActiveWorkspaceId("ws2");
    pending.resolve({
      items: [makeItem({ workspaceId: "ws1" })],
      total: 1,
    });
    await fetchPromise;

    expect(useSidebarStore.getState().workflows).toEqual([]);
  });

  it("ignores all workflows that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: WorkflowListItem[]; total: number }>();
    vi.mocked(apiweave.workflows.listItems).mockImplementationOnce(
      () => pending.promise,
    );

    const fetchPromise = useSidebarStore.getState().fetchAllWorkflows();
    useSidebarStore.getState().setActiveWorkspaceId("ws2");
    pending.resolve({
      items: [makeItem({ workspaceId: "ws1" })],
      total: 1,
    });
    await fetchPromise;

    expect(useSidebarStore.getState().allWorkflows).toEqual([]);
  });

  it("ignores projects that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: Project[]; total: number }>();
    vi.mocked(apiweave.projects.list).mockImplementationOnce(
      () => pending.promise,
    );

    const fetchPromise = useSidebarStore.getState().fetchProjects();
    useSidebarStore.getState().setActiveWorkspaceId("ws2");
    pending.resolve({
      items: [
        {
          id: "p1",
          collectionId: "p1",
          name: "Project",
          workflowCount: 0,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      total: 1,
    });
    await fetchPromise;

    expect(useSidebarStore.getState().projects).toEqual([]);
  });

  it("clears the refreshing flag when switching to no workspace", () => {
    useSidebarStore.setState({ activeWorkspaceId: "ws1", isRefreshing: true });
    useSidebarStore.getState().setActiveWorkspaceId(null);
    expect(useSidebarStore.getState().isRefreshing).toBe(false);
  });
});
