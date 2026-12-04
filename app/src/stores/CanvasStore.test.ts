import { beforeEach, describe, expect, it } from "vitest";
import useCanvasStore from "./CanvasStore";
import type { NodeMenuRequest } from "../types/NodeMenuRequest";

const MENU: NodeMenuRequest = {
  nodeId: "node-1",
  x: 40,
  y: 80,
  collapsible: true,
};

beforeEach(() => {
  useCanvasStore.getState().resetCanvasNodeUi();
  useCanvasStore.setState({
    pendingRun: null,
    pendingRerunFailed: null,
    shownRuns: {},
    pendingRunsFocus: false,
  });
});

describe("CanvasStore node menu", () => {
  it("opens the menu at the request and closes it again", () => {
    useCanvasStore.getState().openNodeMenu(MENU);
    expect(useCanvasStore.getState().nodeMenu).toEqual(MENU);

    useCanvasStore.getState().closeNodeMenu();
    expect(useCanvasStore.getState().nodeMenu).toBeNull();
  });

  it("holds one menu at a time", () => {
    useCanvasStore.getState().openNodeMenu(MENU);
    useCanvasStore
      .getState()
      .openNodeMenu({ ...MENU, nodeId: "node-2", x: 10, y: 20 });

    expect(useCanvasStore.getState().nodeMenu?.nodeId).toBe("node-2");
  });
});

describe("CanvasStore runs", () => {
  it("holds one run request until the canvas clears it", () => {
    useCanvasStore.getState().openWorkflowRun("wf-1", "run-1");
    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
    });

    useCanvasStore.getState().clearPendingRun();
    expect(useCanvasStore.getState().pendingRun).toBeNull();
  });

  it("records the run each workflow's canvas shows, and forgets it on clear", () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-1");
    useCanvasStore.getState().setShownRun("wf-2", "run-2");
    expect(useCanvasStore.getState().shownRuns).toEqual({
      "wf-1": "run-1",
      "wf-2": "run-2",
    });

    useCanvasStore.getState().setShownRun("wf-1", null);
    expect(useCanvasStore.getState().shownRuns).toEqual({ "wf-2": "run-2" });
  });

  it("does not notify when the shown run is already recorded", () => {
    useCanvasStore.getState().setShownRun("wf-1", "run-1");
    let notifications = 0;
    const unsubscribe = useCanvasStore.subscribe(() => {
      notifications += 1;
    });

    useCanvasStore.getState().setShownRun("wf-1", "run-1");
    unsubscribe();

    expect(notifications).toBe(0);
  });

  it("holds and clears a rerun request and a Runs focus request", () => {
    useCanvasStore.getState().requestRerunFailed("wf-1", "run-1");
    expect(useCanvasStore.getState().pendingRerunFailed).toEqual({
      workflowId: "wf-1",
      runId: "run-1",
      openRerun: false,
    });
    useCanvasStore.getState().requestRerunFailed("wf-1", "run-1", true);
    expect(useCanvasStore.getState().pendingRerunFailed?.openRerun).toBe(true);
    useCanvasStore.getState().clearPendingRerunFailed();
    expect(useCanvasStore.getState().pendingRerunFailed).toBeNull();

    useCanvasStore.getState().requestRunsFocus();
    expect(useCanvasStore.getState().pendingRunsFocus).toBe(true);
    useCanvasStore.getState().clearPendingRunsFocus();
    expect(useCanvasStore.getState().pendingRunsFocus).toBe(false);
  });
});

describe("CanvasStore node expansion", () => {
  it("expands and collapses a node with a fresh set", () => {
    const before = useCanvasStore.getState().expandedNodeIds;

    useCanvasStore.getState().setNodeExpanded("node-1", true);
    const expanded = useCanvasStore.getState().expandedNodeIds;
    expect(expanded).not.toBe(before);
    expect(expanded.has("node-1")).toBe(true);

    useCanvasStore.getState().setNodeExpanded("node-1", false);
    expect(useCanvasStore.getState().expandedNodeIds.has("node-1")).toBe(false);
  });

  it("does not notify subscribers when the state already matches", () => {
    useCanvasStore.getState().setNodeExpanded("node-1", true);
    const snapshot = useCanvasStore.getState().expandedNodeIds;

    let notifications = 0;
    const unsubscribe = useCanvasStore.subscribe(() => {
      notifications += 1;
    });

    useCanvasStore.getState().setNodeExpanded("node-1", true);
    useCanvasStore.getState().setNodeExpanded("node-2", false);
    unsubscribe();

    expect(notifications).toBe(0);
    expect(useCanvasStore.getState().expandedNodeIds).toBe(snapshot);
  });

  it("closes the menu and collapses every node on reset", () => {
    useCanvasStore.getState().openNodeMenu(MENU);
    useCanvasStore.getState().setNodeExpanded("node-1", true);
    useCanvasStore.getState().setNodeExpanded("node-2", true);

    useCanvasStore.getState().resetCanvasNodeUi();

    const state = useCanvasStore.getState();
    expect(state.nodeMenu).toBeNull();
    expect(state.expandedNodeIds.size).toBe(0);
  });
});
