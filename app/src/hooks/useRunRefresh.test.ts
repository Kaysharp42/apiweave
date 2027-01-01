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
const agentWrites = vi.hoisted(() => ({ refresh: null as null | (() => void | Promise<void>) }));
vi.mock("./useAgentWriteRefresh", () => ({
  useAgentWriteRefresh: (_domains: readonly string[], refresh: () => void | Promise<void>) => {
    agentWrites.refresh = refresh;
  },
}));

import { useRunRefresh } from "./useRunRefresh";

const start = (runId: string, workspaceId = "ws-1", workflowId = "wf") =>
  started.forEach((listener) => listener({ runId, workspaceId, workflowId, iteration: null, startedBy: null }));
const finish = (runId: string, workspaceId = "ws-1", workflowId = "wf") =>
  finished.forEach((listener) => listener({ runId, workspaceId, workflowId, iteration: null, status: "completed" }));
const projectRunChanged = (workspaceId: string, workflowIds: readonly string[] = ["wf"]) =>
  projectRuns.forEach((listener) =>
    listener({ workspaceId, items: workflowIds.map((workflowId) => ({ workflowId })) } as unknown as ProjectRun),
  );

beforeEach(() => {
  vi.useFakeTimers();
  started.length = 0;
  finished.length = 0;
  projectRuns.length = 0;
  agentWrites.refresh = null;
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

  it("names the workflows that changed over the whole burst, from runs and project runs alike", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, []));

    act(() => {
      start("r1", "ws-1", "wf-a");
      finish("r1", "ws-1", "wf-a");
      finish("r2", "ws-1", "wf-b");
      projectRunChanged("ws-1", ["wf-b", "wf-c"]);
      finish("r3", "ws-2", "wf-other");
    });
    act(() => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenLastCalledWith(new Set(["wf-a", "wf-b", "wf-c"]));
  });

  it("asks for everything when an agent writes, and when a project run names no workflow", async () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, ["workflows"]));

    act(() => finish("r1"));
    await act(async () => void agentWrites.refresh?.());
    expect(reload).toHaveBeenLastCalledWith(null);

    // What the agent write took is not carried over to the next call.
    act(() => finish("r2", "ws-1", "wf-b"));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenLastCalledWith(new Set(["wf-b"]));

    act(() => projectRunChanged("ws-1", []));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenLastCalledWith(null);
  });

  it("carries what arrives during a reload into the next one, and everything wins over names", async () => {
    let release!: () => void;
    const reload = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    renderHook(() => useRunRefresh("ws-1", reload, ["workflows"]));

    act(() => finish("r1", "ws-1", "wf-a"));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(reload).toHaveBeenLastCalledWith(new Set(["wf-a"]));

    act(() => finish("r2", "ws-1", "wf-b"));
    await act(async () => void vi.advanceTimersByTime(500));
    act(() => finish("r3", "ws-1", "wf-c"));
    await act(async () => void vi.advanceTimersByTime(500));
    await act(async () => void agentWrites.refresh?.());
    expect(reload).toHaveBeenCalledTimes(1);

    await act(async () => release());
    expect(reload).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenLastCalledWith(null);
  });

  it("waits the window it is given", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, [], { coalesceMs: 5000 }));

    act(() => finish("r1"));
    act(() => void vi.advanceTimersByTime(4900));
    expect(reload).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stops listening when disabled", () => {
    const reload = vi.fn();
    renderHook(() => useRunRefresh("ws-1", reload, [], { enabled: false }));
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
