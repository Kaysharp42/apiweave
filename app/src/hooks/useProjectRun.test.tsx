import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal";

const refusal: RunInputsRefusal = {
  target: { kind: "workflow", name: "Checkout" },
  checks: [],
};

const show = vi.fn();
const { reconnects } = vi.hoisted(() => ({ reconnects: [] as (() => void)[] }));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../stores/MissingRunInputsStore", () => ({
  default: { getState: () => ({ show }) },
}));
vi.mock("../stores/EnvironmentStore", () => {
  const state = {
    environments: [],
    loadedWorkspaceId: "ws-1",
    fetchEnvironments: vi.fn(),
  };
  const useEnvironmentStore = (selector: (value: typeof state) => unknown) =>
    selector(state);
  useEnvironmentStore.getState = () => state;
  return { default: useEnvironmentStore };
});
vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    projects: {
      run: vi.fn(),
      listRuns: vi.fn(async () => ({ items: [] })),
    },
    runs: { get: vi.fn(async () => ({ waitingFor: "Answer in the terminal." })) },
  },
  onProjectRunChanged: () => () => undefined,
  onRunProgress: () => () => undefined,
  onReconnect: (callback: () => void) => {
    reconnects.push(callback);
    return () => reconnects.splice(reconnects.indexOf(callback), 1);
  },
}));
vi.mock("../utils/refusedRunInputs", () => ({
  refusedRunInputs: () => refusal,
}));

import { apiweave } from "../utils/apiweaveClient";
import { useProjectRun } from "./useProjectRun";

describe("useProjectRun", () => {
  it("drops a previous project's late refusal instead of raising it on the new one", async () => {
    let reject: (reason: unknown) => void = () => undefined;
    vi.mocked(apiweave.projects.run).mockImplementation(
      () =>
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );

    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string }) =>
        useProjectRun("ws-1", projectId),
      { initialProps: { projectId: "project-a" } },
    );

    act(() => {
      void result.current.startRun();
    });

    // The page moves to another project while the start is still in flight.
    rerender({ projectId: "project-b" });

    await act(async () => {
      reject(new Error("refused"));
      await Promise.resolve();
    });

    expect(show).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reads the project's runs again when a lost connection is back", async () => {
    const run = (status: "running" | "completed") => ({
      projectRunId: "pr-1",
      projectId: "p-1",
      status,
      items: [{ runId: "run-1", status }],
    });
    vi.mocked(apiweave.projects.listRuns)
      .mockResolvedValueOnce({ items: [run("running")] } as never)
      .mockResolvedValueOnce({ items: [run("completed")] } as never);
    const { result } = renderHook(() => useProjectRun("ws-1", "p-1"));
    await waitFor(() => expect(result.current.waitingFor).toBe("Answer in the terminal."));

    act(() => reconnects.forEach((again) => again()));

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    expect(result.current.waitingFor).toBeNull();
  });
});
