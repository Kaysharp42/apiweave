import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { RunProgressEvent } from "@shared/types/RunProgressEvent";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";

const { started, progress } = vi.hoisted(() => ({
  started: [] as ((event: RunStartedEvent) => void)[],
  progress: new Map<string, (event: RunProgressEvent) => void>(),
}));

vi.mock("../utils/apiweaveClient", () => ({
  onRunStarted: (callback: (event: RunStartedEvent) => void) => {
    started.push(callback);
    return () => started.splice(started.indexOf(callback), 1);
  },
  onRunProgress: (runId: string, callback: (event: RunProgressEvent) => void) => {
    progress.set(runId, callback);
    return () => progress.delete(runId);
  },
  onProjectRunChanged: () => () => undefined,
}));
vi.mock("./useAgentWriteRefresh", () => ({ useAgentWriteRefresh: () => undefined }));

import { useRunRefresh } from "./useRunRefresh";

const finished = (runId: string): RunProgressEvent => ({ kind: "run.finished", runId, status: "completed", seq: 2, ts: "2026-12-16T09:00:00.000Z" });
const start = (runId: string) => started.forEach((listener) => listener({ runId, workspaceId: "ws-1", workflowId: "wf", iteration: null }));

beforeEach(() => {
  vi.useFakeTimers();
  started.length = 0;
  progress.clear();
});

afterEach(() => vi.useRealTimers());

describe("useRunRefresh", () => {
  it("follows runs that were already live, and stops following ones that no longer are", () => {
    const reload = vi.fn();
    const { rerender } = renderHook(({ live }) => useRunRefresh("ws-1", reload, [], true, live), { initialProps: { live: ["a", "b"] } });
    expect([...progress.keys()].sort()).toEqual(["a", "b"]);

    rerender({ live: ["b"] });
    expect([...progress.keys()]).toEqual(["b"]);

    act(() => progress.get("b")?.(finished("b")));
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(progress.has("b")).toBe(false);
  });

  it("never starts a reload while one is running, and runs one more afterwards", async () => {
    let release!: () => void;
    const reload = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => start("r1"));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);

    // Two more bursts while the first reload is still in flight.
    act(() => start("r2"));
    await act(async () => void vi.advanceTimersByTime(500));
    act(() => start("r3"));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);

    await act(async () => release());
    expect(reload).toHaveBeenCalledTimes(2);
    await act(async () => release());
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
