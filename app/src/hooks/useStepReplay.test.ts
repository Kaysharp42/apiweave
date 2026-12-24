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
  return { result, rerender, unmount, nodesRef, edgesRef, setNodes, saveWorkflowRef };
}

const RERECORD_INVALID_WARNING = "This step can no longer be re-recorded from, so the recording was not started.";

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

  it("saves first, then re-records with the exact scope of the steps it replaces", async () => {
    vi.mocked(browser.rerecordFrom).mockResolvedValue(null);
    const { result, saveWorkflowRef } = setup();
    act(() => result.current.rerecord("delete"));
    await waitFor(() =>
      expect(browser.rerecordFrom).toHaveBeenCalledWith({
        workspaceId: "ws",
        workflowId: "wf",
        environmentId: "env",
        nodeId: "delete",
        rerecordScope: {
          predecessorId: "open",
          replacedIds: ["delete"],
          successorId: null,
          frameId: null,
          digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      }),
    );
    expect(saveWorkflowRef.current).toHaveBeenCalledWith(false);
    const call = vi.mocked(browser.rerecordFrom).mock.calls[0]?.[0];
    expect(Object.keys(call?.rerecordScope ?? {}).sort()).toEqual(["digest", "frameId", "predecessorId", "replacedIds", "successorId"]);
    expect(JSON.stringify(call)).not.toContain("Delete");
  });

  it("does not start a re-record when the save is refused", async () => {
    const { result, saveWorkflowRef } = setup({ save: async () => false });
    act(() => result.current.rerecord("delete"));
    await waitFor(() => expect(saveWorkflowRef.current).toHaveBeenCalled());
    expect(browser.rerecordFrom).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("does not start a re-record for an invalid topology and gives the fixed warning", async () => {
    vi.mocked(browser.rerecordFrom).mockResolvedValue(null);
    const { result, edgesRef, saveWorkflowRef } = setup();
    edgesRef.current = [...edgesRef.current, { id: "open-start", source: "open", target: "start" }];
    act(() => result.current.rerecord("delete"));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(RERECORD_INVALID_WARNING));
    expect(saveWorkflowRef.current).toHaveBeenCalledWith(false);
    expect(browser.rerecordFrom).not.toHaveBeenCalled();
  });

  it("does not launch a re-record when the graph changes while the scope digest is pending", async () => {
    vi.mocked(browser.rerecordFrom).mockResolvedValue(null);
    let release: ((value: ArrayBuffer) => void) | undefined;
    const digestSpy = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(
      () => new Promise<ArrayBuffer>((resolve) => {
        release = resolve;
      }),
    );
    try {
      const { result, nodesRef, saveWorkflowRef } = setup();
      act(() => result.current.rerecord("delete"));
      await waitFor(() => expect(digestSpy).toHaveBeenCalled());
      expect(saveWorkflowRef.current).toHaveBeenCalledWith(false);
      nodesRef.current = [...nodesRef.current];
      release?.(new Uint8Array(32).buffer);
      await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(RERECORD_INVALID_WARNING));
      expect(browser.rerecordFrom).not.toHaveBeenCalled();
    } finally {
      digestSpy.mockRestore();
    }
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
        browser: {},
        canvasLayout: null,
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

  it.each(["popup", "delivery-unproven", "input-before-recorder"] as const)(
    "does not put a picked element on a %s gap",
    (reason) => {
      const { nodesRef, setNodes } = setup();
      nodesRef.current = [
        open,
        { ...remove, data: { ...remove.data, config: { action: "needs-review", reason } } },
      ];

      holdPick();

      expect(toast.warning).toHaveBeenCalledWith("The step no longer acts on an element, so the element you picked was not saved.");
      expect(setNodes).not.toHaveBeenCalled();
    },
  );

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
