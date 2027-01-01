import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";
import useCanvasStore from "../stores/CanvasStore";
import { useAgentRunNotice } from "./useAgentRunNotice";

const mocks = vi.hoisted(() => ({
  started: [] as ((event: RunStartedEvent) => void)[],
  info: vi.fn(),
  showWorkflow: vi.fn(),
  workflow: { workflowId: "wf-1", name: "Orders" },
}));

vi.mock("sonner", () => ({ toast: { info: mocks.info } }));
vi.mock("./useShowWorkflow", () => ({
  useShowWorkflow: () => mocks.showWorkflow,
}));
vi.mock("./useWorkspaceTabs", () => ({
  default: () => ({ workspaceId: "ws-1", activeTabId: null }),
}));
vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { workflows: { get: async () => mocks.workflow } },
  onRunStarted: (callback: (event: RunStartedEvent) => void) => {
    mocks.started.push(callback);
    return () => undefined;
  },
}));

const startedEvent = (startedBy: RunStartedEvent["startedBy"], runId = "run-1"): RunStartedEvent => ({
  runId,
  workspaceId: "ws-1",
  workflowId: "wf-1",
  iteration: null,
  startedBy,
});

describe("useAgentRunNotice", () => {
  beforeEach(() => {
    mocks.started.length = 0;
    mocks.info.mockClear();
    useCanvasStore.setState({ pendingRun: null });
  });

  it("asks for the announced run, so one that already finished still opens", async () => {
    renderHook(() => useAgentRunNotice());
    mocks.started[0]?.(startedEvent({ kind: "agent", name: "claude-code" }));
    await waitFor(() => expect(mocks.info).toHaveBeenCalledOnce());
    expect(useCanvasStore.getState().pendingRun).toBeNull();

    mocks.info.mock.calls[0]?.[1].action.onClick();

    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });
    expect(mocks.showWorkflow).toHaveBeenCalledWith(mocks.workflow);
  });

  it("announces a project run an agent started", async () => {
    renderHook(() => useAgentRunNotice());
    mocks.started[0]?.(
      startedEvent({ kind: "project", projectRunId: "pr-1", agent: "claude-code" }),
    );
    await waitFor(() => expect(mocks.info).toHaveBeenCalledOnce());
  });

  it.each([
    ["a user's run", { kind: "user" }],
    ["a project run no agent started", { kind: "project", projectRunId: "pr-1" }],
    ["a call sub-run", { kind: "call", parentRunId: "run-0" }],
    ["a run recorded before startedBy", null],
  ] as const)("stays silent for %s", async (_label, startedBy) => {
    renderHook(() => useAgentRunNotice());
    await act(async () => {
      mocks.started[0]?.(startedEvent(startedBy));
    });
    expect(mocks.info).not.toHaveBeenCalled();
  });
});
