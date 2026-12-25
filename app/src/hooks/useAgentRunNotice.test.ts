import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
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

describe("useAgentRunNotice", () => {
  beforeEach(() => {
    useCanvasStore.setState({ pendingRun: null });
  });

  it("asks for the announced run, so one that already finished still opens", async () => {
    renderHook(() => useAgentRunNotice());
    mocks.started[0]?.({
      runId: "run-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      iteration: null,
    });
    await waitFor(() => expect(mocks.info).toHaveBeenCalledOnce());
    expect(useCanvasStore.getState().pendingRun).toBeNull();

    mocks.info.mock.calls[0]?.[1].action.onClick();

    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });
    expect(mocks.showWorkflow).toHaveBeenCalledWith(mocks.workflow);
  });
});
