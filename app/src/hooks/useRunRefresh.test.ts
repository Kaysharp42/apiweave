import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";

const { started, finished, projectRuns } = vi.hoisted(() => ({
  started: [] as ((event: RunStartedEvent) => void)[],
  finished: [] as ((event: RunFinishedEvent) => void)[],
  projectRuns: [] as ((run: ProjectRun) => void)[],
}));

function subscribeTo<T>(listeners: ((event: T) => void)[], callback: (event: T) => void): () => void {
  listeners.push(callback);
  return () => void listeners.splice(listeners.indexOf(callback), 1);
}

vi.mock("../utils/apiweaveClient", () => ({
  onRunStarted: (callback: (event: RunStartedEvent) => void) => subscribeTo(started, callback),
  onRunFinished: (callback: (event: RunFinishedEvent) => void) => subscribeTo(finished, callback),
  onProjectRunChanged: (callback: (run: ProjectRun) => void) => subscribeTo(projectRuns, callback),
}));
vi.mock("./useAgentWriteRefresh", () => ({ useAgentWriteRefresh: () => undefined }));

import { useRunRefresh } from "./useRunRefresh";

const start = (runId: string, workspaceId = "ws-1") =>
  started.forEach((listener) => listener({ runId, workspaceId, workflowId: "wf", iteration: null }));
const finish = (runId: string, workspaceId = "ws-1") =>
  finished.forEach((listener) => listener({ runId, workspaceId, workflowId: "wf", iteration: null, status: "completed" }));
const projectRunChanged = (workspaceId: string) =>
  projectRuns.forEach((listener) => listener({ workspaceId } as ProjectRun));

beforeEach(() => {
  vi.useFakeTimers();
  started.length = 0;
  finished.length = 0;
  projectRuns.length = 0;
});

afterEach(() => vi.useRealTimers());

describe("useRunRefresh", () => {
  it("refreshes when a run finishes that it never saw start", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => finish("never-seen"));
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("coalesces a burst of starts and finishes into one reload", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => {
      start("r1");
      finish("r1");
      start("r2");
    });
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("ignores runs and project runs of other workspaces", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => {
      start("r1", "ws-2");
      finish("r1", "ws-2");
      projectRunChanged("ws-2");
    });
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).not.toHaveBeenCalled();

    act(() => projectRunChanged("ws-1"));
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stops listening when disabled", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, [], false));
    expect(started).toHaveLength(0);
    expect(finished).toHaveLength(0);
    expect(projectRuns).toHaveLength(0);
  });

  it("never starts a reload while one is running, and runs one more afterwards", async () => {
    let release!: () => void;
    const reload = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => start("r1"));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);

    // Two more bursts while the first reload is still in flight.
    act(() => finish("r1"));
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
