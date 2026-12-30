import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, progress, reconnects } = vi.hoisted(() => ({
  get: vi.fn(),
  progress: new Map<string, (event: unknown) => void>(),
  reconnects: new Set<() => void>(),
}));
vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { runs: { get } },
  onRunProgress: (runId: string, callback: (event: unknown) => void) => {
    progress.set(runId, callback);
    return () => progress.delete(runId);
  },
  onReconnect: (callback: () => void) => {
    reconnects.add(callback);
    return () => reconnects.delete(callback);
  },
}));

import { useRunWaiting } from "./useRunWaiting";

/** A read of a run that answers when the test says so. */
function readThatWaits(): (waitingFor?: string) => Promise<void> {
  let answer: (run: unknown) => void = () => undefined;
  get.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  return (waitingFor) =>
    act(async () => {
      answer({ waitingFor });
      await Promise.resolve();
    });
}

const hook = () =>
  renderHook(({ runId }: { runId: string }) => useRunWaiting("ws-1", runId), { initialProps: { runId: "run-a" } });

describe("useRunWaiting", () => {
  beforeEach(() => get.mockReset());

  it("keeps what an event said over a read that answers after it", async () => {
    const answer = readThatWaits();
    const { result } = hook();

    act(() => progress.get("run-a")!({ kind: "run.waiting", waitingFor: null }));
    await answer("Answered already.");

    expect(result.current).toBeNull();
  });

  it("clears the line when the run finishes", async () => {
    get.mockResolvedValue({ waitingFor: "Answer in the terminal." });
    const { result } = hook();
    await waitFor(() => expect(result.current).toBe("Answer in the terminal."));

    act(() => progress.get("run-a")!({ kind: "run.finished" }));

    expect(result.current).toBeNull();
  });

  it("shows nothing of the run before, also when its read answers late", async () => {
    get.mockResolvedValueOnce({ waitingFor: "Words of A." });
    const { result, rerender } = hook();
    await waitFor(() => expect(result.current).toBe("Words of A."));

    const lateA = readThatWaits();
    act(() => reconnects.forEach((again) => again()));
    const answerB = readThatWaits();
    rerender({ runId: "run-b" });
    expect(result.current).toBeNull();

    await answerB("Words of B.");
    await lateA("Words of A.");
    expect(result.current).toBe("Words of B.");
  });

  it("reads its run again when a lost connection is back", async () => {
    get.mockResolvedValueOnce({ waitingFor: "Answer in the terminal." }).mockResolvedValueOnce({});
    const { result } = hook();
    await waitFor(() => expect(result.current).toBe("Answer in the terminal."));

    act(() => reconnects.forEach((again) => again()));

    await waitFor(() => expect(result.current).toBeNull());
  });
});
