import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, useState, type MutableRefObject } from "react";
import { toast } from "sonner";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import { useBrowserRecordingStore } from "../stores/BrowserRecordingStore";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { browser } from "../utils/apiweaveClient";
import useCanvasHistory from "./useCanvasHistory";
import { useStepReplay } from "./useStepReplay";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock("../utils/apiweaveClient", () => ({
  browser: {
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    recordingStatus: vi.fn(),
    onRecording: vi.fn(),
    repickElement: vi.fn(),
    rerecordFrom: vi.fn(),
    recordAfter: vi.fn(),
  },
}));

const open: CanvasNode = { id: "open", type: "browser", position: { x: 0, y: 0 }, data: { label: "Open a page", config: { action: "navigate", url: "https://dev.test/" } } };
const remove: CanvasNode = {
  id: "delete",
  type: "browser",
  position: { x: 0, y: 0 },
  data: { label: "Click", config: { action: "click", locator: { kind: "role", role: "button", name: "Delete" }, dialog: "accept", timeoutMs: 5_000 } },
};
const start: CanvasNode = { id: "start", type: "start", position: { x: 0, y: 0 }, data: { label: "Start", config: {} } };
const edges: CanvasEdge[] = [
  { id: "start-open", source: "start", target: "open" },
  { id: "open-delete", source: "open", target: "delete" },
];
const picked: BrowserLocator = { kind: "role", role: "button", name: "Remove" };

function setup(options: { save?: () => Promise<boolean>; hydrated?: boolean; workflowId?: string; strict?: boolean } = {}) {
  const nodesRef: MutableRefObject<CanvasNode[]> = { current: [open, remove, start] };
  const edgesRef: MutableRefObject<CanvasEdge[]> = { current: edges };
  const setNodes = vi.fn((next: CanvasNode[]) => void (nodesRef.current = next));
  const saveWorkflowRef = { current: vi.fn(options.save ?? (async () => true)) };
  const { result, rerender, unmount } = renderHook(
    ({ hydrated }: { hydrated: boolean }) =>
      useStepReplay({
        workflowId: options.workflowId ?? "wf",
        workspaceId: "ws",
        environmentId: "env",
        isHydrated: hydrated,
        isRunning: false,
        nodesRef,
        edgesRef,
        setNodes,
        saveWorkflowRef,
      }),
    { initialProps: { hydrated: options.hydrated ?? true }, ...(options.strict === true ? { wrapper: StrictMode } : {}) },
  );
  return { result, rerender, unmount, nodesRef, setNodes, saveWorkflowRef };
}

/** The picked event's effect on the store, as the store's `receive` would leave it. */
function holdPick(locator: BrowserLocator = picked, workflowId = "wf", nodeId = "delete"): void {
  act(() => useBrowserRecordingStore.setState({ picked: { workflowId, nodeId, locator } }));
}

describe("useStepReplay", () => {
  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(browser.onRecording).mockReturnValue(() => undefined);
    useBrowserRecordingStore.setState({ phase: "idle", stopping: false, workflowId: null, recordingId: null, anchorId: null, steps: [], placedSteps: [], picked: null });
  });

  it("offers re-pick and re-record on a step with a page opened before it", () => {
    const { result } = setup();
    expect(result.current.canRepick("delete")).toBe(true);
    expect(result.current.canRerecord("delete")).toBe(true);
    expect(result.current.canRepick("open")).toBe(false);
  });

  it("offers record-after on the step that opens the page and on the steps after it", () => {
    const { result } = setup();
    expect(result.current.canRecordAfter("open")).toBe(true);
    expect(result.current.canRecordAfter("delete")).toBe(true);
  });

  it("saves first, then records after the step", async () => {
    vi.mocked(browser.recordAfter).mockResolvedValue(null);
    const { result, saveWorkflowRef } = setup();
    act(() => result.current.recordAfter("open"));
    await waitFor(() => expect(browser.recordAfter).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf", environmentId: "env", nodeId: "open" }));
    expect(saveWorkflowRef.current).toHaveBeenCalledWith(false);
  });

  it("saves first, then puts the picked element on the step and changes nothing else", async () => {
    vi.mocked(browser.repickElement).mockResolvedValue(undefined);
    const { result, nodesRef, saveWorkflowRef } = setup();
    act(() => result.current.repick("delete"));
    await waitFor(() => expect(browser.repickElement).toHaveBeenCalled());

    holdPick();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The step now uses the element you picked"));
    expect(saveWorkflowRef.current).toHaveBeenCalledWith(false);
    expect(browser.repickElement).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf", environmentId: "env", nodeId: "delete" });
    expect(nodesRef.current[0]).toBe(open);
    expect(nodesRef.current[1]?.data).toEqual({
      label: "Click",
      config: { action: "click", locator: picked, dialog: "accept", timeoutMs: 5_000 },
    });
    // Held once, so a canvas that mounts later does not apply it again.
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
  });

  it("replays nothing when the save is refused", async () => {
    const { result, saveWorkflowRef, setNodes } = setup({ save: async () => false });
    act(() => result.current.repick("delete"));
    await waitFor(() => expect(saveWorkflowRef.current).toHaveBeenCalled());
    expect(browser.repickElement).not.toHaveBeenCalled();
    expect(setNodes).not.toHaveBeenCalled();
  });

  it("does not bring back a step deleted while the user picked", async () => {
    vi.mocked(browser.repickElement).mockResolvedValue(undefined);
    const { result, nodesRef, setNodes } = setup();
    act(() => result.current.repick("delete"));
    await waitFor(() => expect(browser.repickElement).toHaveBeenCalled());
    nodesRef.current = [open];

    holdPick();

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("The step was deleted while you picked, so the element was not saved."));
    expect(setNodes).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
  });

  it("does not put a locator on a step that stopped acting on an element while the user picked", () => {
    const { nodesRef, setNodes } = setup();
    nodesRef.current = [open, { ...remove, data: { ...remove.data, config: { action: "navigate", url: "https://dev.test/next" } } }];

    holdPick();

    expect(toast.warning).toHaveBeenCalledWith("The step no longer acts on an element, so the element you picked was not saved.");
    expect(setNodes).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
  });

  it("keeps the pick when another field of the step is half-typed", () => {
    const { nodesRef } = setup();
    nodesRef.current = [open, { ...remove, data: { ...remove.data, config: { ...remove.data.config, timeoutMs: 5 } } }];

    holdPick();

    expect(toast.success).toHaveBeenCalledWith("The step now uses the element you picked");
    expect(nodesRef.current[1]?.data.config).toMatchObject({ locator: picked, timeoutMs: 5 });
  });

  it("writes a re-pick onto a needs-review gap as one node edit, keeping it needs-review", () => {
    const { nodesRef, setNodes } = setup();
    nodesRef.current = [
      open,
      {
        ...remove,
        data: {
          ...remove.data,
          config: { action: "needs-review", reason: "upload", locator: { kind: "label", value: "Receipt" }, timeoutMs: 5_000 },
        },
      },
    ];

    holdPick();

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(nodesRef.current[1]?.data).toEqual({
      label: "Click",
      config: { action: "needs-review", reason: "upload", locator: picked, timeoutMs: 5_000 },
    });
  });

  it("writes a re-pick onto a needs-review gap that had no locator yet", () => {
    const { nodesRef, setNodes } = setup();
    nodesRef.current = [
      open,
      { ...remove, data: { ...remove.data, config: { action: "needs-review", reason: "click-unmeasured" } } },
    ];

    holdPick();

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(nodesRef.current[1]?.data.config).toEqual({
      action: "needs-review",
      reason: "click-unmeasured",
      locator: picked,
    });
  });

  it("applies a re-pick as one undoable history entry, keeping the gap needs-review", () => {
    vi.useFakeTimers();
    const initial = [
      open,
      { ...remove, data: { ...remove.data, config: { action: "needs-review", reason: "upload", locator: { kind: "label", value: "Receipt" } } } },
      start,
    ];
    const nodesRef: MutableRefObject<CanvasNode[]> = { current: initial };
    const edgesRef: MutableRefObject<CanvasEdge[]> = { current: edges };
    const saveWorkflowRef = { current: vi.fn(async () => true) };
    const { result } = renderHook(() => {
      const [nodes, setNodesState] = useState<CanvasNode[]>(initial);
      const history = useCanvasHistory({
        nodes,
        edges,
        variables: {},
        resetKey: 0,
        enabled: true,
        apply: (entry) => {
          nodesRef.current = entry.nodes;
          setNodesState(entry.nodes);
        },
      });
      const replay = useStepReplay({
        workflowId: "wf",
        workspaceId: "ws",
        environmentId: "env",
        isHydrated: true,
        isRunning: false,
        nodesRef,
        edgesRef,
        setNodes: (next) => {
          nodesRef.current = next;
          setNodesState(next);
        },
        saveWorkflowRef,
      });
      return { history, replay };
    });

    holdPick();
    expect(nodesRef.current[1]?.data.config).toEqual({
      action: "needs-review",
      reason: "upload",
      locator: picked,
    });

    act(() => vi.advanceTimersByTime(500));
    expect(result.current.history.canUndo).toBe(true);

    act(() => result.current.history.undo());
    expect(nodesRef.current[1]?.data.config).toEqual({
      action: "needs-review",
      reason: "upload",
      locator: { kind: "label", value: "Receipt" },
    });
  });

  it("does not put a picked element on a popup gap", () => {
    const { nodesRef, setNodes } = setup();
    nodesRef.current = [
      open,
      { ...remove, data: { ...remove.data, config: { action: "needs-review", reason: "popup" } } },
    ];

    holdPick();

    expect(toast.warning).toHaveBeenCalledWith("The step no longer acts on an element, so the element you picked was not saved.");
    expect(setNodes).not.toHaveBeenCalled();
  });

  it("applies a pick made while no canvas was open, once, when a canvas mounts", () => {
    holdPick();
    const { setNodes } = setup({ strict: true });
    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
  });

  it("leaves another workflow's pick for that workflow's canvas", () => {
    holdPick(picked, "other");
    const { setNodes } = setup();
    expect(setNodes).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().picked).not.toBeNull();
  });

  it("waits for the canvas to be hydrated before applying a pick", async () => {
    const { setNodes, rerender } = setup({ hydrated: false });
    holdPick();
    expect(setNodes).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().picked).not.toBeNull();

    rerender({ hydrated: true });
    await waitFor(() => expect(setNodes).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("The step now uses the element you picked");
  });
});
