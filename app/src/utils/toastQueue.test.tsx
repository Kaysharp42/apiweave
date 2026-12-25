import { act, fireEvent, render, screen } from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropQueuedToasts, queueToast } from "./toastQueue";

/** In small steps: Sonner takes a toast away over several renders, and each `act` flushes one. */
const advance = async (ms: number) => {
  for (let passed = 0; passed < ms; passed += 100) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
};
const shown = () => ["a", "b", "c", "d", "e"].filter((message) => screen.queryByText(message) !== null);

describe("toastQueue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows three at once, the next as one closes, and drops a source's toasts together", async () => {
    render(<Toaster closeButton />);
    act(() => {
      for (const message of ["a", "b", "c", "a", "d", "e"]) queueToast("test", "warning", message);
    });
    await advance(100);
    expect(shown()).toEqual(["a", "b", "c"]);

    const first = screen.getByText("a").closest("li")!;
    fireEvent.click(first.querySelector("[data-close-button]")!);
    await advance(1000);
    expect(shown()).toEqual(["b", "c", "d"]);

    // The rest time out, and the last one gets its own full turn after them.
    await advance(7500);
    expect(shown()).toContain("e");

    act(() => dropQueuedToasts("test"));
    await advance(1000);
    expect(shown()).toEqual([]);
  });
});
