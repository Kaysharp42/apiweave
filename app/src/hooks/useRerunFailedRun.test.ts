import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const { apiMock } = vi.hoisted(() => ({
  apiMock: { runs: { checkInputs: vi.fn(), create: vi.fn() } },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("../utils/apiweaveClient", () => ({
  apiweave: apiMock,
  IpcError: class IpcError extends Error {},
}));

import { useRerunFailedRun } from "./useRerunFailedRun";

beforeEach(() => {
  apiMock.runs.checkInputs.mockReset();
  apiMock.runs.checkInputs.mockResolvedValue({ missing: [] });
  apiMock.runs.create.mockReset();
  apiMock.runs.create.mockResolvedValue({ runId: "run-new" });
});

describe("useRerunFailedRun", () => {
  it("sends the run's environment", async () => {
    const { result } = renderHook(() => useRerunFailedRun("ws-1"));
    await expect(result.current("wf-1", "run-1", "env-1")).resolves.toBe("run-new");
    expect(apiMock.runs.checkInputs).toHaveBeenCalledWith({ workspaceId: "ws-1", workflowId: "wf-1", selectedEnvironmentId: "env-1" });
    expect(apiMock.runs.create).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      workflowId: "wf-1",
      selectedEnvironmentId: "env-1",
      resume: { fromRunId: "run-1" },
    });
  });

  it("sends null for a run that used no environment, not the workflow's saved one", async () => {
    const { result } = renderHook(() => useRerunFailedRun("ws-1"));
    await result.current("wf-1", "run-1", null);
    expect(apiMock.runs.checkInputs).toHaveBeenCalledWith({ workspaceId: "ws-1", workflowId: "wf-1", selectedEnvironmentId: null });
    expect(apiMock.runs.create).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      workflowId: "wf-1",
      selectedEnvironmentId: null,
      resume: { fromRunId: "run-1" },
    });
  });
});
