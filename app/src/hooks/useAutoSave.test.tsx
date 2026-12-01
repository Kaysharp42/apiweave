import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import useTabStore from "../stores/TabStore";
import useAutoSave from "./useAutoSave";

interface Props {
  nodes: unknown[];
  saveWorkflow: (silent: boolean) => Promise<void>;
  enabled?: boolean;
  hydrated?: boolean;
  resetKey?: number;
}

const vars = {};

function useHarness({
  nodes,
  saveWorkflow,
  enabled = true,
  hydrated = true,
  resetKey = 0,
}: Props) {
  return useAutoSave({
    workflowId: "wf1",
    autoSaveEnabled: enabled,
    isHydrated: hydrated,
    resetSnapshotKey: resetKey,
    nodes,
    edges: [],
    workflowVariables: vars,
    saveWorkflow,
  });
}

function setup(initialSave: Props["saveWorkflow"], options: Omit<Props, "nodes" | "saveWorkflow"> = {}) {
  return renderHook(useHarness, {
    initialProps: {
      nodes: [{ id: "a", data: {} }],
      saveWorkflow: initialSave,
      ...options,
    },
  });
}

const edited = [{ id: "a", data: {} }, { id: "b", data: {} }];

const isDirty = (): boolean =>
  useTabStore.getState().tabs.find((t) => t.id === "wf1")?.isDirty ?? false;

/** The save every path (autosave, Save, Ctrl+S) ends in: clean once it lands. */
function saveAndClean(): (silent: boolean) => Promise<void> {
  return vi.fn((_silent: boolean) => {
    useTabStore.getState().markClean("wf1");
    return Promise.resolve();
  });
}

describe("useAutoSave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useTabStore.setState({
      tabs: [
        {
          id: "wf1",
          workflowId: "wf1",
          workspaceId: "ws1",
          name: "Workflow",
          isDirty: false,
        },
      ],
      activeTabIdByWorkspace: { ws1: "wf1" },
    });
  });
  afterEach(() => vi.useRealTimers());

  it("saves after the debounce", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);
    hook.rerender({ nodes: edited, saveWorkflow: save });
    expect(save).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(700));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(true);
  });

  it("sends a pending save on unmount, through the latest saveWorkflow, exactly once", () => {
    const stale = vi.fn(() => Promise.resolve());
    const latest = vi.fn(() => Promise.resolve());
    const hook = setup(stale);
    hook.rerender({ nodes: edited, saveWorkflow: stale });
    // A re-render that only swaps the save closure (as a canvas does when the
    // tab's workflow updates) must not drop or reset the pending save.
    hook.rerender({ nodes: edited, saveWorkflow: latest });

    hook.unmount();
    expect(stale).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(2000));
    expect(latest).toHaveBeenCalledTimes(1);
  });

  it("does not save on unmount when nothing is pending", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);
    hook.unmount();
    expect(save).not.toHaveBeenCalled();
  });

  it("flush sends the pending save once and the timer does not repeat it", async () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);
    hook.rerender({ nodes: edited, saveWorkflow: save });

    await act(() => hook.result.current());
    expect(save).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(2000));
    hook.unmount();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("marks an auto-save-off edit dirty without sending a save", async () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save, { enabled: false });
    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: false });

    expect(isDirty()).toBe(true);
    act(() => vi.advanceTimersByTime(5000));
    // Auto-save off means exactly that: the debounced write does not happen.
    expect(save).not.toHaveBeenCalled();
    await act(() => hook.result.current());
    expect(save).not.toHaveBeenCalled();
    expect(isDirty()).toBe(true);
  });

  it("clears the dirty mark when an explicit Save lands on an auto-save-off canvas", async () => {
    const save = saveAndClean();
    const hook = setup(save, { enabled: false });
    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: false });
    expect(isDirty()).toBe(true);

    // The toolbar's Save and Ctrl+S call the same save directly.
    await act(() => save(false));

    expect(save).toHaveBeenCalledWith(false);
    expect(isDirty()).toBe(false);
  });

  it("marks dirty before the debounce and clean when the auto-save lands", () => {
    const save = saveAndClean();
    const hook = setup(save);

    hook.rerender({ nodes: edited, saveWorkflow: save });
    expect(isDirty()).toBe(true);
    expect(save).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(700));
    expect(save).toHaveBeenCalledWith(true);
    expect(isDirty()).toBe(false);
  });

  it("keeps the tab dirty when the save fails", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);

    hook.rerender({ nodes: edited, saveWorkflow: save });
    act(() => vi.advanceTimersByTime(700));

    expect(save).toHaveBeenCalledTimes(1);
    // Only a save that landed clears the mark; a failure must not claim "Saved".
    expect(isDirty()).toBe(true);
  });

  it("saves edits made with auto-save off once it is turned back on", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save, { enabled: false });
    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: false });
    act(() => vi.advanceTimersByTime(5000));
    expect(save).not.toHaveBeenCalled();

    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: true });
    act(() => vi.advanceTimersByTime(700));

    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does not mark the canvas dirty while it hydrates", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save, { hydrated: false });

    // The pre-hydration seed is not a workflow the user edited.
    hook.rerender({ nodes: [{ id: "seed", data: {} }], saveWorkflow: save, hydrated: false });
    expect(isDirty()).toBe(false);

    hook.rerender({ nodes: [{ id: "a", data: {} }], saveWorkflow: save, hydrated: true });
    expect(isDirty()).toBe(false);

    act(() => vi.advanceTimersByTime(2000));
    expect(save).not.toHaveBeenCalled();
  });

  it("does not mark dirty for a server snapshot that replaces the canvas", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);

    hook.rerender({ nodes: edited, saveWorkflow: save, resetKey: 1 });
    expect(isDirty()).toBe(false);

    act(() => vi.advanceTimersByTime(2000));
    expect(save).not.toHaveBeenCalled();
  });

  it("tracks edits during a run and saves them when auto-save resumes", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);

    // The run starts: auto-save is suspended, the edit is still an edit.
    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: false });
    expect(isDirty()).toBe(true);
    act(() => vi.advanceTimersByTime(2000));
    expect(save).not.toHaveBeenCalled();

    // The run ends: the pending edit goes out on the usual debounce.
    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: true });
    act(() => vi.advanceTimersByTime(700));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does not re-mark a saved canvas dirty when a run suspends auto-save", () => {
    const save = vi.fn(() => Promise.resolve());
    const hook = setup(save);
    hook.rerender({ nodes: edited, saveWorkflow: save });
    expect(isDirty()).toBe(true);

    // The run's pre-execution save lands and clears the mark.
    act(() => useTabStore.getState().markClean("wf1"));

    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: false });
    expect(isDirty()).toBe(false);

    hook.rerender({ nodes: edited, saveWorkflow: save, enabled: true });
    expect(isDirty()).toBe(false);
  });

  // FB-006: display state the canvas derives onto a node must not read as an
  // edit, or applying an agent's snapshot is followed by a save of it.
  it("ignores derived node data and edge appearance, but not a resize", () => {
    const save = vi.fn(() => Promise.resolve());
    const config = { url: "https://example.test" };
    const hook = renderHook<
      () => Promise<void>,
      { nodes: unknown[]; edges: unknown[] }
    >(
      ({ nodes, edges }) =>
        useAutoSave({
          workflowId: "wf1",
          autoSaveEnabled: true,
          nodes,
          edges,
          workflowVariables: vars,
          saveWorkflow: save,
        }),
      {
        initialProps: {
          nodes: [{ id: "a", type: "group", width: 300, data: { label: "A", config } }],
          edges: [{ id: "e", source: "a", target: "b" }],
        },
      },
    );

    hook.rerender({
      nodes: [
        {
          id: "a",
          type: "group",
          width: 300,
          measured: { width: 301 },
          data: { label: "A", config, branchCount: 2, executionStatus: "success" },
        },
      ],
      edges: [{ id: "e", source: "a", target: "b", animated: true }],
    });
    act(() => vi.advanceTimersByTime(2000));
    expect(save).not.toHaveBeenCalled();
    expect(isDirty()).toBe(false);

    hook.rerender({
      nodes: [{ id: "a", type: "group", width: 420, data: { label: "A", config } }],
      edges: [{ id: "e", source: "a", target: "b" }],
    });
    act(() => vi.advanceTimersByTime(700));
    expect(save).toHaveBeenCalledTimes(1);
    expect(isDirty()).toBe(true);
  });
});
