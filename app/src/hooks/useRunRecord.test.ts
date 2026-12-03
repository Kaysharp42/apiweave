import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Run as SharedRun } from "@shared/types/Run";
import type { RunProgressEvent } from "@shared/types/RunProgressEvent";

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

describe("useRunRecord", () => {
  beforeEach(() => {
    vi.mocked(apiweave.runs.get).mockReset();
    vi.mocked(onRunProgress).mockClear();
    vi.mocked(onRunProgress).mockReturnValue(() => {});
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
    vi.mocked(apiweave.runs.get)
      .mockResolvedValueOnce(record("run-1", "running") as never)
      .mockResolvedValue(record("run-1", "failed") as never);
    let listener: ((event: RunProgressEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return unsubscribe;
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await waitFor(() => expect(result.current.run?.status).toBe("running"));
    expect(onRunProgress).toHaveBeenCalledWith("run-1", expect.any(Function));

    vi.mocked(apiweave.runs.get).mockClear();
    act(() =>
      listener?.({
        kind: "node.status",
        runId: "run-1",
        nodeId: "node-1",
        status: "passed",
        variables: {},
        seq: 1,
        ts: "2026-09-16T10:00:01.000Z",
      }),
    );
    await waitFor(() => expect(apiweave.runs.get).toHaveBeenCalledTimes(1));

    act(() =>
      listener?.({
        kind: "run.finished",
        runId: "run-1",
        status: "failed",
        seq: 2,
        ts: "2026-09-16T10:00:02.000Z",
      }),
    );
    await waitFor(() => expect(apiweave.runs.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(unsubscribe).toHaveBeenCalled());
    expect(result.current.run?.status).toBe("failed");
  });

  it("coalesces a burst of node events into one trailing request", async () => {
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
    await waitFor(() => expect(result.current.run?.status).toBe("running"));
    vi.mocked(apiweave.runs.get).mockClear();

    const pass = {
      kind: "node.status" as const,
      runId: "run-1",
      nodeId: "node-1",
      status: "passed" as const,
      variables: {},
      seq: 1,
      ts: "2026-09-16T10:00:01.000Z",
    };
    act(() => listener?.(pass));
    act(() => listener?.({ ...pass, nodeId: "node-2", seq: 2 }));
    expect(apiweave.runs.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRefetch(record("run-1", "failed") as never);
      await Promise.resolve();
    });
    await waitFor(() => expect(apiweave.runs.get).toHaveBeenCalledTimes(2));
  });

  it("does not show the spinner on a live refetch", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      record("run-1", "running") as never,
    );
    let listener: ((event: RunProgressEvent) => void) | undefined;
    vi.mocked(onRunProgress).mockImplementation((_runId, callback) => {
      listener = callback;
      return () => {};
    });

    const { result } = renderHook(() => useRunRecord("ws-1", "run-1"));
    await waitFor(() => expect(result.current.run).not.toBeNull());
    expect(result.current.loading).toBe(false);

    act(() =>
      listener?.({
        kind: "node.status",
        runId: "run-1",
        nodeId: "node-1",
        status: "passed",
        variables: {},
        seq: 1,
        ts: "2026-09-16T10:00:01.000Z",
      }),
    );
    expect(result.current.loading).toBe(false);
    await waitFor(() => expect(apiweave.runs.get).toHaveBeenCalledTimes(2));
    expect(result.current.loading).toBe(false);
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
