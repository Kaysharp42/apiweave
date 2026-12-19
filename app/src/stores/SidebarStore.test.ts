import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "../types/Workflow";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    workflows: { list: vi.fn().mockResolvedValue({ items: [], total: 0 }) },
    projects: { list: vi.fn().mockResolvedValue({ items: [], total: 0 }) },
  },
}));

import useSidebarStore from "./SidebarStore";
import { apiweave } from "../utils/apiweaveClient";
import type { Project } from "../types/Project";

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
    const cached = makeWorkflow();
    useSidebarStore.setState({
      workflows: [cached, makeWorkflow({ workflowId: "wf2" })],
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

  it("drops a row that became attached to a project from the flat list", () => {
    const cached = makeWorkflow();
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

  it("drops a row that moved to another workspace from both lists", () => {
    const cached = makeWorkflow();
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
      allWorkflows: [makeWorkflow({ collectionId: "project-1" })],
    });

    useSidebarStore
      .getState()
      .applyWorkflowChange(makeWorkflow({ collectionId: null, rev: 2 }));

    expect(useSidebarStore.getState().workflowVersion).toBe(1);
  });

  it("ignores a row cached in neither list", () => {
    useSidebarStore.setState({
      workflows: [makeWorkflow({ workflowId: "wf-other" })],
      allWorkflows: [],
    });

    useSidebarStore.getState().applyWorkflowChange(makeWorkflow({ rev: 2 }));

    const state = useSidebarStore.getState();
    // Nothing on screen is stale, so there is nothing to refetch.
    expect(state.workflowVersion).toBe(0);
    expect(state.workflows).toHaveLength(1);
  });
});

describe("SidebarStore late responses", () => {
  beforeEach(() => {
    vi.mocked(apiweave.workflows.list).mockReset().mockResolvedValue({ items: [], total: 0 });
    vi.mocked(apiweave.projects.list).mockReset().mockResolvedValue({ items: [], total: 0 });
    useSidebarStore.setState({
      workflows: [],
      allWorkflows: [],
      projects: [],
      activeWorkspaceId: "ws1",
      isRefreshing: false,
    });
  });

  it("ignores workflows that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: Workflow[]; total: number }>();
    vi.mocked(apiweave.workflows.list).mockImplementationOnce(() => pending.promise);

    const fetchPromise = useSidebarStore.getState().fetchWorkflows();
    useSidebarStore.getState().setActiveWorkspaceId("ws2");
    pending.resolve({ items: [makeWorkflow({ workspaceId: "ws1" })], total: 1 });
    await fetchPromise;

    expect(useSidebarStore.getState().workflows).toEqual([]);
  });

  it("ignores all workflows that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: Workflow[]; total: number }>();
    vi.mocked(apiweave.workflows.list).mockImplementationOnce(() => pending.promise);

    const fetchPromise = useSidebarStore.getState().fetchAllWorkflows();
    useSidebarStore.getState().setActiveWorkspaceId("ws2");
    pending.resolve({ items: [makeWorkflow({ workspaceId: "ws1" })], total: 1 });
    await fetchPromise;

    expect(useSidebarStore.getState().allWorkflows).toEqual([]);
  });

  it("ignores projects that arrive after a workspace switch", async () => {
    const pending = deferred<{ items: Project[]; total: number }>();
    vi.mocked(apiweave.projects.list).mockImplementationOnce(() => pending.promise);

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
