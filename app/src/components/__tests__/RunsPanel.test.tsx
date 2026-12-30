import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run as SharedRun } from "@shared/types/Run";
import type { RunSummary } from "@shared/types/RunSummary";

vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: {
    runs: {
      history: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(),
      clearHistory: vi.fn(),
      report: vi.fn(),
    },
  },
  onRunStarted: vi.fn(() => () => {}),
  onRunProgress: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {
    constructor(_code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../utils/downloadFile", () => ({ downloadReport: vi.fn() }));
vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-1",
    workspaceSlug: "ws",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));
vi.mock("../../contexts/WorkflowContext", () => ({
  useWorkflow: () => ({ workflowId: "wf-1" }),
}));

import RunsPanel from "../RunsPanel";
import { apiweave, onRunProgress } from "../../utils/apiweaveClient";
import useCanvasStore from "../../stores/CanvasStore";
import useRunStatusStore from "../../stores/RunStatusStore";
import useTabStore from "../../stores/TabStore";

function summary(
  runId: string,
  status: RunSummary["status"] = "completed",
  createdAt = "2026-09-16T10:00:00.000Z",
): RunSummary {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status,
    trigger: "manual",
    startedBy: { kind: "user" },
    startedAt: null,
    completedAt: null,
    duration: 300,
    failedNodes: [],
    failedNodeCount: 0,
    nodeCount: 2,
    iteration: null,
    resumeFromRunId: null,
    workflowRev: null,
    createdAt,
    updatedAt: createdAt,
  };
}

function record(
  runId: string,
  status: SharedRun["status"] = "completed",
  nodes = 2,
): SharedRun {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status,
    trigger: "manual",
    variables: {},
    results: [
      {
        nodeId: "node-1",
        status: "passed",
        duration: 100,
        startedAt: "2026-09-16T10:00:00.000Z",
        completedAt: "2026-09-16T10:00:00.100Z",
      },
      {
        nodeId: "node-2",
        status: "failed",
        duration: 200,
        startedAt: "2026-09-16T10:00:00.100Z",
        completedAt: "2026-09-16T10:00:00.300Z",
      },
      {
        nodeId: "node-3",
        status: "passed",
        duration: 50,
        startedAt: "2026-09-16T10:00:00.300Z",
        completedAt: "2026-09-16T10:00:00.350Z",
      },
    ].slice(0, nodes),
    nodeStatuses: {},
    rev: 1,
    createdAt: "2026-09-16T10:00:00.000Z",
    updatedAt: "2026-09-16T10:00:00.000Z",
    startedAt: "2026-09-16T10:00:00.000Z",
    duration: 300,
    resolvedSecrets: [],
    failedNodes: status === "failed" ? ["node-2"] : [],
  } as SharedRun;
}

function rowButtons(): HTMLElement[] {
  const list = screen.getByRole("list", { name: "Run history" });
  return within(list)
    .getAllByRole("listitem")
    .map((item) => within(item).getAllByRole("button")[0]!);
}

describe("RunsPanel", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(apiweave.runs.history).mockReset();
    vi.mocked(apiweave.runs.get).mockReset();
    vi.mocked(apiweave.runs.delete).mockReset();
    vi.mocked(apiweave.runs.clearHistory).mockReset();
    vi.mocked(apiweave.runs.report).mockReset();
    vi.mocked(onRunProgress).mockClear();
    vi.mocked(onRunProgress).mockImplementation(() => () => {});
    useCanvasStore.setState({
      pendingRun: null,
      pendingRerunFailed: null,
      shownRuns: {},
      pendingRunsFocus: false,
      pendingFocus: null,
    });
    useRunStatusStore.setState({ byWorkflow: {} });
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        summary("run-1"),
        {
          ...summary("run-2", "failed"),
          failedNodes: ["node-2"],
          failedNodeCount: 1,
        },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) => record(runId) as never,
    );
  });

  it("is a section named Runs with the list named Run history", async () => {
    render(<RunsPanel />);

    expect(screen.getByRole("region", { name: "Runs" })).toBeInTheDocument();
    expect(
      await screen.findByRole("list", { name: "Run history" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear history" })).toBeVisible();
    expect(rowButtons()).toHaveLength(2);
  });

  it("marks the run on the canvas and scrolls to it", async () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-2");
    render(<RunsPanel />);

    expect(await screen.findByText("On canvas")).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    const selected = document.querySelectorAll('[aria-current="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0]?.textContent).toContain("On canvas");
  });

  it("selects a run, asks the canvas to load it and shows its timeline", async () => {
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) => ({ ...record(runId), waitingFor: "Answer in the terminal." }) as never,
    );
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(rowButtons()[0]!);

    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });
    expect(await screen.findByText("Waterfall")).toBeInTheDocument();
    expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-1");
    // FigureStrip: duration, nodes and failed.
    expect(screen.getByText("Nodes")).toBeInTheDocument();
    expect(screen.getByText("Secrets")).toBeInTheDocument();
    expect(screen.getByText("Waiting: Answer in the terminal.")).toBeInTheDocument();
  });

  it("returns to the list with focus on the row it came from", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);

    await userEvent.click(await screen.findByRole("button", { name: "All runs" }));

    await waitFor(() => expect(rowButtons()[0]).toHaveFocus());
  });

  it("frames a node when its waterfall row becomes selected, once", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);

    const nodeRow = await screen.findByRole("button", { name: /node-1/ });
    await userEvent.click(nodeRow);
    expect(useCanvasStore.getState().pendingFocus).toEqual({
      workflowId: "wf-1",
      nodeId: "node-1",
    });

    useCanvasStore.setState({ pendingFocus: null });
    await userEvent.click(nodeRow);
    expect(useCanvasStore.getState().pendingFocus).toBeNull();
  });

  it("does not switch views when the canvas's run changes in the list", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    expect(screen.queryByRole("button", { name: "All runs" })).toBeNull();

    act(() => useCanvasStore.getState().setShownRun("wf-1", "run-2"));
    expect(screen.queryByRole("button", { name: "All runs" })).toBeNull();
    act(() => useCanvasStore.getState().setShownRun("wf-1", "run-1"));
    expect(screen.queryByRole("button", { name: "All runs" })).toBeNull();
  });

  it("keeps a past run in the view when a live run starts", async () => {
    // The past run is the canvas's run before the live one begins: the view
    // being in sync is not enough, it was not the live run.
    useCanvasStore.getState().setShownRun("wf-1", "run-1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-live");
      useCanvasStore.getState().setShownRun("wf-1", "run-live");
    });

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-live");
    expect(
      screen.getByRole("button", { name: "More actions for run run-1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps following the live run it was already showing when the next one starts", async () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-2");
    useRunStatusStore.getState().begin("wf-1", "run-2");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    // Open the live run's view: this is the one case that follows.
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-live");
      useCanvasStore.getState().setShownRun("wf-1", "run-live");
    });
    await waitFor(() =>
      expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-live"),
    );
    expect(
      screen.getByRole("button", { name: "More actions for run run-live" }),
    ).toBeInTheDocument();
  });

  it("follows a data-driven run to its next iteration after the previous one settled", async () => {
    const iteration = (index: number) => ({ groupId: "g-1", index, count: 3 });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        { ...summary("run-it1", "running"), iteration: iteration(1) },
        { ...summary("run-it2", "running"), iteration: iteration(2) },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({
          ...record(runId, "running"),
          iteration: iteration(runId === "run-it1" ? 1 : 2),
        }) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-it1");
    useRunStatusStore.getState().begin("wf-1", "run-it1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    // The main process starts iteration 2 only after iteration 1 finished, so
    // a playback that had caught up reports the terminal phase first.
    act(() =>
      useRunStatusStore.getState().finish("wf-1", "run-it1", "completed"),
    );
    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-it2");
      useCanvasStore.getState().setShownRun("wf-1", "run-it2");
    });

    await waitFor(() =>
      expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-it2"),
    );
    expect(
      screen.queryByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeNull();
  });

  it("labels a load run in the list and its view header as Load run", async () => {
    const loadIteration = {
      groupId: "g-2",
      index: 7,
      count: 2000,
      load: true as const,
    };
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        {
          ...summary("run-data"),
          iteration: { groupId: "g-1", index: 1, count: 3 },
        },
        { ...summary("run-load"), iteration: loadIteration },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({ ...record(runId), iteration: loadIteration }) as never,
    );
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    expect(screen.getAllByText("Load run")).toHaveLength(1);
    expect(screen.getByText("Iteration 1/3")).toBeInTheDocument();
    expect(screen.queryByText("Iteration 7/2000")).toBeNull();

    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });
    expect(screen.getByText("Load run")).toBeInTheDocument();
    expect(screen.queryByText(/Iteration/)).toBeNull();
  });

  it("does not follow a parallel load group to another iteration", async () => {
    const iteration = (index: number) => ({
      groupId: "g-1",
      index,
      count: 3,
      load: true as const,
    });
    vi.mocked(apiweave.runs.history)
      .mockResolvedValueOnce({
        items: [
          { ...summary("run-l1", "running"), iteration: iteration(1) },
          { ...summary("run-l2", "running"), iteration: iteration(2) },
        ],
        nextCursor: null,
      })
      .mockResolvedValue({
        items: [
          { ...summary("run-l1", "completed"), iteration: iteration(1) },
          { ...summary("run-l2", "running"), iteration: iteration(2) },
        ],
        nextCursor: null,
      });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({
          ...record(runId, "running"),
          iteration: iteration(runId === "run-l1" ? 1 : 2),
        }) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-l1");
    useRunStatusStore.getState().begin("wf-1", "run-l1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() =>
      useRunStatusStore.getState().finish("wf-1", "run-l1", "completed"),
    );
    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-l2");
      useCanvasStore.getState().setShownRun("wf-1", "run-l2");
    });
    await act(async () => {});

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-l2");
    expect(
      screen.getByRole("button", { name: "More actions for run run-l1" }),
    ).toBeInTheDocument();
  });

  it("does not follow a load group even while the previous iteration still reports running", async () => {
    const iteration = (index: number) => ({
      groupId: "g-1",
      index,
      count: 3,
      load: true as const,
    });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        { ...summary("run-l1", "running"), iteration: iteration(1) },
        { ...summary("run-l2", "running"), iteration: iteration(2) },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({
          ...record(runId, "running"),
          iteration: iteration(runId === "run-l1" ? 1 : 2),
        }) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-l1");
    useRunStatusStore.getState().begin("wf-1", "run-l1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-l2");
      useCanvasStore.getState().setShownRun("wf-1", "run-l2");
    });
    await act(async () => {});

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-l2");
    expect(
      screen.getByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeInTheDocument();
  });

  it("stops following a run that resolves as a load iteration", async () => {
    const iteration = {
      groupId: "g-1",
      index: 1,
      count: 3,
      load: true as const,
    };
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [summary("run-0", "running")],
      nextCursor: null,
    });
    let resolveRunL1: (run: SharedRun) => void = () => {};
    const runL1 = new Promise<SharedRun>((resolve) => {
      resolveRunL1 = resolve;
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        (runId === "run-l1"
          ? runL1
          : Promise.resolve(record(runId, "running"))) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-0");
    useRunStatusStore.getState().begin("wf-1", "run-0");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    // The canvas moves on without the previous run finishing: the view
    // follows while run-l1's record is still missing, so iteration is null.
    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-l1");
      useCanvasStore.getState().setShownRun("wf-1", "run-l1");
    });
    await waitFor(() =>
      expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-l1"),
    );

    await act(async () => {
      resolveRunL1({
        ...record("run-l1", "running"),
        iteration,
      });
    });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-l2");
      useCanvasStore.getState().setShownRun("wf-1", "run-l2");
    });
    await act(async () => {});

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-l2");
  });

  it("stays on a finished last-index load iteration while the group still runs", async () => {
    const iteration = (index: number) => ({
      groupId: "g-1",
      index,
      count: 3,
      load: true as const,
    });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        { ...summary("run-l1", "running"), iteration: iteration(1) },
        { ...summary("run-l3", "completed"), iteration: iteration(3) },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({
          ...record(runId, runId === "run-l3" ? "completed" : "running"),
          iteration: iteration(runId === "run-l3" ? 3 : 1),
        }) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-l1");
    useRunStatusStore.getState().begin("wf-1", "run-l1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-l2");
      useCanvasStore.getState().setShownRun("wf-1", "run-l2");
    });
    await act(async () => {});

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-l2");
    expect(
      screen.getByRole("button", { name: "More actions for run run-l3" }),
    ).toBeInTheDocument();
  });

  it("keeps an opened load iteration after the group finishes and a plain run starts", async () => {
    const iteration = (index: number) => ({
      groupId: "g-1",
      index,
      count: 3,
      load: true as const,
    });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        { ...summary("run-l1", "completed"), iteration: iteration(1) },
        { ...summary("run-l2", "completed"), iteration: iteration(2) },
      ],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        ({
          ...record(runId, "completed"),
          iteration: iteration(runId === "run-l2" ? 2 : 1),
        }) as never,
    );
    useCanvasStore.getState().setShownRun("wf-1", "run-l1");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await screen.findByRole("button", { name: "All runs" });

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-plain");
      useCanvasStore.getState().setShownRun("wf-1", "run-plain");
    });
    await act(async () => {});

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-plain");
    expect(
      screen.getByRole("button", { name: "More actions for run run-l1" }),
    ).toBeInTheDocument();
  });

  it("stays on the finished run when a later run starts after the live one ended", async () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-2");
    useRunStatusStore.getState().begin("wf-1", "run-2");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    // The live run the view followed ends, then a new one starts.
    act(() =>
      useRunStatusStore.getState().finish("wf-1", "run-2", "failed"),
    );
    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-live");
      useCanvasStore.getState().setShownRun("wf-1", "run-live");
    });

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-live");
    expect(
      screen.getByRole("button", { name: "More actions for run run-2" }),
    ).toBeInTheDocument();
  });

  it("shows an info notice when a past run is read during a live run", async () => {
    useRunStatusStore.getState().begin("wf-1", "run-live");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(rowButtons()[0]!);

    expect(
      await screen.findByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeInTheDocument();
  });

  it("releases a jump request while a live run keeps the canvas", async () => {
    useRunStatusStore.getState().begin("wf-1", "run-live");
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });
    render(<RunsPanel />);

    expect(await screen.findByRole("button", { name: "All runs" })).toBeVisible();
    expect(
      screen.getByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeInTheDocument();
    // The requested run is the one the view shows; the live run stays on the
    // canvas and the request is released rather than loaded.
    expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-1");
    expect(useCanvasStore.getState().pendingRun).toBeNull();
  });

  it("offers to load the run again after a live run ends", async () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-live");
    useRunStatusStore.getState().begin("wf-1", "run-live");
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(rowButtons()[0]!);
    expect(
      await screen.findByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeInTheDocument();

    act(() => useRunStatusStore.getState().finish("wf-1", "run-live", "failed"));

    expect(
      await screen.findByText(
        "The canvas shows the latest run. Select this run again to load it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeNull();
  });

  it("shows a list error as a notice, never as an empty history", async () => {
    vi.mocked(apiweave.runs.history).mockRejectedValueOnce(new Error("boom"));
    render(<RunsPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load run history.",
    );
    expect(screen.queryByText("No runs yet")).toBeNull();
  });

  it("offers Retry when the run's record fails to load", async () => {
    vi.mocked(apiweave.runs.get)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(record("run-1") as never);
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(rowButtons()[0]!);
    expect(
      await screen.findByText("Could not load this run."),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Waterfall")).toBeInTheDocument();
  });

  it("shows the empty state when the workflow has no runs", async () => {
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    render(<RunsPanel />);

    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear history" }),
    ).toBeNull();
  });

  it("returns to the list after deleting the run it was showing", async () => {
    vi.mocked(apiweave.runs.history)
      .mockResolvedValueOnce({
        items: [summary("run-1"), summary("run-2")],
        nextCursor: null,
      })
      .mockResolvedValue({
        items: [summary("run-2")],
        nextCursor: null,
      });
    vi.mocked(apiweave.runs.delete).mockResolvedValue(null);
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(rowButtons()[0]!);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "More actions for run run-1",
      }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete run…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "All runs" })).toBeNull(),
    );
    expect(apiweave.runs.delete).toHaveBeenCalledWith("ws-1", "run-1");
  });

  it("keeps the run view when a live refresh drops its run from page 1", async () => {
    vi.mocked(apiweave.runs.history)
      .mockResolvedValueOnce({
        items: [summary("run-1"), summary("run-2")],
        nextCursor: null,
      })
      .mockResolvedValue({
        items: [summary("run-new", "running"), summary("run-1")],
        nextCursor: "c2",
      });
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    // Another source started a run: page 1 comes back without run-2.
    act(() => useRunStatusStore.getState().begin("wf-1", "run-new"));
    await waitFor(() =>
      expect(apiweave.runs.history).toHaveBeenCalledTimes(2),
    );
    await act(async () => {});
    expect(screen.getByRole("button", { name: "All runs" })).toBeInTheDocument();
  });

  it("shows a failed export in the run view", async () => {
    vi.mocked(apiweave.runs.report).mockRejectedValue(new Error("boom"));
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[0]!);
    await userEvent.click(
      await screen.findByRole("button", { name: "More actions for run run-1" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Export JUnit XML" }),
    );

    expect(
      await screen.findByText("Could not export the run report."),
    ).toBeInTheDocument();
  });

  it("asks for a failed run's branches to be rerun through the canvas", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });

    await userEvent.click(
      screen.getByRole("button", {
        name: "Rerun the failed branches of run run-2",
      }),
    );

    // A list row's rerun does not ask for the new run to be opened.
    expect(useCanvasStore.getState().pendingRerunFailed).toEqual({
      workflowId: "wf-1",
      runId: "run-2",
      openRerun: false,
    });
  });

  it("asks the canvas to open the rerun the run view's own button starts", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    await userEvent.click(
      screen.getByRole("button", {
        name: "Rerun the failed branches of run run-2",
      }),
    );

    expect(useCanvasStore.getState().pendingRerunFailed).toEqual({
      workflowId: "wf-1",
      runId: "run-2",
      openRerun: true,
    });
  });

  it("switches to the rerun the canvas opens and follows it to its finish", async () => {
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        record(runId, runId === "rerun-1" ? "running" : "failed") as never,
    );
    let progress: ((event: { kind: string }) => void) | null = null;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      progress = callback as unknown as typeof progress;
      return () => {};
    });

    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });

    // What the canvas does once the rerun starts: it attaches to the run, then
    // hands its id back. `shownRuns` catches up a render later.
    act(() => {
      useCanvasStore.getState().clearPendingRerunFailed();
      useRunStatusStore.getState().begin("wf-1", "rerun-1");
      useCanvasStore.getState().openWorkflowRun("wf-1", "rerun-1");
    });
    act(() => useCanvasStore.getState().setShownRun("wf-1", "rerun-1"));

    await waitFor(() =>
      expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "rerun-1"),
    );
    expect(useCanvasStore.getState().pendingRun).toBeNull();
    expect(
      screen.queryByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeNull();

    // The rerun ends; the view settles on it, as a followed live run does.
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) => record(runId, "failed") as never,
    );
    act(() => {
      useRunStatusStore.getState().finish("wf-1", "rerun-1", "failed");
      progress?.({ kind: "run.finished" });
    });

    expect(
      await screen.findByRole("button", {
        name: "Rerun the failed branches of run rerun-1",
      }),
    ).toBeInTheDocument();
  });

  it("stays on the failed run when the rerun is refused and another run starts", async () => {
    render(<RunsPanel />);
    await screen.findByRole("list", { name: "Run history" });
    await userEvent.click(rowButtons()[1]!);
    await screen.findByRole("button", { name: "All runs" });
    await userEvent.click(
      screen.getByRole("button", {
        name: "Rerun the failed branches of run run-2",
      }),
    );

    // The canvas refuses the rerun: it consumes the request and opens nothing.
    // A run started elsewhere afterwards must not take the view.
    act(() => {
      useCanvasStore.getState().clearPendingRerunFailed();
      useRunStatusStore.getState().begin("wf-1", "run-other");
      useCanvasStore.getState().setShownRun("wf-1", "run-other");
    });

    expect(apiweave.runs.get).not.toHaveBeenCalledWith("ws-1", "run-other");
    expect(
      screen.getByRole("button", { name: "More actions for run run-2" }),
    ).toBeInTheDocument();
  });
});
