import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal";

const refusal: RunInputsRefusal = {
  target: { kind: "workflow", name: "Checkout" },
  checks: [],
};

const show = vi.fn();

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
  },
  onProjectRunChanged: () => () => undefined,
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
});
