import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallWorkflowTargetName } from "./useCallWorkflowTargetName";
import { apiweave } from "../utils/apiweaveClient";

type Target = Awaited<ReturnType<typeof apiweave.workflows.get>>;

function deferred() {
  let resolve: (name: string) => void = () => {};
  const promise = new Promise<Target>((done) => {
    resolve = (name) => done({ name } as Target);
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useCallWorkflowTargetName", () => {
  it("returns a stored name without asking for it", () => {
    const get = vi.spyOn(apiweave.workflows, "get");
    const { result } = renderHook(() =>
      useCallWorkflowTargetName("ws-1", "wf-2", "Login"),
    );

    expect(result.current).toBe("Login");
    expect(get).not.toHaveBeenCalled();
  });

  it("is undefined with no target, and does not ask", () => {
    const get = vi.spyOn(apiweave.workflows, "get");
    const { result } = renderHook(() =>
      useCallWorkflowTargetName("ws-1", null, null),
    );

    expect(result.current).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });

  it("looks up the target's current name when none is stored", async () => {
    vi.spyOn(apiweave.workflows, "get").mockResolvedValue({
      name: "Login",
    } as Target);
    const { result } = renderHook(() =>
      useCallWorkflowTargetName("ws-1", "wf-2", null),
    );

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe("Login"));
    expect(apiweave.workflows.get).toHaveBeenCalledWith("ws-1", "wf-2");
  });

  it("is null once the target turns out not to exist", async () => {
    vi.spyOn(apiweave.workflows, "get").mockRejectedValue(
      new Error("not found"),
    );
    const { result } = renderHook(() =>
      useCallWorkflowTargetName("ws-1", "wf-gone", null),
    );

    await waitFor(() => expect(result.current).toBeNull());
  });

  it("never shows the previous target's name after a switch", async () => {
    const first = deferred();
    const second = deferred();
    vi.spyOn(apiweave.workflows, "get").mockImplementation(
      (_workspaceId, workflowId) =>
        workflowId === "wf-a" ? first.promise : second.promise,
    );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useCallWorkflowTargetName("ws-1", id, null),
      { initialProps: { id: "wf-a" } },
    );

    rerender({ id: "wf-b" });
    // A's reply arrives after the switch: it must not be shown for B.
    await act(async () => first.resolve("Alpha"));
    expect(result.current).toBeUndefined();

    await act(async () => second.resolve("Beta"));
    expect(result.current).toBe("Beta");
  });

  it("drops a resolved name the moment the target changes", async () => {
    vi.spyOn(apiweave.workflows, "get").mockImplementation(
      (_workspaceId, workflowId) =>
        workflowId === "wf-a"
          ? Promise.resolve({ name: "Alpha" } as Target)
          : new Promise<Target>(() => {}),
    );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useCallWorkflowTargetName("ws-1", id, null),
      { initialProps: { id: "wf-a" } },
    );
    await waitFor(() => expect(result.current).toBe("Alpha"));

    rerender({ id: "wf-b" });

    expect(result.current).toBeUndefined();
  });
});
