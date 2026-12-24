import { StrictMode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useCanvasTip } from "./useCanvasTip";
import type { CanvasTipContext } from "../types/CanvasTipContext";

const idleContext: CanvasTipContext = {
  isRunning: false,
  canGroup: false,
  canUngroup: false,
  canUndo: false,
  hasUnconnectedNode: false,
};

describe("useCanvasTip", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows a tip in development too, where React runs updaters twice", async () => {
    const { result, rerender } = renderHook(useCanvasTip, {
      initialProps: idleContext,
      wrapper: StrictMode,
    });
    rerender({ ...idleContext, canGroup: true });

    await waitFor(() => expect(result.current.tip?.id).toBe("group-selection"));
  });

  it("clears the tip as soon as a run starts", () => {
    const { result, rerender } = renderHook(
      (context: CanvasTipContext) => useCanvasTip(context),
      { initialProps: { ...idleContext, canGroup: true } },
    );

    expect(result.current.tip?.id).toBe("group-selection");

    // No waiting out SETTLE_MS: a run must not leave the tip under the camera.
    rerender({ ...idleContext, canGroup: true, isRunning: true });

    expect(result.current.tip).toBeNull();
  });
});
