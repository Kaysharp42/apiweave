import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { RunSummary } from "@shared/types/RunSummary";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    runs: {
      history: vi.fn(),
      delete: vi.fn(),
      clearHistory: vi.fn(),
      report: vi.fn(),
    },
  },
  onRunStarted: vi.fn(() => () => {}),
}));
vi.mock("../utils/downloadFile", () => ({ downloadReport: vi.fn() }));

import { apiweave, onRunStarted } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import useRunStatusStore from "../stores/RunStatusStore";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { useRunHistory } from "./useRunHistory";

function summary(runId: string): RunSummary {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status: "completed",
    trigger: "manual",
    startedBy: { kind: "user" },
    startedAt: null,
    completedAt: null,
    duration: 100,
    failedNodes: [],
    failedNodeCount: 0,
    nodeCount: 0,
    iteration: null,
    resumeFromRunId: null,
    workflowRev: null,
    createdAt: "2026-09-16T10:00:00.000Z",
    updatedAt: "2026-09-16T10:00:00.000Z",
  };
}

describe("useRunHistory", () => {
  beforeEach(() => {
    vi.mocked(apiweave.runs.history).mockReset();
    vi.mocked(apiweave.runs.delete).mockReset();
    vi.mocked(apiweave.runs.clearHistory).mockReset();
    vi.mocked(apiweave.runs.report).mockReset();
    vi.mocked(downloadReport).mockReset();
    vi.mocked(onRunStarted).mockClear();
    useRunStatusStore.setState({ byWorkflow: {} });
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [summary("run-1")],
      nextCursor: "cursor-2",
    });
  });

  it("loads page 1 on mount", async () => {
    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));

    await waitFor(() => expect(result.current.runs).toHaveLength(1));
    expect(apiweave.runs.history).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws-1", workflowId: "wf-1" }),
    );
    expect(result.current.nextCursor).toBe("cursor-2");
    expect(result.current.isLoading).toBe(false);
  });

  it("appends the next page, then refresh starts again from page 1", async () => {
    vi.mocked(apiweave.runs.history)
      .mockResolvedValueOnce({
        items: [summary("run-1")],
        nextCursor: "cursor-2",
      })
      .mockResolvedValueOnce({
        items: [summary("run-2")],
        nextCursor: null,
      })
      .mockResolvedValueOnce({
        items: [summary("run-3")],
        nextCursor: null,
      });

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual([
        "run-1",
        "run-2",
      ]),
    );
    expect(apiweave.runs.history).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "cursor-2" }),
    );

    act(() => result.current.refresh());
    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual(["run-3"]),
    );
    expect(apiweave.runs.history).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ cursor: expect.anything() }),
    );
  });

  it("starts again from page 1 when the workspace's open branch changes", async () => {
    const open = (branch: string) =>
      useWorkspaceSwitcherStore.setState({
        statuses: new Map([["ws-1", { branch } as WorkspaceGitStatus]]),
      });
    open("main");
    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [summary("run-feature")],
      nextCursor: null,
    });
    act(() => open("feature"));

    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual([
        "run-feature",
      ]),
    );
  });

  it("drops a late page from a workflow the caller has left", async () => {
    let resolveFirst: (page: {
      items: RunSummary[];
      nextCursor: string | null;
    }) => void = () => undefined;
    vi.mocked(apiweave.runs.history)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue({
        items: [summary("run-new")],
        nextCursor: null,
      });

    const { result, rerender } = renderHook(
      ({ workflowId }: { workflowId: string }) =>
        useRunHistory("ws-1", workflowId),
      { initialProps: { workflowId: "wf-1" } },
    );
    rerender({ workflowId: "wf-2" });

    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual(["run-new"]),
    );
    await act(async () => {
      resolveFirst({ items: [summary("run-old")], nextCursor: null });
      await Promise.resolve();
    });
    expect(result.current.runs.map((run) => run.runId)).toEqual(["run-new"]);
  });

  it("does not refetch the old workflow when a delete settles after a switch", async () => {
    let resolveDelete: (value: null) => void = () => undefined;
    vi.mocked(apiweave.runs.delete).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    );
    vi.mocked(apiweave.runs.history).mockImplementation(({ workflowId }) =>
      Promise.resolve({
        items: [summary(`run-${workflowId}`)],
        nextCursor: null,
      }),
    );

    const { result, rerender } = renderHook(
      ({ workflowId }: { workflowId: string }) =>
        useRunHistory("ws-1", workflowId),
      { initialProps: { workflowId: "wf-1" } },
    );
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    act(() =>
      result.current.requestDelete({ kind: "run", runId: "run-wf-1" }),
    );
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.confirmDelete();
    });
    rerender({ workflowId: "wf-2" });
    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual(["run-wf-2"]),
    );
    vi.mocked(apiweave.runs.history).mockClear();

    await act(async () => {
      resolveDelete(null);
      await pending;
    });
    expect(apiweave.runs.history).not.toHaveBeenCalled();
    expect(result.current.runs.map((run) => run.runId)).toEqual(["run-wf-2"]);
  });

  it("reports a failed load, and clears the error on a later page", async () => {
    vi.mocked(apiweave.runs.history)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        items: [summary("run-1")],
        nextCursor: null,
      });

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() =>
      expect(result.current.error).toBe("Could not load run history."),
    );
    expect(result.current.runs).toHaveLength(0);

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.runs).toHaveLength(1));
    expect(result.current.error).toBeNull();
  });

  it("confirms a delete, then refetches page 1", async () => {
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [summary("run-2")],
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.delete).mockResolvedValue(null);

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    act(() => result.current.requestDelete({ kind: "run", runId: "run-1" }));
    expect(result.current.pendingDelete).toEqual({
      kind: "run",
      runId: "run-1",
    });

    await act(() => result.current.confirmDelete());
    expect(apiweave.runs.delete).toHaveBeenCalledWith("ws-1", "run-1");
    expect(result.current.pendingDelete).toBeNull();
    await waitFor(() =>
      expect(result.current.runs.map((run) => run.runId)).toEqual(["run-2"]),
    );
  });

  it("clears history through the same confirmation", async () => {
    vi.mocked(apiweave.runs.clearHistory).mockResolvedValue({ deleted: 2 });

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    act(() => result.current.requestDelete({ kind: "clear" }));
    await act(() => result.current.confirmDelete());

    expect(apiweave.runs.clearHistory).toHaveBeenCalledWith("ws-1", "wf-1");
  });

  it("keeps the error from a failed delete and does not refetch", async () => {
    vi.mocked(apiweave.runs.delete).mockRejectedValue(new Error("nope"));

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));
    vi.mocked(apiweave.runs.history).mockClear();

    act(() => result.current.requestDelete({ kind: "run", runId: "run-1" }));
    await act(() => result.current.confirmDelete());

    expect(result.current.error).toBe("Could not delete run history.");
    expect(apiweave.runs.history).not.toHaveBeenCalled();
  });

  it("downloads a report for the current workspace", async () => {
    vi.mocked(apiweave.runs.report).mockResolvedValue("<junit />");

    const { result } = renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    await act(() => result.current.exportReport("run-1", "junit"));

    expect(apiweave.runs.report).toHaveBeenCalledWith("ws-1", "run-1", "junit");
    expect(downloadReport).toHaveBeenCalledWith(
      "apiweave-run-run-1",
      "junit",
      "<junit />",
    );
  });

  it("refetches page 1 for this workflow's run, and ignores another workflow's", async () => {
    renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(1));
    await act(async () => {});
    // One page-1 fetch on mount, not two.
    expect(apiweave.runs.history).toHaveBeenCalledTimes(1);

    const listener = vi.mocked(onRunStarted).mock.calls[0]?.[0];
    expect(listener).toBeDefined();

    act(() =>
      listener?.({
        runId: "run-other",
        workspaceId: "ws-1",
        workflowId: "wf-2",
        iteration: null,
        startedBy: null,
      }),
    );
    expect(apiweave.runs.history).toHaveBeenCalledTimes(1);

    act(() =>
      listener?.({
        runId: "run-live",
        workspaceId: "ws-1",
        workflowId: "wf-1",
        iteration: null,
        startedBy: null,
      }),
    );
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(2));
  });

  it("refetches when the canvas's run changes phase", async () => {
    renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(1));

    act(() => useRunStatusStore.getState().begin("wf-1", "run-live"));
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(2));

    act(() =>
      useRunStatusStore.getState().finish("wf-1", "run-live", "failed"),
    );
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(3));
  });

  it("fetches once when a run starts through both the event and the phase", async () => {
    renderHook(() => useRunHistory("ws-1", "wf-1"));
    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(1));
    const listener = vi.mocked(onRunStarted).mock.calls[0]?.[0];

    act(() => {
      useRunStatusStore.getState().begin("wf-1", "run-live");
      listener?.({
        runId: "run-live",
        workspaceId: "ws-1",
        workflowId: "wf-1",
        iteration: null,
        startedBy: null,
      });
    });

    await waitFor(() => expect(apiweave.runs.history).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(apiweave.runs.history).toHaveBeenCalledTimes(2);
  });
});
