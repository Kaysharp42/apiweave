// @vitest-environment jsdom
import "../../__tests__/setup";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunOperations } from "@shared/types/RunOperations";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent";
import type { ScopedEnvironment } from "../../types";

const { apiMock, started, finished, workspaceFixture } = vi.hoisted(() => ({
  apiMock: {
    runs: { overview: vi.fn(), operations: vi.fn(), workflowDetail: vi.fn(), get: vi.fn(), checkInputs: vi.fn(), create: vi.fn() },
    workflows: { get: vi.fn(), listRevisions: vi.fn(), getRevision: vi.fn() },
  },
  started: [] as ((event: RunStartedEvent) => void)[],
  finished: [] as ((event: RunFinishedEvent) => void)[],
  workspaceFixture: {
    currentWorkspace: { workspaceId: "ws-1", slug: "shop", name: "Shop" },
    currentOrg: null,
    isLoading: false,
  },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: apiMock,
  onRunStarted: (callback: (event: RunStartedEvent) => void) => {
    started.push(callback);
    return () => started.splice(started.indexOf(callback), 1);
  },
  // An open row's run record follows its own run's topic; these tests do not drive it.
  onRunProgress: () => () => undefined,
  onRunFinished: (callback: (event: RunFinishedEvent) => void) => {
    finished.push(callback);
    return () => finished.splice(finished.indexOf(callback), 1);
  },
  onProjectRunChanged: () => () => undefined,
  IpcError: class IpcError extends Error {},
  // No agent bridge outside Electron: Hand to an agent is not offered.
  agents: { isAvailable: () => false },
  // The setup checklist reads these; its own test covers what they say.
  git: { isAvailable: () => false, listAccounts: async () => ({ accounts: [], clis: [] }) },
  mcp: { isAvailable: () => false },
}));
vi.mock("../../hooks/useAgentWriteRefresh", () => ({ default: () => {}, useAgentWriteRefresh: () => {} }));
vi.mock("../../contexts/WorkspaceContext", () => ({ useWorkspace: () => workspaceFixture }));
vi.mock("../../hooks/useScopeContext", () => ({ useScopeContext: () => ({ workspaceSlug: "shop" }) }));

import { HomePage } from "../HomePage";
import useCanvasStore from "../../stores/CanvasStore";
import useMissingRunInputsStore from "../../stores/MissingRunInputsStore";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import useEnvironmentStore from "../../stores/EnvironmentStore";
import useOnboardingStore from "../../stores/OnboardingStore";
import useRunOverviewPrefsStore from "../../stores/RunOverviewPrefsStore";
import useTabStore from "../../stores/TabStore";
import useTutorialStore from "../../stores/TutorialStore";
import useWorkspaceDialogsStore from "../../stores/WorkspaceDialogsStore";

const environment = (environmentId: string, name: string): ScopedEnvironment => ({
  environmentId,
  name,
  variables: {},
  scopeType: "workspace",
  scopeId: "ws-1",
  isDefault: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

function mark(status: RunOverviewMark["status"], runId: string | null, at: string, extra: Partial<RunOverviewMark> = {}): RunOverviewMark {
  return {
    runId,
    projectRunId: null,
    status,
    trigger: "manual",
    at,
    durationMs: 1200,
    environmentId: "env-staging",
    startedBy: { kind: "user" },
    failureMessage: null,
    workflowRev: 3,
    iterationCount: 1,
    ...extra,
  };
}

const PACE = { usualMs: null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false };

/** Checkout (failing: Create order) and Catalog (passing). */
function overview(environmentId: string | null = "env-staging"): RunOverview {
  return {
    workspaceId: "ws-1",
    environmentId,
    runsPerWorkflow: 30,
    groups: [
      {
        projectId: "p-checkout",
        name: "Checkout",
        lastRunAt: "2026-12-15T14:30:00.000Z",
        marks: [],
        latestProjectRun: null,
        workflows: [
          {
            workflowId: "wf-order",
            name: "Create order",
            lastRunAt: "2026-12-15T14:30:00.000Z",
            marks: [
              mark("completed", "run-1", "2026-12-15T09:40:00.000Z"),
              mark("failed", "run-2", "2026-12-15T14:30:00.000Z", {
                failureMessage: "POST /orders → 500, expected 201",
                startedBy: { kind: "agent", name: "claude-code" },
              }),
            ],
            pace: PACE,
          },
        ],
      },
      {
        projectId: "p-catalog",
        name: "Catalog",
        lastRunAt: "2026-12-15T13:02:00.000Z",
        marks: [],
        latestProjectRun: null,
        workflows: [
          {
            workflowId: "wf-search",
            name: "Search catalog",
            lastRunAt: "2026-12-15T13:02:00.000Z",
            marks: [mark("completed", "run-3", "2026-12-15T13:02:00.000Z")],
            pace: PACE,
          },
        ],
      },
    ],
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/personal/shop/home"]}>
      <Routes>
        <Route path="/:orgSlug/:workspaceSlug/home" element={<HomePage />} />
        <Route path="/personal/:workspaceSlug/workflows" element={<div>workflow canvas</div>} />
        <Route path="/personal/:workspaceSlug/projects/:projectId" element={<div>project page</div>} />
        <Route path="/personal/:workspaceSlug/tutorials" element={<div>tutorials page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const SLOT = (hoursAgo: number, medianMs: number) => ({
  at: new Date(Date.parse("2026-12-16T09:00:00.000Z") - hoursAgo * 3_600_000).toISOString(),
  medianMs,
  count: 4,
});

function operations(): RunOperations {
  return {
    workspaceId: "ws-1",
    environmentId: "env-staging",
    operations: [
      {
        method: "POST",
        path: "/orders",
        label: "POST /orders",
        workflows: [{ workflowId: "wf-order", name: "Create order", nodeIds: ["n-order"] }],
        environmentId: "env-staging",
        pace: { usualMs: 400, recentMs: 900, slower: true, slowerSince: "2026-12-16T06:00:00.000Z" },
        latency: [SLOT(48, 380), SLOT(24, 410), SLOT(3, 900)],
        calls: 120,
        failures: 3,
      },
      {
        method: "GET",
        path: "/products/{id}",
        label: "GET /products/{id}",
        workflows: [
          { workflowId: "wf-search", name: "Search catalog", nodeIds: ["n-1"] },
          { workflowId: "wf-order", name: "Create order", nodeIds: ["n-2"] },
          { workflowId: "wf-a", name: "Alpha", nodeIds: ["n-3"] },
          { workflowId: "wf-b", name: "Beta", nodeIds: ["n-4"] },
        ],
        environmentId: "env-dev",
        pace: { usualMs: 120, recentMs: 125, slower: false, slowerSince: null },
        latency: [SLOT(6, 118)],
        calls: 40,
        failures: 0,
      },
    ],
  };
}

beforeEach(() => {
  apiMock.runs.operations.mockReset();
  apiMock.runs.operations.mockResolvedValue(operations());
  started.length = 0;
  finished.length = 0;
  apiMock.runs.overview.mockReset();
  apiMock.runs.overview.mockResolvedValue(overview());
  // An open row's detail and run record: these tests read the list, not the timings.
  apiMock.runs.workflowDetail.mockReset();
  apiMock.runs.workflowDetail.mockRejectedValue(new Error("not in this test"));
  apiMock.runs.checkInputs.mockReset();
  apiMock.runs.checkInputs.mockResolvedValue({ workspaceId: "ws-1", workflowId: "wf-order", workflowName: "Create order", environment: null, missing: [] });
  apiMock.runs.create.mockReset();
  apiMock.runs.create.mockResolvedValue({ runId: "run-new" });
  useMissingRunInputsStore.setState({ shown: null });
  apiMock.runs.get.mockReset();
  apiMock.runs.get.mockImplementation(async (_workspaceId: string, runId: string) => ({
    runId, workspaceId: "ws-1", workflowId: "wf-order", status: "failed", trigger: "manual", variables: {}, results: [],
    nodeStatuses: {}, rev: 1, createdAt: "2026-12-16T09:00:00.000Z", updatedAt: "2026-12-16T09:00:00.000Z", resolvedSecrets: [],
  }));
  apiMock.workflows.get.mockImplementation(async (_workspaceId: string, workflowId: string) => ({ workflowId, workspaceId: "ws-1", name: "Create order" }));
  useEnvironmentStore.setState({ environments: [environment("env-dev", "dev"), environment("env-staging", "staging")], loadedWorkspaceId: "ws-1" });
  useCanvasStore.setState({ pendingRun: null });
  useOnboardingStore.setState({ onboarding: null });
  useRunOverviewPrefsStore.setState({ byWorkspace: {} });
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  useCanvasSurfaceStore.setState({ isCovered: true });
  useTutorialStore.setState({ completedLessonIds: [], lastLessonId: null });
  useWorkspaceDialogsStore.setState({
    isNewWorkflowPromptOpen: false,
    isOpenFromGitOpen: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("HomePage", () => {
  it("says what is failing, in the busiest environment, and opens only the project with a failure", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "1 workflow is failing on staging" })).toBeInTheDocument();
    expect(screen.getByText("Create order failed its last run.")).toBeInTheDocument();
    expect(apiMock.runs.overview).toHaveBeenCalledWith({ workspaceId: "ws-1" });
    // The page head names the workspace these runs belong to.
    expect(screen.getByText("Shop")).toBeInTheDocument();
    // The failing project is open; the passing one stays closed.
    expect(screen.getByRole("button", { name: /^Checkout/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /^Catalog/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("POST /orders → 500, expected 201")).toBeInTheDocument();
    expect(screen.queryByText("Search catalog")).not.toBeInTheDocument();
  });

  it("lists a workflow's runs newest first, shows the chosen one, and opens it on the canvas", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));

    const runs = screen.getByRole("list", { name: "Recent runs" });
    const rows = within(runs).getAllByRole("button");
    expect(rows[0]).toHaveTextContent("claude-code");
    expect(rows[0]).toHaveTextContent("POST /orders → 500, expected 201");
    expect(rows[1]).toHaveTextContent("Passed");
    // The newest run is shown until another is chosen; choosing stays on Home.
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    await user.click(rows[1]!);
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(screen.queryByText("workflow canvas")).not.toBeInTheDocument();
    // A failed step-timings read leaves the list usable and says so.
    expect(await screen.findByText(/Step timings could not be loaded/)).toBeInTheDocument();

    // ↑ returns to the newest run, and O opens it on the canvas.
    await user.keyboard("{ArrowUp}");
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    await user.keyboard("o");
    await waitFor(() => expect(screen.getByText("workflow canvas")).toBeInTheDocument());
    expect(useCanvasStore.getState().pendingRun).toMatchObject({ workflowId: "wf-order", runId: "run-2" });
  });

  it("says Project run · schedule where Home names who started a scheduled project run", async () => {
    const withSchedule = overview();
    withSchedule.groups[0]!.workflows[0]!.marks[0] = mark(
      "completed",
      "run-1",
      "2026-12-15T09:40:00.000Z",
      { trigger: "schedule", startedBy: { kind: "project", projectRunId: "pr-1" } },
    );
    apiMock.runs.overview.mockResolvedValue(withSchedule);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));

    const rows = within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button");
    expect(rows[1]).toHaveTextContent("Project run · schedule");
    await user.click(rows[1]!);
    expect(screen.getByRole("region", { name: /^Run at / })).toHaveTextContent(
      "Project run · schedule",
    );
  });

  it("moves the chart's chosen run with ←/→ and Home/End, updating the list and opened run", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));

    const chart = screen.getByRole("group", { name: "Create order: time taken by the last 2 runs" });
    const columns = within(chart).getAllByRole("button");
    const rows = within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button");
    expect(columns).toHaveLength(2);
    expect(columns[1]).toHaveAttribute("aria-pressed", "true");
    expect(columns[1]).toHaveAttribute("tabindex", "0");
    expect(columns[0]).toHaveAttribute("tabindex", "-1");

    columns[1]!.focus();
    await user.keyboard("{ArrowLeft}");
    expect(columns[0]).toHaveAttribute("aria-pressed", "true");
    expect(columns[0]).toHaveFocus();
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: /^Run at / })).toHaveTextContent("Passed at");

    await user.keyboard("{ArrowRight}");
    expect(columns[1]).toHaveAttribute("aria-pressed", "true");
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: /^Run at / })).toHaveTextContent("Failed at");

    await user.keyboard("{Home}");
    expect(columns[0]).toHaveAttribute("aria-pressed", "true");
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    await user.keyboard("{End}");
    expect(columns[1]).toHaveAttribute("aria-pressed", "true");
    expect(rows[0]).toHaveAttribute("aria-current", "true");

    // Enter on the chart opens the chosen older run, same as O in the list.
    await user.keyboard("{ArrowLeft}");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByText("workflow canvas")).toBeInTheDocument());
    expect(useCanvasStore.getState().pendingRun).toMatchObject({ workflowId: "wf-order", runId: "run-1" });
  });

  it("opens the chosen run with Enter in the run list, while Space keeps choosing it", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));

    const rows = within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button");
    rows[1]!.focus();
    await user.keyboard(" ");
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(screen.queryByText("workflow canvas")).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByText("workflow canvas")).toBeInTheDocument());
    expect(useCanvasStore.getState().pendingRun).toMatchObject({ workflowId: "wf-order", runId: "run-1" });
  });

  it("offers the rerun key only while the chosen run failed", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    expect(screen.getByText("rerun failed steps")).toBeInTheDocument();
    await user.click(within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button")[1]!);
    expect(screen.queryByText("rerun failed steps")).not.toBeInTheDocument();
  });

  it("shows a failed run's whole reason, wrapped, above its steps", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    const reason = await screen.findByRole("region", { name: "Why it failed" });
    expect(reason).toHaveTextContent("POST /orders → 500, expected 201");
    await user.click(within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button")[1]!);
    expect(screen.queryByRole("region", { name: "Why it failed" })).not.toBeInTheDocument();
  });

  it("announces what a run waits for, and then does not say that it waits for a node", async () => {
    apiMock.runs.get.mockImplementation(async (_workspaceId: string, runId: string) => ({
      runId, status: "running", results: [], nodeStatuses: {}, waitingFor: "Answer in the terminal.",
    }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));

    const line = await screen.findByText("Waiting: Answer in the terminal.");
    expect(line.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByText("Waiting for the first node to finish…")).not.toBeInTheDocument();
  });

  it("opens the chosen run from its own Open on canvas button", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    await user.click(within(await screen.findByRole("region", { name: /^Run at / })).getByRole("button", { name: "Open on canvas" }));
    await waitFor(() => expect(useCanvasStore.getState().pendingRun).toMatchObject({ workflowId: "wf-order", runId: "run-2" }));
  });

  it("reruns a failed run's failed steps in the environment it ran in, with R", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    within(screen.getByRole("list", { name: "Recent runs" })).getAllByRole("button")[0]!.focus();
    await user.keyboard("r");
    await waitFor(() =>
      expect(apiMock.runs.create).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        workflowId: "wf-order",
        selectedEnvironmentId: "env-staging",
        resume: { fromRunId: "run-2" },
      }),
    );
    // A pass has nothing to rerun.
    await user.keyboard("{ArrowDown}r");
    expect(apiMock.runs.create).toHaveBeenCalledTimes(1);
  });

  it("asks for a missing value instead of rerunning without it", async () => {
    const user = userEvent.setup();
    apiMock.runs.checkInputs.mockResolvedValue({
      workspaceId: "ws-1",
      workflowId: "wf-order",
      workflowName: "Create order",
      environment: { environmentId: "env-staging", name: "staging" },
      missing: [{ kind: "secret", name: "API_KEY", reason: "unset", storedIn: null, usedBy: [] }],
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    await user.click(within(await screen.findByRole("region", { name: /^Run at / })).getByRole("button", { name: "Rerun failed steps" }));
    await waitFor(() => expect(useMissingRunInputsStore.getState().shown).not.toBeNull());
    expect(apiMock.runs.create).not.toHaveBeenCalled();
  });

  it("compares the version that last passed with the workflow now", async () => {
    const user = userEvent.setup();
    const node = (url: string) => ({ nodeId: "n-order", type: "http-request", label: "POST /orders", position: { x: 0, y: 0 }, config: { url, method: "POST" } });
    apiMock.workflows.get.mockResolvedValue({ workflowId: "wf-order", workspaceId: "ws-1", name: "Create order", rev: 5, nodes: [node("/v2/orders")], edges: [] });
    apiMock.workflows.listRevisions.mockResolvedValue([
      { revisionId: "rev-a", workflowId: "wf-order", source: "agent:claude-code", workflowRev: 3, nodeCount: 1, edgeCount: 0, createdAt: "2026-12-15T10:00:00.000Z" },
    ]);
    apiMock.workflows.getRevision.mockResolvedValue({
      revisionId: "rev-a",
      workflowId: "wf-order",
      source: "agent:claude-code",
      workflowRev: 3,
      nodeCount: 1,
      edgeCount: 0,
      createdAt: "2026-12-15T10:00:00.000Z",
      snapshot: { name: "Create order", description: null, nodes: [node("/orders")], edges: [], variables: {}, tags: [], nodeTemplates: [] },
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create order" }));
    await user.click(within(await screen.findByRole("region", { name: /^Run at / })).getByRole("button", { name: "Compare with last pass" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/^The version that passed at .*Edited since by claude-code\.$/)).toBeInTheDocument();
    const changed = within(within(dialog).getByRole("list", { name: "Changed nodes" })).getByRole("listitem");
    expect(changed).toHaveTextContent("Changed");
    expect(changed).toHaveTextContent("POST /orders");
    expect(changed).toHaveTextContent("url");
  });

  it("opens a run from its mark on the strip", async () => {
    const user = userEvent.setup();
    renderPage();
    const strip = await screen.findByRole("group", { name: "Create order: last 2 runs, 1 failed, failing" });
    await user.click(within(strip).getByRole("button", { name: /^Failed/ }));
    await waitFor(() => expect(useCanvasStore.getState().pendingRun).toMatchObject({ runId: "run-2" }));
  });

  it("asks again for every environment or for one, from the picker", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    apiMock.runs.overview.mockResolvedValue(overview(null));
    await user.click(screen.getByRole("button", { name: "Environment: staging" }));
    await user.click(await screen.findByRole("option", { name: "All environments" }));
    await waitFor(() => expect(apiMock.runs.overview).toHaveBeenLastCalledWith({ workspaceId: "ws-1", environmentId: null }));
    expect(await screen.findByRole("heading", { name: "1 workflow is failing" })).toBeInTheDocument();
  });

  it("hides staging runs when switching to dev fails", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
    apiMock.runs.overview.mockRejectedValueOnce(new Error("database is locked"));
    await user.click(screen.getByRole("button", { name: "Environment: staging" }));
    await user.click(await screen.findByRole("option", { name: "dev" }));
    await screen.findByText("database is locked");
    expect(screen.queryByText("Create order")).not.toBeInTheDocument();
  });

  it("refreshes when a run in this workspace starts and when it finishes", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
    expect(apiMock.runs.overview).toHaveBeenCalledTimes(1);

    apiMock.runs.overview.mockResolvedValue({
      ...overview(),
      groups: overview().groups.map((group) => ({
        ...group,
        workflows: group.workflows.map((workflow) => ({ ...workflow, marks: [mark("completed", "run-9", "2026-12-15T15:00:00.000Z")] })),
      })),
    });
    act(() => started.forEach((listener) => listener({ runId: "run-9", workspaceId: "ws-1", workflowId: "wf-order", iteration: null , startedBy: null })));
    act(() => started.forEach((listener) => listener({ runId: "run-x", workspaceId: "ws-other", workflowId: "wf-x", iteration: null , startedBy: null })));
    expect(await screen.findByRole("heading", { name: "All 2 workflows passed their last run on staging" }, { timeout: 2000 })).toBeInTheDocument();
    expect(apiMock.runs.overview).toHaveBeenCalledTimes(2);
    // Only the workflow that ran is read again, in the environment on screen.
    expect(apiMock.runs.overview).toHaveBeenLastCalledWith({ workspaceId: "ws-1", environmentId: "env-staging", workflowIds: ["wf-order"] });

    act(() => finished.forEach((listener) => listener({ runId: "run-x", workspaceId: "ws-other", workflowId: "wf-x", iteration: null, status: "completed" })));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(apiMock.runs.overview).toHaveBeenCalledTimes(2);

    act(() => finished.forEach((listener) => listener({ runId: "run-9", workspaceId: "ws-1", workflowId: "wf-order", iteration: null, status: "completed" })));
    await waitFor(() => expect(apiMock.runs.overview).toHaveBeenCalledTimes(3), { timeout: 2000 });
  });

  it("says nothing has run yet", async () => {
    apiMock.runs.overview.mockResolvedValue({
      ...overview(),
      groups: [{ projectId: null, name: null, lastRunAt: null, marks: [], latestProjectRun: null, workflows: [{ workflowId: "wf-1", name: "Draft", lastRunAt: null, marks: [], pace: PACE }] }],
    });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Nothing has run on staging yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Not in a project/ })).toBeInTheDocument();
  });

  it("offers a retry when the overview cannot be read", async () => {
    apiMock.runs.overview.mockRejectedValueOnce(new Error("database is locked"));
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText("database is locked")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "1 workflow is failing on staging" })).toBeInTheDocument();
  });

  it("keeps the runs on screen when a refresh fails, says so, and recovers on retry", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    apiMock.runs.overview.mockRejectedValueOnce(new Error("database is locked"));
    act(() => started.forEach((listener) => listener({ runId: "run-9", workspaceId: "ws-1", workflowId: "wf-order", iteration: null , startedBy: null })));
    const notice = await screen.findByRole("alert", {}, { timeout: 2000 });
    expect(notice).toHaveTextContent("database is locked");
    expect(screen.getByRole("heading", { name: "1 workflow is failing on staging" })).toBeInTheDocument();

    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("refreshes when a run that was already running when Home opened finishes", async () => {
    const running = overview();
    apiMock.runs.overview.mockResolvedValue({
      ...running,
      groups: running.groups.map((group) => ({
        ...group,
        workflows: group.workflows.map((workflow) => ({ ...workflow, marks: [mark("running", "run-live", "2026-12-16T08:59:00.000Z")] })),
      })),
    });
    renderPage();
    await screen.findByRole("heading", { name: /running/ });

    apiMock.runs.overview.mockResolvedValue(overview());
    const callsBefore = apiMock.runs.overview.mock.calls.length;
    act(() => finished.forEach((listener) => listener({ runId: "run-live", workspaceId: "ws-1", workflowId: "wf-order", iteration: null, status: "completed" })));
    await waitFor(() => expect(apiMock.runs.overview.mock.calls.length).toBe(callsBefore + 1), { timeout: 2000 });
  });

  it("does not carry the environment choice over to another workspace", async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
    apiMock.runs.overview.mockResolvedValue(overview(null));
    await user.click(screen.getByRole("button", { name: "Environment: staging" }));
    await user.click(await screen.findByRole("option", { name: "All environments" }));
    await waitFor(() => expect(apiMock.runs.overview).toHaveBeenLastCalledWith({ workspaceId: "ws-1", environmentId: null }));

    const original = workspaceFixture.currentWorkspace;
    workspaceFixture.currentWorkspace = { workspaceId: "ws-2", slug: "other", name: "Other" };
    try {
      view.rerender(
        <MemoryRouter initialEntries={["/personal/shop/home"]}>
          <Routes>
            <Route path="/:orgSlug/:workspaceSlug/home" element={<HomePage />} />
          </Routes>
        </MemoryRouter>,
      );
      await waitFor(() => expect(apiMock.runs.overview).toHaveBeenLastCalledWith({ workspaceId: "ws-2" }));
    } finally {
      workspaceFixture.currentWorkspace = original;
    }
  });

  it("leaves / alone when there is no search box to focus", async () => {
    apiMock.runs.overview.mockResolvedValue({
      ...overview(),
      groups: [{ projectId: null, name: null, lastRunAt: null, marks: [], latestProjectRun: null, workflows: [] }],
    });
    renderPage();
    await screen.findByRole("heading", { name: "Nothing has run on staging yet" });
    const event = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("goes to a project's page", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Open Checkout" }));
    expect(await screen.findByText("project page")).toBeInTheDocument();
  });

  it("offers the workspace actions and shortcut hints on Home", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    await user.click(screen.getByRole("button", { name: "New workflow" }));
    expect(useWorkspaceDialogsStore.getState().isNewWorkflowPromptOpen).toBe(true);

    await user.click(screen.getByRole("button", { name: /Open from git/ }));
    expect(useWorkspaceDialogsStore.getState().isOpenFromGitOpen).toBe(true);

    expect(screen.getByRole("button", { name: "Start tutorial" })).toBeInTheDocument();
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText("Commands")).toBeInTheDocument();
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Shortcuts")).toBeInTheDocument();
  });

  it("says Continue tutorial once progress exists and opens the tutorial library", async () => {
    useTutorialStore.setState({ completedLessonIds: ["first-workflow"], lastLessonId: null });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    await user.click(screen.getByRole("button", { name: "Continue tutorial" }));
    expect(await screen.findByText("tutorials page")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start tutorial" })).toBeNull();
  });

  it("keeps the actions and shortcut hints in the no-workflows empty state", async () => {
    apiMock.runs.overview.mockResolvedValue({
      ...overview(),
      groups: [{ projectId: null, name: null, lastRunAt: null, marks: [], latestProjectRun: null, workflows: [] }],
    });
    renderPage();
    expect(await screen.findByRole("heading", { name: "No workflows yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workflow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start tutorial" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open from git/ })).toBeInTheDocument();
    expect(screen.getByText("Shortcuts")).toBeInTheDocument();
  });

  it("welcomes a new profile with no workflows until setup is skipped", async () => {
    const user = userEvent.setup();
    apiMock.runs.overview.mockResolvedValue({ ...overview(), groups: [] });
    // Saving the skip fails, so the state stays pending: the welcome goes all the same.
    const finishSetup = vi.fn(async () => undefined);
    useOnboardingStore.setState({ onboarding: { setupPending: true, release: null, savedSettings: [] }, finishSetup });
    renderPage();

    expect(await screen.findByRole("heading", { name: "Welcome to APIWeave" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(finishSetup).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(await screen.findByRole("heading", { name: "No workflows yet" })).toBeInTheDocument();
    expect(screen.queryByText("Optional setup")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workflow" })).toHaveFocus();
  });

  it("keeps the runs table once there are workflows, retiring setup, with the upgrade notice above the tabs", async () => {
    const finishSetup = vi.fn(async () => undefined);
    // The notice is only for the version that is running.
    vi.stubEnv("VITE_APP_VERSION", "1.7.0");
    const release = { from: "1.6.2", to: "1.7.0", noticeVisible: true };
    const dismissReleaseNotice = vi.fn(async () => {
      useOnboardingStore.setState({ onboarding: { setupPending: false, release: { ...release, noticeVisible: false }, savedSettings: [] } });
    });
    useOnboardingStore.setState({ onboarding: { setupPending: true, release, savedSettings: [] }, finishSetup, dismissReleaseNotice });
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
    expect(screen.queryByText("Optional setup")).not.toBeInTheDocument();
    await waitFor(() => expect(finishSetup).toHaveBeenCalledTimes(1));
    const notice = screen.getByRole("region", { name: "Update installed" });
    expect(heading.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(notice.compareDocumentPosition(screen.getByRole("tablist", { name: "Group runs" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(within(notice).getByRole("button", { name: "Dismiss update notice" }));
    expect(screen.queryByRole("region", { name: "Update installed" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recent runs by project and workflow" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "By workflow" })).toHaveFocus();
  });

  it("keeps the actions and shortcut hints when the overview cannot be read", async () => {
    apiMock.runs.overview.mockRejectedValueOnce(new Error("database is locked"));
    renderPage();
    expect(await screen.findByText("database is locked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workflow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start tutorial" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open from git/ })).toBeInTheDocument();
    expect(screen.getByText("Shortcuts")).toBeInTheDocument();
  });

  it("shows filter counts and filters to failing workflows, opening shown groups", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    const filters = screen.getByRole("group", { name: "Filter workflows" });
    expect(within(filters).getByRole("button", { name: "All 2" })).toHaveAttribute("aria-pressed", "true");
    expect(within(filters).getByRole("button", { name: "Failing 1" })).toBeInTheDocument();
    expect(within(filters).getByRole("button", { name: "Slower" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Checkout/ }));
    expect(screen.getByRole("button", { name: /^Checkout/ })).toHaveAttribute("aria-expanded", "false");

    await user.click(within(filters).getByRole("button", { name: "Failing 1" }));
    expect(screen.getByRole("button", { name: /^Checkout/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Create order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Catalog/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Search catalog" })).not.toBeInTheDocument();
    expect(localStorage.getItem("apiweave:v1:runOverviewPrefs")).toContain('"filter":"failing"');
  });

  it("filters to slower workflows and keeps their project open", async () => {
    const base = overview();
    apiMock.runs.overview.mockResolvedValue({
      ...base,
      groups: base.groups.map((group) =>
        group.projectId === "p-catalog"
          ? {
              ...group,
              workflows: group.workflows.map((workflow) => ({
                ...workflow,
                pace: { ...PACE, usualMs: 1000, recentMs: 1600, slower: true, slowerSince: "2026-12-15T12:00:00.000Z" },
              })),
            }
          : group,
      ),
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    const filters = screen.getByRole("group", { name: "Filter workflows" });
    expect(within(filters).getByRole("button", { name: "Slower 1" })).toBeInTheDocument();
    await user.click(within(filters).getByRole("button", { name: "Slower 1" }));

    expect(screen.getByRole("button", { name: /^Catalog/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Search catalog" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Checkout/ })).not.toBeInTheDocument();
  });

  it("says quietly when a filter matches nothing and offers a way back to all", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    const filters = screen.getByRole("group", { name: "Filter workflows" });
    await user.click(within(filters).getByRole("button", { name: "Slower" }));

    expect(screen.getByRole("heading", { name: "No workflows are slower on staging." })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Checkout/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all workflows" }));
    expect(screen.getByRole("button", { name: /^Checkout/ })).toBeInTheDocument();
    expect(within(filters).getByRole("button", { name: "All 2" })).toHaveAttribute("aria-pressed", "true");
  });

  it("focuses the search field with /, leaves / alone while typing, and clears with Escape", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
    expect(screen.getByText("Search")).toBeInTheDocument();

    await user.keyboard("/");
    const search = screen.getByRole("textbox", { name: "Find a workflow" });
    expect(search).toHaveFocus();

    await user.type(search, "/orders");
    expect(search).toHaveValue("/orders");
    expect(search).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(search).not.toHaveFocus();
  });

  it("filters both tabs by name, keeps a query per tab, and says when a query matches nothing", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    const workflowSearch = screen.getByRole("textbox", { name: "Find a workflow" });
    await user.type(workflowSearch, "search");
    // A matching workflow keeps its project and opens it.
    expect(screen.getByRole("button", { name: /^Catalog/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Search catalog" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create order" })).not.toBeInTheDocument();

    await user.clear(workflowSearch);
    await user.type(workflowSearch, "checkout");
    expect(screen.getByRole("button", { name: "Create order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Catalog/ })).not.toBeInTheDocument();

    await user.clear(workflowSearch);
    await user.type(workflowSearch, "nothing like this");
    expect(screen.getByRole("heading", { name: "No workflows match “nothing like this” on staging." })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all workflows" }));
    expect(workflowSearch).toHaveValue("");
    expect(screen.getByRole("button", { name: "Create order" })).toBeInTheDocument();

    // The API-call tab has its own query, matching the call label and calling workflows.
    await user.type(workflowSearch, "search");
    await user.click(screen.getByRole("tab", { name: "By API call" }));
    const operationsSearch = screen.getByRole("textbox", { name: "Find an API call" });
    expect(operationsSearch).toHaveValue("");
    await user.type(operationsSearch, "post");
    expect(screen.getByText("/orders")).toBeInTheDocument();
    expect(screen.queryByText("/products/{id}")).not.toBeInTheDocument();

    await user.clear(operationsSearch);
    await user.type(operationsSearch, "beta");
    expect(screen.getByText("/products/{id}")).toBeInTheDocument();
    expect(screen.queryByText("/orders")).not.toBeInTheDocument();

    await user.clear(operationsSearch);
    await user.type(operationsSearch, "nothing like this");
    expect(screen.getByRole("heading", { name: "No API calls match “nothing like this” on staging." })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all API calls" }));
    expect(operationsSearch).toHaveValue("");

    await user.click(screen.getByRole("tab", { name: "By workflow" }));
    expect(screen.getByRole("textbox", { name: "Find a workflow" })).toHaveValue("search");
  });

  it("sorts workflows and groups by name, slowest change and failing first", async () => {
    apiMock.runs.overview.mockResolvedValue({
      ...overview(),
      groups: [
        {
          projectId: "p-checkout",
          name: "Checkout",
          lastRunAt: "2026-12-15T12:00:00.000Z",
          marks: [],
          latestProjectRun: null,
          workflows: [
            {
              workflowId: "wf-beta",
              name: "Beta",
              lastRunAt: "2026-12-15T12:00:00.000Z",
              marks: [mark("completed", "r-beta", "2026-12-15T12:00:00.000Z")],
              pace: { ...PACE, usualMs: 1000, recentMs: 1300, slower: true },
            },
            {
              workflowId: "wf-alpha",
              name: "Alpha",
              lastRunAt: "2026-12-15T10:00:00.000Z",
              marks: [mark("completed", "r-alpha", "2026-12-15T10:00:00.000Z")],
              pace: PACE,
            },
          ],
        },
        {
          projectId: "p-catalog",
          name: "Catalog",
          lastRunAt: "2026-12-15T14:00:00.000Z",
          marks: [],
          latestProjectRun: null,
          workflows: [
            {
              workflowId: "wf-aardvark",
              name: "Aardvark",
              lastRunAt: "2026-12-15T14:00:00.000Z",
              marks: [mark("failed", "r-aardvark", "2026-12-15T14:00:00.000Z")],
              pace: PACE,
            },
          ],
        },
      ],
    });
    const workflowOrder = (): string[] =>
      screen
        .getAllByRole("button")
        .map((button) => button.textContent?.trim() ?? "")
        .filter((text) => ["Aardvark", "Alpha", "Beta"].includes(text));
    const groupOrder = (): string[] =>
      screen
        .getAllByRole("button", { name: /^(Checkout|Catalog)/ })
        .map((button) => ((button.textContent ?? "").startsWith("Checkout") ? "Checkout" : "Catalog"));

    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "1 workflow is failing on staging" });

    await user.click(screen.getByRole("button", { name: "Sort: Latest run" }));
    await user.click(await screen.findByRole("option", { name: "Name" }));
    expect(groupOrder()).toEqual(["Catalog", "Checkout"]);
    expect(workflowOrder()).toEqual(["Aardvark", "Alpha", "Beta"]);

    await user.click(screen.getByRole("button", { name: "Sort: Name" }));
    await user.click(await screen.findByRole("option", { name: "Slowest change" }));
    expect(groupOrder()).toEqual(["Checkout", "Catalog"]);
    expect(workflowOrder()).toEqual(["Beta", "Alpha", "Aardvark"]);

    await user.click(screen.getByRole("button", { name: "Sort: Slowest change" }));
    await user.click(await screen.findByRole("option", { name: "Failing first" }));
    expect(groupOrder()).toEqual(["Catalog", "Checkout"]);
    expect(workflowOrder()).toEqual(["Aardvark", "Beta", "Alpha"]);
    expect(localStorage.getItem("apiweave:v1:runOverviewPrefs")).toContain('"sort":"failingFirst"');
  });

  describe("By API call", () => {
    async function openOperations() {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole("tab", { name: "By API call" }));
      return user;
    }

    it("lists each call with its trend, change in words, calls and failures, and remembers the tab", async () => {
      await openOperations();
      const table = await screen.findByRole("region", { name: "Response times by API call" });
      expect(apiMock.runs.operations).toHaveBeenCalledWith({ workspaceId: "ws-1", environmentId: "env-staging" });
      expect(within(table).getByText("/orders")).toBeInTheDocument();
      expect(within(table).getByText("/products/{id}")).toBeInTheDocument();
      expect(within(table).getByText(/^\+500ms slower since /)).toBeInTheDocument();
      expect(within(table).getByRole("img", { name: /^POST \/orders: median response time in 3 3-hour slots .*usual 400ms, \+500ms slower since / })).toBeInTheDocument();
      expect(within(table).getByText("3 of 120 calls failed")).toBeInTheDocument();
      expect(within(table).getByText("No failures")).toBeInTheDocument();
      expect(within(table).getByText("and 1 more")).toBeInTheDocument();
      expect(within(table).getByText(": Beta")).toBeInTheDocument();
      expect(screen.getByRole("tablist", { name: "Group runs" })).toBeInTheDocument();
      expect(screen.getByRole("tabpanel", { name: "By API call" })).toBeInTheDocument();
      expect(useRunOverviewPrefsStore.getState().byWorkspace["ws-1"]?.tab).toBe("operations");
    });

    it("opens a calling workflow on the canvas", async () => {
      const user = await openOperations();
      const table = await screen.findByRole("region", { name: "Response times by API call" });
      await user.click(within(table).getAllByRole("button", { name: "Open Create order on canvas" })[0]!);
      await waitFor(() => expect(screen.getByText("workflow canvas")).toBeInTheDocument());
    });

    it("filters to slower and failing calls", async () => {
      const user = await openOperations();
      await screen.findByRole("region", { name: "Response times by API call" });
      await user.click(screen.getByRole("button", { name: "Slower 1" }));
      expect(screen.queryByText("/products/{id}")).not.toBeInTheDocument();
      expect(screen.getByText("/orders")).toBeInTheDocument();
    });

    it("says when no API call has run", async () => {
      apiMock.runs.operations.mockResolvedValue({ ...operations(), operations: [] });
      await openOperations();
      expect(await screen.findByText("No API calls have run yet")).toBeInTheDocument();
    });

    it("offers a retry when the calls cannot be read", async () => {
      apiMock.runs.operations.mockRejectedValueOnce(new Error("database is locked"));
      const user = await openOperations();
      expect(await screen.findByText("database is locked")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("/orders")).toBeInTheDocument();
    });

    it("hides staging calls when loading dev fails and lets the user retry", async () => {
      const user = await openOperations();
      await screen.findByText("/orders");
      apiMock.runs.overview.mockResolvedValue(overview("env-dev"));
      apiMock.runs.operations.mockRejectedValueOnce(new Error("database is locked"));
      await user.click(screen.getByRole("button", { name: "Environment: staging" }));
      await user.click(await screen.findByRole("option", { name: "dev" }));
      await screen.findByText("database is locked");
      expect(screen.queryByText("/orders")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("tells the check dialog where the times were measured", async () => {
      const user = await openOperations();
      const table = await screen.findByRole("region", { name: "Response times by API call" });
      await user.click(
        within(table).getByRole("button", { name: /^Add a check.*response time of POST \/orders$/ }),
      );
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(
          "Usually 400ms, recently 900ms on staging. The check counts in every environment.",
        ),
      ).toBeInTheDocument();
    });

    it("across every environment, names where each call's times were measured", async () => {
      const user = await openOperations();
      const table = await screen.findByRole("region", { name: "Response times by API call" });
      expect(within(table).queryByText("on staging")).not.toBeInTheDocument();

      apiMock.runs.overview.mockResolvedValue(overview(null));
      apiMock.runs.operations.mockResolvedValue({ ...operations(), environmentId: null });
      await user.click(screen.getByRole("button", { name: "Environment: staging" }));
      await user.click(await screen.findByRole("option", { name: "All environments" }));
      await waitFor(() => expect(apiMock.runs.operations).toHaveBeenLastCalledWith({ workspaceId: "ws-1", environmentId: null }));
      const all = await screen.findByRole("region", { name: "Response times by API call" });
      expect(await within(all).findByText("on staging")).toBeInTheDocument();
      expect(within(all).getByText("on dev")).toBeInTheDocument();
      expect(within(all).getByRole("img", { name: /^GET \/products\/\{id\}: .* on dev, usual 120ms/ })).toBeInTheDocument();
    });

    it("does not ask for API calls until the tab is open", async () => {
      renderPage();
      await screen.findByRole("heading", { name: "1 workflow is failing on staging" });
      expect(apiMock.runs.operations).not.toHaveBeenCalled();
    });
  });
});
