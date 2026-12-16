import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunWorkflowDetail } from "@shared/types/RunWorkflowDetail";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { runs: { workflowDetail: vi.fn() } },
}));

import { apiweave } from "../utils/apiweaveClient";
import { useRunWorkflowDetail } from "./useRunWorkflowDetail";

function mark(overrides: Partial<RunOverviewMark> = {}): RunOverviewMark {
  return {
    runId: "run-1",
    projectRunId: null,
    status: "running",
    at: "2026-12-15T10:00:00.000Z",
    durationMs: null,
    environmentId: "env-1",
    startedBy: { kind: "user" },
    failureMessage: null,
    workflowRev: 1,
    iterationCount: 1,
    ...overrides,
  };
}

function detail(overrides: Partial<RunWorkflowDetail> = {}): RunWorkflowDetail {
  return {
    workspaceId: "ws-1",
    workflowId: "wf-1",
    name: "Create order",
    environmentId: "env-1",
    defaultEnvironmentId: "env-1",
    runsPerWorkflow: 30,
    marks: [],
    runs: [],
    editMarkers: [],
    nodeLabels: {},
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useRunWorkflowDetail", () => {
  beforeEach(() => {
    vi.mocked(apiweave.runs.workflowDetail).mockReset();
  });

  it("loads the workflow detail for the scope and waits on its first answer", async () => {
    const pending = deferred<RunWorkflowDetail>();
    vi.mocked(apiweave.runs.workflowDetail).mockReturnValue(pending.promise);

    const { result } = renderHook(() =>
      useRunWorkflowDetail("ws-1", "wf-1", "env-1", []),
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.detail).toBeNull();
    expect(result.current.error).toBeNull();
    expect(apiweave.runs.workflowDetail).toHaveBeenCalledOnce();
    expect(apiweave.runs.workflowDetail).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      workflowId: "wf-1",
      environmentId: "env-1",
    });

    const answer = detail();
    await act(async () => {
      pending.resolve(answer);
      await pending.promise;
    });
    await waitFor(() => expect(result.current.detail).toEqual(answer));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("refetches in place when a mark changes, including completion", async () => {
    const running = [mark()];
    const completed = [mark({ status: "completed", durationMs: 1200 })];
    const first = detail({ marks: running });
    const second = detail({ marks: completed });
    const pending = deferred<RunWorkflowDetail>();
    vi.mocked(apiweave.runs.workflowDetail)
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(pending.promise);

    const { result, rerender } = renderHook(
      ({ marks }: { marks: readonly RunOverviewMark[] }) =>
        useRunWorkflowDetail("ws-1", "wf-1", "env-1", marks),
      { initialProps: { marks: running } },
    );
    await waitFor(() => expect(result.current.detail).toEqual(first));

    rerender({ marks: completed });

    expect(apiweave.runs.workflowDetail).toHaveBeenCalledTimes(2);
    expect(result.current.detail).toEqual(first);
    expect(result.current.isLoading).toBe(false);
    await act(async () => {
      pending.resolve(second);
      await pending.promise;
    });
    await waitFor(() => expect(result.current.detail).toEqual(second));
    expect(result.current.isLoading).toBe(false);
  });

  it("does not refetch for an equivalent marks array with a new identity", async () => {
    const marks = [
      mark({ status: "completed", durationMs: 1200 }),
      mark({ runId: "run-2", at: "2026-12-15T10:01:00.000Z" }),
    ];
    vi.mocked(apiweave.runs.workflowDetail).mockResolvedValue(detail({ marks }));

    const { result, rerender } = renderHook(
      ({ stamps }: { stamps: readonly RunOverviewMark[] }) =>
        useRunWorkflowDetail("ws-1", "wf-1", "env-1", stamps),
      { initialProps: { stamps: marks } },
    );
    await waitFor(() => expect(result.current.detail).not.toBeNull());

    rerender({ stamps: marks.map((entry) => ({ ...entry })) });
    rerender({ stamps: marks.slice() });

    expect(apiweave.runs.workflowDetail).toHaveBeenCalledTimes(1);
  });

  it("clears the old detail on a scope change and drops a late answer", async () => {
    const initial = detail();
    const stale = deferred<RunWorkflowDetail>();
    const next = detail({ workflowId: "wf-2", environmentId: null });
    vi.mocked(apiweave.runs.workflowDetail)
      .mockResolvedValueOnce(initial)
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(next);

    const { result, rerender } = renderHook(
      ({
        workflowId,
        environmentId,
      }: {
        workflowId: string;
        environmentId: string | null;
      }) => useRunWorkflowDetail("ws-1", workflowId, environmentId, []),
      {
        initialProps: {
          workflowId: "wf-1",
          environmentId: "env-1" as string | null,
        },
      },
    );
    await waitFor(() => expect(result.current.detail).toEqual(initial));

    act(() => result.current.reload());
    expect(apiweave.runs.workflowDetail).toHaveBeenCalledTimes(2);

    rerender({ workflowId: "wf-2", environmentId: null });

    expect(apiweave.runs.workflowDetail).toHaveBeenLastCalledWith({
      workspaceId: "ws-1",
      workflowId: "wf-2",
      environmentId: null,
    });
    expect(result.current.detail).toBeNull();
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.detail).toEqual(next));
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      stale.resolve(detail());
      await stale.promise;
    });
    expect(result.current.detail).toEqual(next);
  });

  it("ignores a late failure from a scope already left", async () => {
    const old = deferred<RunWorkflowDetail>();
    const next = detail({ workflowId: "wf-2" });
    vi.mocked(apiweave.runs.workflowDetail)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(next);

    const { result, rerender } = renderHook(
      ({ workflowId }: { workflowId: string }) =>
        useRunWorkflowDetail("ws-1", workflowId, "env-1", []),
      { initialProps: { workflowId: "wf-1" } },
    );
    rerender({ workflowId: "wf-2" });
    await waitFor(() => expect(result.current.detail).toEqual(next));

    await act(async () => {
      old.reject(new Error("gone"));
      await old.promise.catch(() => undefined);
    });
    expect(result.current.detail).toEqual(next);
    expect(result.current.error).toBeNull();
  });

  it("drops an older marks refresh when a newer one has started", async () => {
    const initial = detail();
    const stale = deferred<RunWorkflowDetail>();
    const newest = detail({ marks: [mark({ status: "completed", durationMs: 1500 })] });
    vi.mocked(apiweave.runs.workflowDetail)
      .mockResolvedValueOnce(initial)
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(newest);

    const { result, rerender } = renderHook(
      ({ marks }: { marks: readonly RunOverviewMark[] }) =>
        useRunWorkflowDetail("ws-1", "wf-1", "env-1", marks),
      { initialProps: { marks: [mark()] } },
    );
    await waitFor(() => expect(result.current.detail).toEqual(initial));

    rerender({
      marks: [mark({ status: "completed", durationMs: 1200 })],
    });
    expect(apiweave.runs.workflowDetail).toHaveBeenCalledTimes(2);
    rerender({
      marks: [mark({ status: "completed", durationMs: 1500 })],
    });
    await waitFor(() => expect(result.current.detail).toEqual(newest));

    await act(async () => {
      stale.resolve(detail({ marks: [mark({ status: "completed", durationMs: 1200 })] }));
      await stale.promise;
    });
    expect(result.current.detail).toEqual(newest);
  });

  it("reports a refresh failure without discarding the detail, then clears it on success", async () => {
    const initial = detail();
    const updated = detail({ name: "Create order (updated)" });
    vi.mocked(apiweave.runs.workflowDetail)
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new Error("Could not read timings"))
      .mockResolvedValueOnce(updated);

    const { result } = renderHook(() =>
      useRunWorkflowDetail("ws-1", "wf-1", "env-1", []),
    );
    await waitFor(() => expect(result.current.detail).toEqual(initial));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBe("Could not read timings"));
    expect(result.current.detail).toEqual(initial);
    expect(result.current.isLoading).toBe(false);

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.detail).toEqual(updated));
    expect(result.current.error).toBeNull();
  });

  it("falls back to a readable message for an unknown failure", async () => {
    vi.mocked(apiweave.runs.workflowDetail).mockRejectedValueOnce("nope");

    const { result } = renderHook(() =>
      useRunWorkflowDetail("ws-1", "wf-1", "env-1", []),
    );

    await waitFor(() =>
      expect(result.current.error).toBe("Failed to load workflow details."),
    );
    expect(result.current.detail).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });
});
