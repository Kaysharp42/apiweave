import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Run as SharedRun } from "@shared/types/Run";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { runs: { get: vi.fn() } },
  IpcError: class IpcError extends Error {
    constructor(_code: string, message: string) {
      super(message);
    }
  },
}));

import { apiweave, IpcError } from "../utils/apiweaveClient";
import { useRunRecord } from "./useRunRecord";

function record(runId: string): SharedRun {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status: "completed",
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
