import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import useCanvasStore from "../stores/CanvasStore";
import useRunStatusStore from "../stores/RunStatusStore";
import { usePendingRun } from "./usePendingRun";

function setup(overrides: {
  isHydrated?: boolean;
  hasCheckedInProgressRun?: boolean;
  onOpenRunsPanel?: () => void;
  loadHistoricalRun?: (run: { runId: string }) => Promise<boolean>;
} = {}) {
  return {
    workflowId: "wf-1",
    isHydrated: overrides.isHydrated ?? true,
    hasCheckedInProgressRun: overrides.hasCheckedInProgressRun ?? true,
    onOpenRunsPanel: overrides.onOpenRunsPanel ?? vi.fn(),
    loadHistoricalRun:
      overrides.loadHistoricalRun ?? vi.fn(async () => true),
  };
}

describe("usePendingRun", () => {
  beforeEach(() => {
    useCanvasStore.setState({ pendingRun: null, shownRuns: {} });
    useRunStatusStore.setState({ byWorkflow: {} });
  });

  it("opens the Runs tab, then waits for hydration before loading", () => {
    const args = setup({ isHydrated: false });
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    const { rerender } = renderHook((props) => usePendingRun(props), {
      initialProps: args,
    });

    expect(args.onOpenRunsPanel).toHaveBeenCalledOnce();
    expect(args.loadHistoricalRun).not.toHaveBeenCalled();

    rerender({ ...args, isHydrated: true });

    expect(args.loadHistoricalRun).toHaveBeenCalledOnce();
    expect(args.loadHistoricalRun).toHaveBeenCalledWith({ runId: "run-1" });
    // The Runs tab releases it after opening the run view.
    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });
  });

  it("waits for the canvas's in-progress check before loading", () => {
    const args = setup({ hasCheckedInProgressRun: false });
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    const { rerender } = renderHook((props) => usePendingRun(props), {
      initialProps: args,
    });

    expect(args.onOpenRunsPanel).toHaveBeenCalledOnce();
    expect(args.loadHistoricalRun).not.toHaveBeenCalled();

    rerender({ ...args, hasCheckedInProgressRun: true });

    expect(args.loadHistoricalRun).toHaveBeenCalledOnce();
    expect(args.loadHistoricalRun).toHaveBeenCalledWith({ runId: "run-1" });
  });

  it("opens the Runs tab once per request while the canvas waits", () => {
    const args = setup({
      isHydrated: false,
      hasCheckedInProgressRun: false,
    });
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    const { rerender } = renderHook((props) => usePendingRun(props), {
      initialProps: args,
    });
    rerender({ ...args, isHydrated: true });
    rerender({ ...args, hasCheckedInProgressRun: true });

    expect(args.onOpenRunsPanel).toHaveBeenCalledOnce();
  });

  it("loads once even when the effect re-runs for the same request", () => {
    const args = setup();
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    const { rerender } = renderHook((props) => usePendingRun(props), {
      initialProps: args,
    });
    rerender({ ...args, onOpenRunsPanel: vi.fn() });

    expect(args.loadHistoricalRun).toHaveBeenCalledOnce();
  });

  it("declines to load while the workflow's run is live, and leaves the request", () => {
    useRunStatusStore.getState().begin("wf-1", "run-live");
    const args = setup();
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    renderHook(() => usePendingRun(args));

    expect(args.onOpenRunsPanel).toHaveBeenCalledOnce();
    expect(args.loadHistoricalRun).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });
  });

  it("does not reload a run the canvas already shows", () => {
    useCanvasStore.setState({
      shownRuns: { "wf-1": "run-1" },
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });
    const args = setup();

    renderHook(() => usePendingRun(args));

    expect(args.loadHistoricalRun).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().pendingRun).not.toBeNull();
  });

  it("drops a failed load and a request left behind on unmount", async () => {
    const args = setup({ loadHistoricalRun: vi.fn(async () => false) });
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-1" },
    });

    const { unmount } = renderHook(() => usePendingRun(args));
    await waitFor(() => expect(useCanvasStore.getState().pendingRun).toBeNull());

    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-1", runId: "run-2" },
    });
    unmount();
    await waitFor(() => expect(useCanvasStore.getState().pendingRun).toBeNull());
  });

  it("ignores a request for another workflow", () => {
    const args = setup();
    useCanvasStore.setState({
      pendingRun: { workflowId: "wf-2", runId: "run-2" },
    });

    renderHook(() => usePendingRun(args));

    expect(args.onOpenRunsPanel).not.toHaveBeenCalled();
    expect(args.loadHistoricalRun).not.toHaveBeenCalled();
  });
});
