// @vitest-environment jsdom
import "../../__tests__/setup";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { Workflow } from "@shared/types/Workflow";
import type { WorkflowListItem } from "@shared/types/WorkflowListItem";
import type { ScopedEnvironment } from "../../types";

type Listener = (run: ProjectRun) => void;

const { apiMock, listeners, progress, workspaceFixture } = vi.hoisted(() => ({
  apiMock: {
    projects: {
      get: vi.fn(),
      listWorkflows: vi.fn(),
      addWorkflow: vi.fn(),
      listRuns: vi.fn(),
      run: vi.fn(),
      cancelRun: vi.fn(),
      runReport: vi.fn(),
    },
    workflows: { listItems: vi.fn(), create: vi.fn(), get: vi.fn() },
    environments: { list: vi.fn() },
    runs: { get: vi.fn().mockResolvedValue({ waitingFor: "Answer in the terminal." }) },
  },
  progress: new Map<string, (event: unknown) => void>(),
  listeners: [] as ((run: ProjectRun) => void)[],
  // A stable object per call: the page's load callback is keyed on the workspace.
  workspaceFixture: {
    currentWorkspace: {
      workspaceId: "ws-1",
      slug: "personal",
      name: "Personal",
    },
    currentOrg: { orgId: "org-1", slug: "personal", name: "Personal" },
    isLoading: false,
  },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: apiMock,
  onRunProgress: (runId: string, callback: (event: unknown) => void) => {
    progress.set(runId, callback);
    return () => progress.delete(runId);
  },
  onReconnect: () => () => undefined,
  onProjectRunChanged: (callback: Listener) => {
    listeners.push(callback);
    return () => listeners.splice(listeners.indexOf(callback), 1);
  },
  schedule: { isAvailable: () => false, get: vi.fn(), preview: vi.fn(), save: vi.fn(), remove: vi.fn() },
  desktop: { getBackground: vi.fn().mockResolvedValue({ closeToTray: true, openAtLogin: false }) },
}));
vi.mock("../../utils/downloadFile", () => ({ downloadReport: vi.fn() }));
// The page refreshes on agent writes; the subscription is not this test's job.
vi.mock("../../hooks/useAgentWriteRefresh", () => ({ default: () => {} }));
vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => workspaceFixture,
}));

import { WorkspaceProjectPage } from "../WorkspaceProjectPage";
import useCanvasStore from "../../stores/CanvasStore";
import useEnvironmentStore from "../../stores/EnvironmentStore";
import useTabStore from "../../stores/TabStore";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import { downloadReport } from "../../utils/downloadFile";
import { useProjectRun } from "../../hooks/useProjectRun";

const environment = (
  environmentId: string,
  name: string,
  isDefault: boolean,
): ScopedEnvironment => ({
  environmentId,
  name,
  variables: {},
  scopeType: "workspace",
  scopeId: "ws-1",
  isDefault,
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
});

function workflow(
  workflowId: string,
  name: string,
  collectionId: string | null,
): Workflow {
  return {
    workflowId,
    workspaceId: "ws-1",
    name,
    description: null,
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    collectionId,
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
  };
}

const project = {
  id: "p-1",
  collectionId: "p-1",
  name: "Shop API",
  description: "The storefront",
  color: "#FF5733",
  workflowCount: 1,
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
};

function item(w: Workflow): WorkflowListItem {
  return {
    workflowId: w.workflowId,
    workspaceId: w.workspaceId,
    name: w.name,
    description: w.description ?? null,
    collectionId: w.collectionId ?? null,
    selectedEnvironmentId: w.selectedEnvironmentId ?? null,
    rev: w.rev,
    nodeCount: w.nodes.length,
    callTargetIds: [],
  };
}

const projectWorkflow = workflow("wf-1", "Auth", "p-1");
const unassignedBilling = workflow("wf-2", "Billing", null);
const otherProjectOrders = workflow("wf-3", "Orders", "p-2");

function projectRun(overrides: Partial<ProjectRun> = {}): ProjectRun {
  return {
    projectRunId: "pr-1",
    projectId: "p-1",
    workspaceId: "ws-1",
    environmentId: "env-staging",
    trigger: "manual",
    status: "running",
    startedAt: "2026-10-07T10:00:00.000Z",
    finishedAt: null,
    items: [
      { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-auth", status: "running", durationMs: null },
      { workflowId: "wf-pay", workflowName: "Pay", continueOnFail: false, runId: null, status: "pending", durationMs: null },
    ],
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/personal/personal/projects/p-1"]}>
      <Routes>
        <Route
          path="/:orgSlug/:workspaceSlug/projects/:projectId"
          element={<WorkspaceProjectPage />}
        />
        <Route
          path="/:orgSlug/:workspaceSlug/workflows"
          element={<div>workflow canvas</div>}
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  listeners.length = 0;
  useCanvasStore.setState({ pendingRun: null });
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  // In the app the page's route covers the canvas; this is what tells opening
  // a workflow to leave the page.
  useCanvasSurfaceStore.setState({ isCovered: true });
  apiMock.workflows.get.mockImplementation(
    async (_workspaceId: string, workflowId: string) =>
      workflow(workflowId, "Fetched", "p-1"),
  );
  useEnvironmentStore.setState({
    environments: [
      environment("env-dev", "dev", false),
      environment("env-staging", "staging", true),
    ],
    loadedWorkspaceId: "ws-1",
  });
  apiMock.projects.get.mockResolvedValue(project);
  apiMock.projects.listWorkflows.mockResolvedValue([projectWorkflow]);
  apiMock.projects.addWorkflow.mockResolvedValue(null);
  apiMock.workflows.listItems.mockResolvedValue({
    items: [
      item(projectWorkflow),
      item(unassignedBilling),
      item(otherProjectOrders),
    ],
    total: 3,
  });
  apiMock.projects.listRuns.mockResolvedValue({ items: [], total: 0 });
  apiMock.projects.run.mockResolvedValue(projectRun());
  apiMock.projects.cancelRun.mockResolvedValue(projectRun());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WorkspaceProjectPage", () => {
  it("puts Run project and the environment picker in the title row", async () => {
    // Environments not loaded yet: the page loads them and picks the default.
    useEnvironmentStore.setState({ environments: [], loadedWorkspaceId: null });
    apiMock.environments.list.mockResolvedValue({
      items: [
        environment("env-dev", "dev", false),
        environment("env-staging", "staging", true),
      ],
      total: 2,
    });
    renderPage();

    const heading = await screen.findByRole("heading", { name: "Shop API" });
    // The title block wraps the heading's column and the actions column.
    const titleRow = heading.parentElement!.parentElement!;
    expect(
      within(titleRow).getByRole("button", { name: /Run project/ }),
    ).toBeInTheDocument();
    expect(
      await within(titleRow).findByRole("button", {
        name: "Environment: staging",
      }),
    ).toBeInTheDocument();
    expect(apiMock.environments.list).toHaveBeenCalledWith("ws-1");
    expect(within(titleRow).getByText("1 workflow")).toBeInTheDocument();
  });

  it("runs against the workspace default environment, follows progress live, and opens a workflow's run", async () => {
    // A workflow that has finished comes first: the wait is read from the one that runs.
    const done = { workflowId: "wf-seed", workflowName: "Seed", continueOnFail: false, runId: "run-seed", status: "completed" as const, durationMs: 100 };
    apiMock.projects.run.mockResolvedValue(projectRun({ items: [done, ...projectRun().items] }));
    renderPage();
    await screen.findByRole("heading", { name: "Shop API" });

    await userEvent.click(screen.getByRole("button", { name: /Run project/ }));
    expect(apiMock.projects.run).toHaveBeenCalledWith(
      "ws-1",
      "p-1",
      "env-staging",
    );

    let list = await screen.findByRole("list", {
      name: "Workflows in this project run",
    });
    expect(within(list).getByText("Auth")).toBeInTheDocument();
    expect(within(list).getByText("Pending")).toBeInTheDocument();
    // One run at a time per project.
    expect(screen.getByRole("button", { name: /Run project/ })).toBeDisabled();

    // The workflow that runs waits: read from its run, which holds what began before, and then followed.
    expect(await screen.findByText("Waiting: Answer in the terminal.")).toBeInTheDocument();
    expect(apiMock.runs.get).toHaveBeenCalledWith("ws-1", "run-auth");
    act(() => progress.get("run-auth")!({ kind: "run.waiting", runId: "run-auth", waitingFor: "" }));
    expect(screen.getByText("Waiting for an answer").closest('[role="status"]')).not.toBeNull();
    act(() => progress.get("run-auth")!({ kind: "run.waiting", runId: "run-auth", waitingFor: null }));
    expect(screen.queryByText(/^Waiting/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(apiMock.projects.cancelRun).toHaveBeenCalledWith("ws-1", "pr-1");

    act(() => {
      for (const listener of listeners) {
        listener(
          projectRun({
            status: "failed",
            finishedAt: "2026-10-07T10:00:02.000Z",
            items: [
              { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: false, runId: "run-auth", status: "failed", durationMs: 1200 },
              { workflowId: "wf-pay", workflowName: "Pay", continueOnFail: false, runId: null, status: "skipped", durationMs: null },
            ],
          }),
        );
      }
    });

    list = screen.getByRole("list", { name: "Workflows in this project run" });
    const rows = within(list).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Failed")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Skipped")).toBeInTheDocument();
    expect(within(list).getByText("1.2s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run project/ })).toBeEnabled();

    // Only a workflow that actually ran has a run to open.
    const openButtons = within(list).getAllByRole("button", { name: "Open run" });
    expect(openButtons).toHaveLength(1);
    await userEvent.click(openButtons[0]!);
    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-auth",
      runId: "run-auth",
    });
    expect(await screen.findByText("workflow canvas")).toBeInTheDocument();
    expect(apiMock.workflows.get).toHaveBeenCalledWith("ws-1", "wf-auth");
    expect(useTabStore.getState().activeTabIdByWorkspace["ws-1"]).toBe("wf-auth");
  });

  it("opens a workflow row in a tab and leaves the page for the canvas", async () => {
    renderPage();
    const list = await screen.findByRole("list", {
      name: "Workflows in this project",
    });

    await userEvent.click(within(list).getByText("Auth"));

    expect(await screen.findByText("workflow canvas")).toBeInTheDocument();
    expect(apiMock.workflows.get).toHaveBeenCalledWith("ws-1", "wf-1");
    expect(useTabStore.getState().tabs.map((tab) => tab.workflowId)).toEqual([
      "wf-1",
    ]);
    expect(useTabStore.getState().activeTabIdByWorkspace["ws-1"]).toBe("wf-1");
  });

  it("exports a finished project run's report from the Report menu", async () => {
    const finished = projectRun({ status: "failed" });
    apiMock.projects.listRuns.mockResolvedValue({
      items: [finished],
      total: 1,
    });
    apiMock.projects.runReport.mockResolvedValue("<testsuites/>");
    renderPage();
    await screen.findByRole("heading", { name: "Shop API" });

    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "JUnit XML" }));

    expect(apiMock.projects.runReport).toHaveBeenCalledWith(
      "ws-1",
      "pr-1",
      "junit",
    );
    await waitFor(() =>
      expect(downloadReport).toHaveBeenCalledWith(
        "apiweave-project-run-pr-1",
        "junit",
        "<testsuites/>",
      ),
    );
  });

  it("keeps a pushed change that lands before the run reply instead of the stale created record", async () => {
    const finished = projectRun({
      status: "failed",
      finishedAt: "2026-10-07T10:00:01.000Z",
      items: [
        { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: false, runId: "run-auth", status: "failed", durationMs: 10 },
        { workflowId: "wf-pay", workflowName: "Pay", continueOnFail: false, runId: null, status: "skipped", durationMs: null },
      ],
    });
    // The runner pushes the terminal record before `projects.run` resolves with the created one.
    apiMock.projects.run.mockImplementation(async () => {
      for (const listener of listeners) listener(finished);
      return projectRun({ status: "pending" });
    });
    renderPage();
    await screen.findByRole("heading", { name: "Shop API" });

    await userEvent.click(screen.getByRole("button", { name: /Run project/ }));

    const list = await screen.findByRole("list", {
      name: "Workflows in this project run",
    });
    expect(within(list).getByText("Skipped")).toBeInTheDocument();
    expect(within(list).queryByText("Pending")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Run project/ })).toBeEnabled(),
    );
  });

  it("runs with no environment when the user picks none, and lists earlier runs to switch between", async () => {
    apiMock.projects.listRuns.mockResolvedValue({
      items: [
        projectRun({ projectRunId: "pr-2", status: "completed", items: [{ workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "r2", status: "completed", durationMs: 5 }] }),
        projectRun({ projectRunId: "pr-1", status: "cancelled", environmentId: null, items: [{ workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "r1", status: "cancelled", durationMs: 5 }] }),
      ],
      total: 2,
    });
    renderPage();
    await screen.findByRole("heading", { name: "Shop API" });

    const history = await screen.findByRole("list", { name: "Project runs" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);
    const olderRow = within(history).getAllByRole("listitem")[1]!;
    expect(within(olderRow).getByText(/No environment/)).toBeInTheDocument();
    await userEvent.click(within(olderRow).getByRole("button"));
    const list = screen.getByRole("list", { name: "Workflows in this project run" });
    expect(within(list).getByText("Cancelled")).toBeInTheDocument();

    // A change to another project's run is not this page's business.
    act(() => {
      for (const listener of listeners) {
        listener(projectRun({ projectRunId: "other", projectId: "p-2" }));
      }
    });
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);

    await userEvent.click(
      screen.getByRole("button", { name: /^Environment:/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "No environment" }));
    await userEvent.click(screen.getByRole("button", { name: /Run project/ }));
    expect(apiMock.projects.run).toHaveBeenCalledWith("ws-1", "p-1", null);
  });

  it("assigns only a workflow that is not already in this project", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Shop API" });

    await userEvent.click(
      screen.getByRole("button", { name: "Assign existing…" }),
    );

    expect(
      screen.getByRole("menuitem", { name: "Billing" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Orders" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Auth" })).toBeNull();

    await userEvent.click(screen.getByRole("menuitem", { name: "Billing" }));
    expect(apiMock.projects.addWorkflow).toHaveBeenCalledWith(
      "ws-1",
      "p-1",
      "wf-2",
    );
  });

  it("forgets the previous project's runs and environment, and ignores its late reply", async () => {
    let resolveOld: (value: { items: ProjectRun[]; total: number }) => void = () => {};
    apiMock.projects.listRuns.mockImplementation(
      (_workspaceId: string, projectId: string) =>
        projectId === "p-1"
          ? new Promise((resolve) => {
              resolveOld = resolve;
            })
          : Promise.resolve({ items: [], total: 0 }),
    );
    const { result, rerender } = renderHook(
      ({ projectId }) => useProjectRun("ws-1", projectId),
      { initialProps: { projectId: "p-1" } },
    );
    act(() => result.current.setEnvironmentId("env-dev"));
    expect(result.current.environmentId).toBe("env-dev");

    rerender({ projectId: "p-2" });
    expect(result.current.environmentId).toBe("env-staging");
    await act(async () => {
      resolveOld({ items: [projectRun()], total: 1 });
      await Promise.resolve();
    });
    expect(result.current.runs).toEqual([]);
  });

  it("stops starting on a project change, and a stale reply does not clear the new project's start", async () => {
    const starts: Record<string, (run: ProjectRun) => void> = {};
    apiMock.projects.run.mockImplementation(
      (_workspaceId: string, projectId: string) =>
        new Promise<ProjectRun>((resolve) => {
          starts[projectId] = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ projectId }) => useProjectRun("ws-1", projectId),
      { initialProps: { projectId: "p-1" } },
    );

    await act(async () => {
      void result.current.startRun();
    });
    expect(result.current.isStarting).toBe(true);

    // Leaving the project ends its start; the new project can run at once.
    rerender({ projectId: "p-2" });
    expect(result.current.isStarting).toBe(false);

    await act(async () => {
      void result.current.startRun();
    });
    expect(result.current.isStarting).toBe(true);

    // The old project's reply lands while the new project's start is in flight.
    await act(async () => {
      starts["p-1"]!(projectRun({ projectId: "p-1" }));
      await Promise.resolve();
    });
    expect(result.current.isStarting).toBe(true);
    expect(result.current.runs).toEqual([]);

    await act(async () => {
      starts["p-2"]!(projectRun({ projectId: "p-2", projectRunId: "pr-2" }));
    });
    expect(result.current.isStarting).toBe(false);
    expect(result.current.runs.map((run) => run.projectRunId)).toEqual(["pr-2"]);
  });

  it("a start retired by leaving the project does not clear a later start after coming back", async () => {
    const starts: ((run: ProjectRun) => void)[] = [];
    apiMock.projects.run.mockImplementation(
      () =>
        new Promise<ProjectRun>((resolve) => {
          starts.push(resolve);
        }),
    );
    const { result, rerender } = renderHook(
      ({ projectId }) => useProjectRun("ws-1", projectId),
      { initialProps: { projectId: "p-1" } },
    );

    await act(async () => {
      void result.current.startRun();
    });
    rerender({ projectId: "p-2" });
    rerender({ projectId: "p-1" });
    await act(async () => {
      void result.current.startRun();
    });
    expect(result.current.isStarting).toBe(true);

    // The first start's reply is for this project, but a later start owns the flag.
    await act(async () => {
      starts[0]!(projectRun({ projectId: "p-1", projectRunId: "pr-old", status: "completed" }));
      await Promise.resolve();
    });
    expect(result.current.isStarting).toBe(true);

    await act(async () => {
      starts[1]!(projectRun({ projectId: "p-1", projectRunId: "pr-new" }));
    });
    expect(result.current.isStarting).toBe(false);
  });
});
