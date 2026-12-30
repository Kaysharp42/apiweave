import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Run as SharedRun } from "@shared/types/Run";
import type {
  RunProgressEvent,
  RunTerminalStatus,
} from "@shared/types/RunProgressEvent";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { runs: { get: vi.fn() } },
  onRunProgress: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {
    constructor(_code: string, message: string) {
      super(message);
    }
  },
}));

import { apiweave, IpcError, onRunProgress } from "../utils/apiweaveClient";
import { useRunRecord } from "./useRunRecord";

function record(
  runId: string,
  status: SharedRun["status"] = "completed",
): SharedRun {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status,
    trigger: "manual",
    variables: {},
    results: [],
    nodeStatuses: {},
    rev: 1,
    createdAt: "2026-09-16T10:00:00.000Z",
    updatedAt: "2026-09-16T10:00:00.000Z",
    startedAt: "2026-09-16T10:00:00.000Z",
    duration: 100,
    resolvedSecrets: [],
  } as SharedRun;
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function nodePassed(nodeId: string, seq: number): RunProgressEvent {
  return {
    kind: "node.status",
    runId: "run-1",
    nodeId,
    status: "passed",
    seq,
    ts: "2026-09-16T10:00:01.000Z",
  };
}

function nodeFailed(nodeId: string, seq: number): RunProgressEvent {
  return {
    kind: "node.status",
    runId: "run-1",
    nodeId,
    status: "failed",
    seq,
    ts: "2026-09-16T10:00:01.000Z",
  };
}

function finished(status: RunTerminalStatus): RunProgressEvent {
  return {
    kind: "run.finished",
    runId: "run-1",
    status,
    seq: 1000,
    ts: "2026-09-16T10:00:02.000Z",
  };
}

describe("useRunRecord", () => {
  beforeEach(() => {
    vi.mocked(apiweave.runs.get).mockReset();
    vi.mocked(onRunProgress).mockReset();
    vi.mocked(onRunProgress).mockReturnValue(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads a running run again when it starts or stops waiting", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(record("run-1", "running") as never);
    renderHook(() => useRunRecord("ws-1", "run-1"));
    await waitFor(() => expect(onRunProgress).toHaveBeenCalled());

    await act(async () => {
      vi.mocked(onRunProgress).mock.calls[0]![1]({ kind: "run.waiting", runId: "run-1", waitingFor: "x", seq: 1, ts: "2026-09-16T10:00:01.000Z" });
    });

    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
  });

  it("fetches the run named by the ids", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(record("run-1") as never);

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));

    await waitFor(() => expect(result.current.run?.runId).toBe("run-1"));
    expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-1");
    expect(result.current.loading).toBe(false);
  });

  it("fetches nothing without both ids", async () => {
    const { result, rerender } = renderHook(
      ({ runId }: { runId: string | null }) => useRunRecord("ws-1", runId),
      { initialProps: { runId: null as string | null } },
    );

    expect(apiweave.runs.get).not.toHaveBeenCalled();
    expect(result.current.run).toBeNull();

    vi.mocked(apiweave.runs.get).mockResolvedValue(record("run-1") as never);
    rerender({ runId: "run-1" });
    await waitFor(() => expect(apiweave.runs.get).toHaveBeenCalled());
  });

  it("drops a late record for a run the viewer left", async () => {
    let resolveFirst: (value: never) => void = () => undefined;
    vi.mocked(apiweave.runs.get)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve as (value: never) => void;
          }),
      )
      .mockResolvedValue(record("run-2") as never);

    const { result, rerender } = renderHook(
      ({ runId }: { runId: string }) => useRunRecord("ws-1", runId),
      { initialProps: { runId: "run-1" } },
    );
    rerender({ runId: "run-2" });

    await waitFor(() => expect(result.current.run?.runId).toBe("run-2"));
    await act(async () => {
      resolveFirst(record("run-1") as never);
      await Promise.resolve();
    });
    expect(result.current.run?.runId).toBe("run-2");
  });

  it("refetches on retry", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(record("run-1") as never);

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await waitFor(() => expect(result.current.run).not.toBeNull());
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => result.current.retry());

    await waitFor(() =>
      expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-1"),
    );
  });

  it("refetches a running run as nodes finish, and stops after the run ends", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockResolvedValue(record("run-1", "failed") as never);
    let listener: ((event: RunProgressEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return unsubscribe;
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    expect(result.current.run?.status).toBe("running");
    expect(onRunProgress).toHaveBeenCalledWith("run-1", expect.any(Function));

    vi.mocked(apiweave.runs.get).mockClear();
    act(() => listener?.(nodePassed("node-1", 1)));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(0);
    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    act(() => listener?.(finished("failed")));
    await flush(0);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalled();
    expect(result.current.run?.status).toBe("failed");
  });

  it("throttles a burst of node events to one read per window", async () => {
    vi.useFakeTimers();
    let resolveRefetch: (value: never) => void = () => undefined;
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefetch = resolve as (value: never) => void;
          }),
      )
      .mockResolvedValue(record("run-1", "failed") as never);
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    expect(result.current.run?.status).toBe("running");
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => listener?.(nodePassed("node-1", 1)));
    act(() => listener?.(nodePassed("node-2", 2)));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(0);
    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    act(() => listener?.(nodePassed("node-3", 3)));
    await act(async () => {
      resolveRefetch(record("run-1", "running") as never);
      await Promise.resolve();
    });
    await flush(0);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
    expect(result.current.run?.status).toBe("failed");
  });

  it("does not show the spinner on a live refetch", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      record("run-1", "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    expect(result.current.run).not.toBeNull();
    expect(result.current.loading).toBe(false);

    act(() => listener?.(nodePassed("node-1", 1)));
    expect(result.current.loading).toBe(false);
    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
  });

  it("bounds a 20-node live burst to at most 12 reads", async () => {
    vi.useFakeTimers();
    let completed = false;
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) =>
        record(runId, completed ? "completed" : "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    expect(result.current.run?.status).toBe("running");

    for (let node = 0; node < 20; node += 1) {
      act(() => listener?.(nodePassed(`node-${node}`, node + 1)));
      await flush(80);
    }
    completed = true;
    act(() => listener?.(finished("completed")));
    await flush(0);

    expect(vi.mocked(apiweave.runs.get).mock.calls.length).toBe(8);
    expect(result.current.run?.status).toBe("completed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the first record immediately and a finish immediately", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockResolvedValue(record("run-1", "failed") as never);
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);
    await flush(0);
    expect(result.current.run?.status).toBe("running");

    vi.mocked(apiweave.runs.get).mockClear();
    act(() => listener?.(nodePassed("node-1", 1)));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(0);
    act(() => listener?.(finished("failed")));
    await flush(0);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);
    expect(result.current.run?.status).toBe("failed");
  });

  it("queues one trailing read when the run finishes during an in-flight read", async () => {
    vi.useFakeTimers();
    let resolveRefetch: (value: never) => void = () => undefined;
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefetch = resolve as (value: never) => void;
          }),
      )
      .mockResolvedValue(record("run-1", "completed") as never);
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => listener?.(nodePassed("node-1", 1)));
    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    act(() => listener?.(finished("completed")));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRefetch(record("run-1", "running") as never);
      await Promise.resolve();
    });
    await flush(0);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
    expect(result.current.run?.status).toBe("completed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads immediately when the last node fails and the run finishes", async () => {
    vi.useFakeTimers();
    let resolveFinish: (value: never) => void = () => undefined;
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFinish = resolve as (value: never) => void;
          }),
      );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => listener?.(nodeFailed("node-1", 1)));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(0);
    act(() => listener?.(finished("failed")));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await flush(250);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFinish(record("run-1", "failed") as never);
      await Promise.resolve();
    });
    await flush(0);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);
    expect(result.current.run?.status).toBe("failed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears a pending refresh timer on unmount", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      record("run-1", "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { unmount } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => listener?.(nodePassed("node-1", 1)));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await flush(1000);
    expect(apiweave.runs.get).toHaveBeenCalledTimes(0);
  });

  it("clears a pending refresh timer when the run changes", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get).mockImplementation(
      async (_workspaceId, runId) => record(runId, "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { rerender } = renderHook(
      ({ runId }: { runId: string }) => useRunRecord("ws-1", runId),
      { initialProps: { runId: "run-1" } },
    );
    await flush(0);
    act(() => listener?.(nodePassed("node-1", 1)));
    expect(vi.getTimerCount()).toBe(1);

    rerender({ runId: "run-2" });
    await flush(1000);

    expect(apiweave.runs.get).toHaveBeenCalledTimes(2);
    expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-1");
    expect(apiweave.runs.get).toHaveBeenCalledWith("ws-1", "run-2");
    expect(
      vi.mocked(apiweave.runs.get).mock.calls.filter(([, id]) => id === "run-1"),
    ).toHaveLength(1);
  });

  it("clears a pending refresh timer on retry", async () => {
    vi.useFakeTimers();
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      record("run-1", "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await flush(0);
    vi.mocked(apiweave.runs.get).mockClear();

    act(() => listener?.(nodePassed("node-1", 1)));
    expect(vi.getTimerCount()).toBe(1);
    act(() => result.current.retry());
    await flush(1000);

    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports an IpcError's message, and clears the record when closed", async () => {
    vi.mocked(apiweave.runs.get).mockRejectedValue(
      new IpcError("not_found", "Run not found"),
    );

    const { result, rerender } = renderHook(
      ({ runId }: { runId: string | null }) => useRunRecord("ws-1", runId),
      { initialProps: { runId: "run-1" as string | null } },
    );
    await waitFor(() =>
      expect(result.current.error).toBe("Run not found"),
    );

    rerender({ runId: null });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.run).toBeNull();
  });
});
