import { createHash } from "node:crypto";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement } from "react";
import type { MutableRefObject, ReactNode } from "react";
import type { Action, ExternalToast } from "sonner";
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent";
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import type { Workflow } from "@shared/types/Workflow";
import { useBrowserRecordingStore } from "../stores/BrowserRecordingStore";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { UseBrowserRecordingParams } from "../types/UseBrowserRecordingParams";
import { browser } from "../utils/apiweaveClient";
import { useBrowserRecording } from "./useBrowserRecording";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMocks }));
vi.mock("../utils/apiweaveClient", () => ({
  apiweave: { workflows: { update: vi.fn() } },
  IpcError: class IpcError extends Error {},
  browser: { startRecording: vi.fn(), stopRecording: vi.fn(), recordingStatus: vi.fn(), onRecording: vi.fn(), ackRecording: vi.fn(), discardRecording: vi.fn() },
}));

const recordingId = "recording-1";
const frameId = `frame-${recordingId}`;
const startNode: CanvasNode = { id: "start-1", type: "start", position: { x: 0, y: 0 }, data: { label: "Start", config: {} } };

const step = (stepId: string, url: string): RecordedBrowserStep => ({ stepId, config: { action: "navigate", url } });

/** One recorded step already on the canvas, as a user may have edited it since. */
function recordedNode(stepId: string, url: string): CanvasNode {
  return {
    id: stepId,
    type: "browser",
    position: { x: 0, y: 0 },
    parentId: frameId,
    extent: "parent",
    data: { label: "Navigate", config: { action: "navigate", url } },
  };
}

function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item) ?? "null").join(",")}]`;
  if (typeof value === "object") {
    const fields: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const item = canonicalJson((value as Readonly<Record<string, unknown>>)[key]);
      if (item === undefined) continue;
      fields.push(`${JSON.stringify(key)}:${item}`);
    }
    return `{${fields.join(",")}}`;
  }
  return "null";
}

const digestConfigs = (configs: readonly unknown[]): string =>
  createHash("sha256").update(canonicalJson(configs)).digest("hex");

const clickConfig = (value: string): Record<string, unknown> => ({
  action: "click",
  locator: { kind: "css", value },
});

const navigateConfig = (url: string): Record<string, unknown> => ({ action: "navigate", url });

const hexBuffer = (hex: string): ArrayBuffer => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes.buffer;
};

/**
 * A canvas to mount the hook over: the props it takes, and the graph it holds.
 * `setNodes` writes back into the refs the way the real canvas does, so a
 * remount starts from what the previous one left behind.
 */
function createCanvas(nodes: CanvasNode[], edges: CanvasEdge[] = []): {
  params: UseBrowserRecordingParams;
  nodes: () => CanvasNode[];
  edges: () => CanvasEdge[];
  setNodes: ReturnType<typeof vi.fn>;
  setEdges: ReturnType<typeof vi.fn>;
  setGraph: (nodes: CanvasNode[], edges?: CanvasEdge[]) => void;
} {
  const graph: { nodes: CanvasNode[]; edges: CanvasEdge[] } = { nodes, edges };
  const nodesRef: MutableRefObject<CanvasNode[]> = { current: graph.nodes };
  const edgesRef: MutableRefObject<CanvasEdge[]> = { current: graph.edges };
  const setNodes = vi.fn((next: CanvasNode[]) => {
    graph.nodes = next;
    nodesRef.current = next;
  });
  const setEdges = vi.fn((next: CanvasEdge[]) => {
    graph.edges = next;
    edgesRef.current = next;
  });
  const saveWorkflowRef: MutableRefObject<((silent: boolean) => Promise<boolean>) | null> = {
    current: vi.fn(async () => true),
  };
  const adoptBrowser = vi.fn(() => ({ stored: {}, added: false }));
  return {
    params: { workflowId: "wf", workspaceId: "ws", environmentId: null, isHydrated: true, isRunning: false, nodesRef, edgesRef, setNodes, setEdges, adoptBrowser, saveWorkflowRef, revealStep: vi.fn() },
    nodes: () => graph.nodes,
    edges: () => graph.edges,
    setNodes,
    setEdges,
    setGraph: (nextNodes, nextEdges = []) => {
      graph.nodes = nextNodes;
      graph.edges = nextEdges;
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
    },
  };
}

function mountRecording(canvas: ReturnType<typeof createCanvas>) {
  return renderHook(() => useBrowserRecording(canvas.params));
}

describe("useBrowserRecording placement", () => {
  beforeEach(() => {
    vi.mocked(browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(browser.onRecording).mockReturnValue(() => undefined);
    useBrowserRecordingStore.setState({
      phase: "idle",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [],
      placedSteps: [],
      picked: null,
      lastSeq: 0,
      appliedSeq: 0,
      placedSeq: 0,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: {},
      browser: {},
    });
  });

  it("never re-places a step a previous canvas mounted, so the user's edits survive", () => {
    const recorded = step("browser-recording-1-1", "https://dev.test/login");
    useBrowserRecordingStore.setState({ steps: [recorded], placedSteps: [recorded] });
    // The user fixed the locator since the step was recorded.
    const edited = recordedNode(recorded.stepId, "https://prod.test/login");
    const canvas = createCanvas([startNode, edited]);

    const first = mountRecording(canvas);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(canvas.nodes().find((node) => node.id === recorded.stepId)?.data.config).toEqual({ action: "navigate", url: "https://prod.test/login" });

    // Switching tabs and coming back mounts a fresh canvas, as does reopening the workflow.
    first.unmount();
    mountRecording(canvas);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(canvas.nodes().find((node) => node.id === recorded.stepId)?.data.config).toEqual({ action: "navigate", url: "https://prod.test/login" });
  });

  it("places a step that arrived while no canvas was open, exactly once", async () => {
    const recorded = step("browser-recording-1-1", "https://dev.test/login");
    useBrowserRecordingStore.setState({ steps: [recorded] });
    const canvas = createCanvas([startNode]);

    const first = mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().find((node) => node.id === recorded.stepId)?.data.config).toEqual({ action: "navigate", url: "https://dev.test/login" });
    expect(useBrowserRecordingStore.getState().placedSteps).toEqual([recorded]);

    first.unmount();
    mountRecording(canvas);
    await Promise.resolve();
    expect(canvas.setNodes).toHaveBeenCalledTimes(1);
  });

  it("adopts the recording's browser settings with the first placement, and never again", async () => {
    toastMocks.info.mockClear();
    const first = step("browser-recording-1-1", "https://dev.test/");
    const second = step("browser-recording-1-2", "https://dev.test/login");
    useBrowserRecordingStore.setState({
      steps: [first],
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    });
    const adoptBrowser = vi.fn(() => ({ stored: { locale: "fr-FR", timezoneId: "Europe/Paris" }, added: true }));
    const canvas = createCanvas([startNode]);
    renderHook(() => useBrowserRecording({ ...canvas.params, adoptBrowser }));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(adoptBrowser).toHaveBeenCalledTimes(1);
    expect(adoptBrowser).toHaveBeenCalledWith({ locale: "fr-FR", timezoneId: "Europe/Paris" });
    expect(toastMocks.info).toHaveBeenCalledWith(
      "This workflow's browser now uses fr-FR and Europe/Paris, as recorded.",
    );

    // A cleared value stays cleared: later placements never adopt again.
    adoptBrowser.mockClear();
    act(() => useBrowserRecordingStore.setState({ steps: [first, second] }));
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(2));
    expect(adoptBrowser).not.toHaveBeenCalled();
    expect(toastMocks.info).toHaveBeenCalledTimes(1);
  });

  it("opens the recording's chapter when its first step arrives, and not again", async () => {
    const first = step("browser-recording-1-1", "https://dev.test/");
    useBrowserRecordingStore.setState({ steps: [first] });
    const canvas = createCanvas([startNode]);
    mountRecording(canvas);

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    act(() => useBrowserRecordingStore.setState({ steps: [first, step("browser-recording-1-2", "https://dev.test/login")] }));
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(2));
    expect(canvas.params.revealStep).toHaveBeenCalledTimes(1);
    expect(canvas.params.revealStep).toHaveBeenCalledWith(first.stepId);
  });

  it("says nothing when the workflow already has the browser settings", async () => {
    toastMocks.info.mockClear();
    const recorded = step("browser-recording-1-1", "https://dev.test/");
    useBrowserRecordingStore.setState({
      steps: [recorded],
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    });
    const adoptBrowser = vi.fn(() => ({ stored: { locale: "fr-FR", timezoneId: "Europe/Paris" }, added: false }));
    const canvas = createCanvas([startNode]);
    renderHook(() => useBrowserRecording({ ...canvas.params, adoptBrowser }));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(adoptBrowser).toHaveBeenCalledTimes(1);
    expect(toastMocks.info).not.toHaveBeenCalled();
  });

  it("says older browser steps now run in the adopted language and time zone too", async () => {
    toastMocks.info.mockClear();
    const recorded = step("browser-recording-1-1", "https://dev.test/");
    const older: CanvasNode = {
      id: "older",
      type: "browser",
      position: { x: 100, y: 0 },
      data: { label: "Older", config: { action: "navigate", url: "https://dev.test/" } },
    };
    useBrowserRecordingStore.setState({
      steps: [recorded],
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    });
    const adoptBrowser = vi.fn(() => ({ stored: { locale: "fr-FR", timezoneId: "Europe/Paris" }, added: true }));
    const canvas = createCanvas([startNode, older]);
    renderHook(() => useBrowserRecording({ ...canvas.params, adoptBrowser }));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(toastMocks.info).toHaveBeenCalledWith(
      "This workflow's browser now uses fr-FR and Europe/Paris, as recorded. Its older browser steps now run in that language and time zone too; change it under More actions → Browser for this workflow…",
    );
  });

  it("warns when the stored values differ from what the recording used, naming both", async () => {
    toastMocks.info.mockClear();
    toastMocks.warning.mockClear();
    const recorded = step("browser-recording-1-1", "https://dev.test/");
    useBrowserRecordingStore.setState({
      steps: [recorded],
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    });
    const adoptBrowser = vi.fn(() => ({ stored: { locale: "en-US", timezoneId: "UTC" }, added: false }));
    const canvas = createCanvas([startNode]);
    renderHook(() => useBrowserRecording({ ...canvas.params, adoptBrowser }));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(toastMocks.info).not.toHaveBeenCalled();
    expect(toastMocks.warning).toHaveBeenCalledWith(
      "The recording used fr-FR and Europe/Paris, but this workflow stores en-US and UTC. Record again, or change the setting under More actions → Browser for this workflow…",
    );
  });

  it("applies a step's latest config while mounted, then leaves it alone on the next mount", async () => {
    const first = step("browser-recording-1-1", "https://dev.test/");
    useBrowserRecordingStore.setState({ steps: [first] });
    const canvas = createCanvas([startNode]);
    const hook = mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));

    // A fill is sent again as the user types: the store replaces the step's object.
    const latest = step(first.stepId, "https://dev.test/login");
    act(() => useBrowserRecordingStore.setState({ steps: [latest] }));
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(2));
    expect(canvas.nodes().find((node) => node.id === first.stepId)?.data.config).toEqual({ action: "navigate", url: "https://dev.test/login" });
    expect(useBrowserRecordingStore.getState().placedSteps).toEqual([latest]);

    hook.unmount();
    mountRecording(canvas);
    await Promise.resolve();
    expect(canvas.setNodes).toHaveBeenCalledTimes(2);
    expect(canvas.nodes().find((node) => node.id === first.stepId)?.data.config).toEqual({ action: "navigate", url: "https://dev.test/login" });
  });

  it("puts a re-record's steps in place of the step and the browser steps after it, in one edit", async () => {
    const inOldFrame = (id: string, action: string): CanvasNode => ({
      id,
      type: "browser",
      position: { x: 0, y: 0 },
      parentId: "frame-recording-old",
      extent: "parent",
      data: { label: id, config: action === "navigate" ? { action, url: "https://dev.test/" } : { action, locator: { kind: "css", value: `#${id}` } } },
    });
    const frame: CanvasNode = { id: "frame-recording-old", type: "group", position: { x: 0, y: 0 }, data: { label: "Recording", config: {} } };
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 0, y: 0 }, data: { label: "End", config: {} } };
    const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target });
    const canvas = createCanvas(
      [frame, startNode, inOldFrame("open", "navigate"), inOldFrame("delete", "click"), inOldFrame("confirm", "click"), end],
      [edge("start-1", "open"), edge("open", "delete"), edge("delete", "confirm"), edge("confirm", "end-1")],
    );
    const recorded = { stepId: "browser-recording-1-1", config: { action: "click" as const, locator: { kind: "css" as const, value: "#remove" } } };
    useBrowserRecordingStore.setState({
      operation: "rerecord",
      nodeId: "delete",
      anchorId: null,
      rerecordScope: {
        predecessorId: "open",
        replacedIds: ["delete", "confirm"],
        successorId: "end-1",
        frameId: "frame-recording-old",
        digest: digestConfigs([clickConfig("#delete"), clickConfig("#confirm")]),
      },
      steps: [recorded],
    });

    mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));

    // Back into the frame the replaced steps were in: no second frame.
    expect(canvas.nodes().map((node) => node.id).sort()).toEqual(["browser-recording-1-1", "end-1", "frame-recording-old", "open", "start-1"].sort());
    expect(canvas.nodes().find((node) => node.id === "browser-recording-1-1")?.parentId).toBe("frame-recording-old");
    expect(canvas.nodes().find((node) => node.id === "frame-recording-old")?.data.label).toBe("Recording");
    expect(canvas.edges().map((e) => [e.source, e.target])).toEqual(
      expect.arrayContaining([["start-1", "open"], ["open", "browser-recording-1-1"], ["browser-recording-1-1", "end-1"]]),
    );
    expect(canvas.edges()).toHaveLength(3);
    expect(useBrowserRecordingStore.getState()).toMatchObject({ anchorId: "open", frameId: "frame-recording-old" });
  });

  it("keeps a re-record's later steps in the same frame, next to the step before them", async () => {
    const frame: CanvasNode = { id: "frame-recording-old", type: "group", position: { x: 0, y: 0 }, width: 1200, height: 300, data: { label: "Recording", config: {} } };
    const at = (id: string, x: number, config: Record<string, unknown>): CanvasNode => ({
      id,
      type: "browser",
      position: { x, y: 64 },
      parentId: "frame-recording-old",
      extent: "parent",
      data: { label: id, config },
    });
    const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target });
    const canvas = createCanvas(
      [frame, startNode, at("open", 28, { action: "navigate", url: "https://dev.test/" }), at("delete", 348, { action: "click", locator: { kind: "css", value: "#delete" } })],
      [edge("start-1", "open"), edge("open", "delete")],
    );
    const first = { stepId: "browser-recording-1-1", config: { action: "click" as const, locator: { kind: "css" as const, value: "#remove" } } };
    const second = { stepId: "browser-recording-1-2", config: { action: "click" as const, locator: { kind: "css" as const, value: "#confirm" } } };
    useBrowserRecordingStore.setState({
      operation: "rerecord",
      nodeId: "delete",
      anchorId: null,
      frameId: null,
      frameLabel: "Re-recorded today",
      rerecordScope: {
        predecessorId: "open",
        replacedIds: ["delete"],
        successorId: null,
        frameId: "frame-recording-old",
        digest: digestConfigs([clickConfig("#delete")]),
      },
      steps: [first],
    });

    mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    act(() => useBrowserRecordingStore.setState({ steps: [first, second] }));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));

    const byId = new Map(canvas.nodes().map((node) => [node.id, node] as const));
    expect(canvas.nodes().filter((node) => node.type === "group").map((node) => node.id)).toEqual(["frame-recording-old"]);
    expect(byId.get("frame-recording-old")?.data.label).toBe("Recording");
    // `open` keeps its cell; the new steps take the replaced step's cell, then the next one.
    expect(byId.get("open")?.position).toEqual({ x: 28, y: 64 });
    expect(byId.get(first.stepId)).toMatchObject({ parentId: "frame-recording-old", position: { x: 348, y: 64 } });
    expect(byId.get(second.stepId)).toMatchObject({ parentId: "frame-recording-old", position: { x: 668, y: 64 } });
    // The user's frame size is never shrunk to fit.
    expect(byId.get("frame-recording-old")?.width).toBe(1200);
  });

  it("puts a re-record from inside a user-made group in a new recording frame, clear of the group's children", async () => {
    const group: CanvasNode = { id: "group-1", type: "group", position: { x: 40, y: 40 }, width: 600, height: 300, data: { label: "Group", config: {} } };
    const inGroup = (id: string, x: number, config: Record<string, unknown>): CanvasNode => ({
      id,
      type: "browser",
      position: { x, y: 60 },
      parentId: "group-1",
      extent: "parent",
      data: { label: id, config },
    });
    const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target });
    const canvas = createCanvas(
      [group, startNode, inGroup("open", 28 + 160, { action: "navigate", url: "https://dev.test/" }), inGroup("delete", 400, { action: "click", locator: { kind: "css", value: "#delete" } })],
      [edge("start-1", "open"), edge("open", "delete")],
    );
    const recorded = { stepId: "browser-recording-1-1", config: { action: "click" as const, locator: { kind: "css" as const, value: "#remove" } } };
    useBrowserRecordingStore.setState({
      operation: "rerecord",
      nodeId: "delete",
      anchorId: null,
      frameId: null,
      frameLabel: "Re-recorded today",
      rerecordScope: {
        predecessorId: "open",
        replacedIds: ["delete"],
        successorId: null,
        frameId: null,
        digest: digestConfigs([clickConfig("#delete")]),
      },
      steps: [recorded],
    });

    mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === recorded.stepId)).toBe(true));

    const byId = new Map(canvas.nodes().map((node) => [node.id, node] as const));
    expect(byId.get(recorded.stepId)?.parentId).toBe(frameId);
    expect(byId.get(frameId)?.type).toBe("group");
    expect(byId.get("open")?.parentId).toBe("group-1");
    expect(byId.has("delete")).toBe(false);
    // The new frame starts below the anchor, so the step is not on `open`.
    const open = byId.get("open")!;
    const newFrame = byId.get(frameId)!;
    const step = byId.get(recorded.stepId)!;
    expect(newFrame.position.y + step.position.y).toBeGreaterThan(group.position.y + open.position.y + 150);
  });

  it("inserts a record-after's steps between its step and what followed it, keeping every step", async () => {
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 0, y: 0 }, data: { label: "End", config: {} } };
    const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target, type: "custom" });
    const canvas = createCanvas(
      [startNode, recordedNode("open", "https://dev.test/"), recordedNode("delete", "https://dev.test/x"), end],
      [edge("start-1", "open"), edge("open", "delete"), edge("delete", "end-1")],
    );
    const first = step("browser-recording-1-1", "https://dev.test/a");
    const second = step("browser-recording-1-2", "https://dev.test/b");
    useBrowserRecordingStore.setState({ operation: "record-after", nodeId: "open", anchorId: "open", steps: [first] });

    mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    act(() => useBrowserRecordingStore.setState({ steps: [first, second] }));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));

    expect(canvas.nodes().map((node) => node.id)).toEqual(expect.arrayContaining(["open", "delete", first.stepId, second.stepId]));
    expect(canvas.edges().map((e) => [e.source, e.target])).toEqual(
      expect.arrayContaining([["start-1", "open"], ["open", first.stepId], [first.stepId, second.stepId], [second.stepId, "delete"], ["delete", "end-1"]]),
    );
    expect(canvas.edges()).toHaveLength(5);
  });

  it("after a reload, puts a record-after's first step after its step rather than after Start", async () => {
    const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target, type: "custom" });
    const canvas = createCanvas(
      [startNode, recordedNode("open", "https://dev.test/"), recordedNode("delete", "https://dev.test/x")],
      [edge("start-1", "open"), edge("open", "delete")],
    );
    const first = step("browser-recording-1-1", "https://dev.test/a");
    // After a reload the stored record-after anchor is its nodeId.
    useBrowserRecordingStore.setState({ operation: "record-after", nodeId: "open", anchorId: "open", steps: [first] });

    mountRecording(canvas);
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));

    expect(canvas.edges().map((e) => [e.source, e.target])).toEqual(
      expect.arrayContaining([["start-1", "open"], ["open", first.stepId], [first.stepId, "delete"]]),
    );
  });

  it("leaves another workflow's canvas alone", async () => {
    const recorded = step("browser-recording-1-1", "https://dev.test/");
    useBrowserRecordingStore.setState({ steps: [recorded] });
    const canvas = createCanvas([startNode]);
    renderHook(() =>
      useBrowserRecording({ ...canvas.params, workflowId: "other" }),
    );
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(useBrowserRecordingStore.getState().placedSteps).toEqual([]);
  });
});

describe("useBrowserRecording control", () => {
  beforeEach(() => {
    vi.mocked(browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(browser.onRecording).mockReturnValue(() => undefined);
    useBrowserRecordingStore.setState({
      phase: "idle",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [],
      placedSteps: [],
      picked: null,
      lastSeq: 0,
      appliedSeq: 0,
      placedSeq: 0,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: {},
    });
  });

  it("tells the toolbar that Stop is cancelling a replay, not ending a recording", () => {
    const canvas = createCanvas([startNode]);
    const { result } = mountRecording(canvas);
    act(() => useBrowserRecordingStore.setState({ phase: "replaying", operation: "rerecord", stopping: false }));
    expect(result.current.control).toMatchObject({ state: "replaying", stopping: false });

    act(() => useBrowserRecordingStore.setState({ stopping: true }));
    // The phase stays, so the toolbar still knows nothing was recorded.
    expect(result.current.control).toMatchObject({ state: "replaying", stopping: true, stepCount: 0 });
  });

  it("reads another workflow's recording as elsewhere, with none of its steps", () => {
    const canvas = createCanvas([startNode]);
    useBrowserRecordingStore.setState({ phase: "recording", workflowId: "other", steps: [step("browser-recording-1-1", "https://dev.test/")] });

    const { result } = mountRecording(canvas);

    expect(result.current.control).toMatchObject({ state: "elsewhere", stopping: false, stepCount: 0, disabled: false });
    // The other workflow's canvas places its steps, not this one.
    expect(canvas.setNodes).not.toHaveBeenCalled();
  });

  it("is disabled while a run is in progress or the canvas has no workflow yet", () => {
    const canvas = createCanvas([startNode]);
    const running = renderHook(() => useBrowserRecording({ ...canvas.params, isRunning: true }));
    expect(running.result.current.control.disabled).toBe(true);

    const unwired = renderHook(() => useBrowserRecording({ ...canvas.params, workflowId: undefined }));
    expect(unwired.result.current.control.disabled).toBe(true);
  });
});

function createFakeToast() {
  type ToastMessage = ReactNode | (() => ReactNode);
  type ToastEntry = { readonly id: string; readonly message: ToastMessage; readonly options: ExternalToast };
  type ActionEvent = Parameters<Action["onClick"]>[0];
  const visible = new Map<string, ToastEntry>();
  const dismissedIds = new Set<string>();
  const reusedDismissedIds = new Set<string>();
  let sequence = 0;
  const makeEvent = (): ActionEvent => {
    const object = { defaultPrevented: false, preventDefault() { object.defaultPrevented = true; } };
    return object as unknown as ActionEvent;
  };
  const isAction = (value: Action | ReactNode | undefined): value is Action =>
    typeof value === "object" && value !== null && !isValidElement(value) &&
    "onClick" in value && typeof value.onClick === "function";
  const warning = vi.fn((message: ToastMessage, options: ExternalToast = {}) => {
    const id = options.id === undefined ? `fake-toast-${++sequence}` : String(options.id);
    if (dismissedIds.has(id)) reusedDismissedIds.add(id);
    visible.set(id, { id, message, options });
    return id;
  });
  const dismiss = vi.fn((id?: string | number) => {
    if (id === undefined) {
      for (const key of visible.keys()) dismissedIds.add(key);
      visible.clear();
      return "";
    }
    const key = String(id);
    visible.delete(key);
    dismissedIds.add(key);
    return id;
  });
  const actionHandler = (id: string): ((event?: ActionEvent) => void) | null => {
    const entry = visible.get(id);
    if (entry === undefined) return null;
    const action = entry.options.action;
    if (!isAction(action)) return null;
    return (givenEvent?: ActionEvent) => {
      const mouseEvent = givenEvent ?? makeEvent();
      action.onClick(mouseEvent);
      if (!mouseEvent.defaultPrevented) visible.delete(id);
    };
  };
  const clickAction = (id: string): boolean => {
    const handler = actionHandler(id);
    if (handler === null) return false;
    handler();
    return true;
  };
  const cancelHandler = (id: string): (() => void) | null => {
    const entry = visible.get(id);
    if (entry === undefined) return null;
    const cancel = entry.options.cancel;
    if (isValidElement(cancel)) {
      const props = cancel.props as { readonly onClick?: () => void };
      return props.onClick ?? null;
    }
    if (!isAction(cancel)) return null;
    return () => {
      cancel.onClick(makeEvent());
      if (entry.options.dismissible !== false) visible.delete(id);
    };
  };
  const clickCancel = (id: string): boolean => {
    const handler = cancelHandler(id);
    if (handler === null) return false;
    handler();
    return true;
  };
  const tryClose = (id: string): boolean => {
    const entry = visible.get(id);
    if (entry === undefined) return false;
    if (entry.options.closeButton === false || entry.options.dismissible === false) return false;
    visible.delete(id);
    return true;
  };
  return {
    warning,
    dismiss,
    visible,
    visibleList: () => [...visible.values()],
    dismissedIds,
    reusedDismissedIds,
    actionHandler,
    clickAction,
    cancelHandler,
    clickCancel,
    tryClose,
  };
}

async function loadSliceD(options: { readonly realToast?: boolean } = {}) {
  // The reloaded hook takes the real sonner, spied on below, not this file's mock.
  // vitest 5.0 did that by itself after a reset; 5.1 keeps the mock.
  vi.doUnmock("sonner");
  vi.resetModules();
  const [client, storeModule, hookModule, pendingModule, tabModule, sonner] = await Promise.all([
    import("../utils/apiweaveClient"),
    import("../stores/BrowserRecordingStore"),
    import("./useBrowserRecording"),
    import("../stores/PendingEditsStore"),
    import("../stores/TabStore"),
    import("sonner"),
  ]);
  const actualSonner = await vi.importActual<typeof import("sonner")>("sonner");
  const restoreSpy = (value: unknown): void => {
    if (typeof value !== "function" || !("mockRestore" in value)) return;
    const mockRestore = (value as { readonly mockRestore?: unknown }).mockRestore;
    if (typeof mockRestore === "function") mockRestore.call(value);
  };
  restoreSpy(actualSonner.toast.warning);
  restoreSpy(actualSonner.toast.dismiss);
  const fakeToast = createFakeToast();
  if (options.realToast !== true) {
    vi.spyOn(actualSonner.toast, "warning").mockImplementation(fakeToast.warning);
    vi.spyOn(actualSonner.toast, "dismiss").mockImplementation(fakeToast.dismiss);
  }
  return {
    browser: client.browser,
    useBrowserRecordingStore: storeModule.useBrowserRecordingStore,
    useBrowserRecording: hookModule.useBrowserRecording,
    registerPendingEdits: pendingModule.registerPendingEdits,
    useTabStore: tabModule.default,
    toast: { ...sonner.toast, warning: fakeToast.warning, dismiss: fakeToast.dismiss },
    fakeToast,
    actualToast: actualSonner.toast,
    actualToaster: actualSonner.Toaster,
  };
}

const D_STATUS: BrowserRecordingStatus = { recordingId, workspaceId: "ws", workflowId: "wf", operation: "record", anchorId: "start-1" };

function savedWorkflow(rev: number): Workflow {
  return {
    workflowId: "wf",
    workspaceId: "ws",
    name: "Workflow",
    nodes: [],
    edges: [],
    variables: {},
    selectedEnvironmentId: null,
    tags: [],
    nodeTemplates: [],
    rev,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as Workflow;
}

const recorded = (stepId: string, url: string): RecordedBrowserStep => ({ stepId, config: { action: "navigate", url } });

const frameNode = (): CanvasNode => ({
  id: frameId,
  type: "group",
  position: { x: 0, y: 0 },
  width: 800,
  height: 300,
  data: { label: "Recording", config: {} },
});

const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target, type: "custom" });

function registeredClean(register: typeof import("../stores/PendingEditsStore").registerPendingEdits): () => void {
  return register("wf", { flush: async () => undefined, isUnsaved: () => false, save: async () => undefined });
}

describe("useBrowserRecording slice D", () => {
  it("D1: resumes unacked steps after reload, updates step 1 in place, places 2–3 in its frame, then acks once saved", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/latest");
    const second = recorded("browser-1-2", "https://dev.test/two");
    const third = recorded("browser-1-3", "https://dev.test/three");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: D_STATUS,
      active: true,
      lastSeq: 3,
      steps: [
        { seq: 1, step: first },
        { seq: 2, step: second },
        { seq: 3, step: third },
      ],
      acknowledgedStepIds: [],
    });
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    const cleanup = registeredClean(modules.registerPendingEdits);
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    const existing = recordedNode(first.stepId, "https://dev.test/old");
    const canvas = createCanvas(
      [frameNode(), startNode, existing],
      [edge(startNode.id, first.stepId)],
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() =>
      expect(canvas.nodes().find((node) => node.id === first.stepId)?.data.config).toEqual(first.config),
    );
    expect(canvas.nodes().filter((node) => node.id === first.stepId)).toHaveLength(1);
    expect(canvas.nodes().find((node) => node.id === second.stepId)).toMatchObject({
      parentId: frameId,
      data: { config: second.config },
    });
    expect(canvas.nodes().find((node) => node.id === third.stepId)).toMatchObject({
      parentId: frameId,
      data: { config: third.config },
    });
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 3 }),
    );
    await Promise.resolve();
    expect(modules.browser.ackRecording).toHaveBeenCalledTimes(1);
    hook.unmount();
    cleanup();
  });

  it("D2: a recording that ended while reloading goes idle, still places its steps, and acks them", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    const second = recorded("browser-1-2", "https://dev.test/two");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: D_STATUS,
      active: false,
      lastSeq: 2,
      steps: [
        { seq: 1, step: first },
        { seq: 2, step: second },
      ],
      acknowledgedStepIds: [],
    });
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    const cleanup = registeredClean(modules.registerPendingEdits);
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    const canvas = createCanvas([startNode]);
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.useBrowserRecordingStore.getState().phase).toBe("idle"));
    await vi.waitFor(() => {
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true);
      expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true);
    });
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 2 }),
    );
    cleanup();
  });

  it("D4: does not ack while the canvas has unsaved edits, then acks when a save moves the tab revision", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: D_STATUS,
      active: true,
      lastSeq: 1,
      steps: [{ seq: 1, step: first }],
      acknowledgedStepIds: [],
    });
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    let unsaved = true;
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => unsaved,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    const canvas = createCanvas([startNode]);
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    await Promise.resolve();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    unsaved = false;
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(2)));
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 1 }),
    );
    cleanup();
  });

  it("D4: does not ack while no canvas is registered, then acks once it is registered and saved", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: D_STATUS,
      active: true,
      lastSeq: 1,
      steps: [{ seq: 1, step: first }],
      acknowledgedStepIds: [],
    });
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    const canvas = createCanvas([startNode]);
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(2)));
    await Promise.resolve();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    const cleanup = registeredClean(modules.registerPendingEdits);
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(3)));
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 1 }),
    );
    cleanup();
  });

  it("D5: after a re-hydration, unacked steps are placed again and acked ones are left alone", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    const second = recorded("browser-1-2", "https://dev.test/two");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(modules.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: D_STATUS,
      active: true,
      lastSeq: 1,
      steps: [{ seq: 1, step: first }],
      acknowledgedStepIds: [],
    });
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    let unsaved = false;
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => unsaved,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) =>
        modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );

    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 1 }),
    );
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));

    unsaved = true;
    act(() => emit({ kind: "step", recordingId, workflowId: "wf", seq: 2, step: second }));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));

    // Load latest replaces the canvas with the saved snapshot (only the acked step 1).
    const serverStep = recordedNode(first.stepId, "https://dev.test/one");
    canvas.setGraph([frameNode(), startNode, serverStep], [edge(startNode.id, first.stepId)]);
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 1 });

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));
    expect(canvas.setNodes).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toBe(serverStep);
    expect(canvas.nodes().find((node) => node.id === second.stepId)?.data.config).toEqual(second.config);
    hook.unmount();
    cleanup();
  });

  it("D7: re-record after reload removes the replaced steps once, in the same edit as an unsaved first step", async () => {
    const modules = await loadSliceD();
    const rerecordStatus: BrowserRecordingStatus = {
      recordingId: "recording-2",
      workspaceId: "ws",
      workflowId: "wf",
      operation: "rerecord",
      nodeId: "delete",
      rerecordScope: {
        predecessorId: "open",
        replacedIds: ["delete", "confirm"],
        successorId: "end-1",
        frameId: "frame-recording-old",
        digest: digestConfigs([clickConfig("#delete"), clickConfig("#confirm")]),
      },
    };
    const first = { stepId: "browser-2-1", config: { action: "click" as const, locator: { kind: "css" as const, value: "#remove" } } };
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: rerecordStatus,
      active: true,
      lastSeq: 1,
      steps: [{ seq: 1, step: first }],
      acknowledgedStepIds: [],
    });
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => true,
      save: async () => undefined,
    });
    const oldFrame: CanvasNode = { id: "frame-recording-old", type: "group", position: { x: 0, y: 0 }, width: 1200, height: 300, data: { label: "Recording", config: {} } };
    const inOldFrame = (id: string, action: string): CanvasNode => ({
      id,
      type: "browser",
      position: { x: 0, y: 0 },
      parentId: "frame-recording-old",
      extent: "parent",
      data: { label: id, config: action === "navigate" ? { action, url: "https://dev.test/" } : { action, locator: { kind: "css", value: `#${id}` } } },
    });
    const endNode: CanvasNode = { id: "end-1", type: "end", position: { x: 0, y: 0 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [oldFrame, startNode, inOldFrame("open", "navigate"), inOldFrame("delete", "click"), inOldFrame("confirm", "click"), endNode],
      [edge(startNode.id, "open"), edge("open", "delete"), edge("delete", "confirm"), edge("confirm", "end-1")],
    );
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    expect(canvas.setNodes).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(false);
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toMatchObject({
      parentId: "frame-recording-old",
      data: { config: first.config },
    });
    expect(modules.toast.warning).not.toHaveBeenCalled();
    cleanup();
  });

  it("B1: does not count an announced lastSeq as placed or ack it, blocks claim, then places recovered steps in order and acks only after saved", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    const second = recorded("browser-1-2", "https://dev.test/two");
    const third = recorded("browser-1-3", "https://dev.test/three");
    const final = {
      stepId: "browser-1-4",
      config: { action: "needs-review" as const, reason: "delivery-unproven" as const },
    };
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(modules.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    let resolveInitial: (value: BrowserRecordingResume | null) => void = () => undefined;
    let resolveEnded: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(modules.browser.recordingStatus)
      .mockReturnValueOnce(new Promise((resolve) => (resolveInitial = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveEnded = resolve)));
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    vi.mocked(modules.browser.startRecording).mockResolvedValue(D_STATUS);
    let unsaved = false;
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => unsaved,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(2));
    const canvas = createCanvas(
      [
        frameNode(),
        startNode,
        recordedNode(first.stepId, "https://dev.test/one"),
        recordedNode(second.stepId, "https://dev.test/two"),
      ],
      [edge(startNode.id, first.stepId), edge(first.stepId, second.stepId)],
    );
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [first, second],
      placedSteps: [first, second],
      picked: null,
      lastSeq: 2,
      appliedSeq: 2,
      placedSeq: 2,
      ackedSeq: 2,
      acknowledgedStepIds: [first.stepId, second.stepId],
      resyncPending: false,
      stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
    });
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.browser.recordingStatus).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveInitial(null);
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(modules.browser.ackRecording).mockClear();
    vi.mocked(modules.browser.startRecording).mockClear();

    act(() => {
      emit({ kind: "ended", recordingId, workflowId: "wf", lastSeq: 4 });
    });
    await vi.waitFor(() => expect(modules.browser.recordingStatus).toHaveBeenCalledTimes(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState().placedSeq).toBe(2);

    const startAttempt = modules.useBrowserRecordingStore.getState().start(
      { workspaceId: "ws", workflowId: "wf", environmentId: null, startUrl: "https://dev.test/", anchorId: "start-1" },
      "Recording",
    );
    await Promise.resolve();
    expect(modules.browser.startRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      phase: "idle",
      workflowId: "wf",
      recordingId,
      steps: [first, second],
    });

    unsaved = true;
    await act(async () => {
      resolveEnded({
        status: D_STATUS,
        active: false,
        lastSeq: 4,
        steps: [
          { seq: 3, step: third },
          { seq: 4, step: final },
        ],
        acknowledgedStepIds: [],
      });
      await Promise.resolve();
    });
    await startAttempt;
    await vi.waitFor(() =>
      expect(modules.useBrowserRecordingStore.getState().steps.map((entry) => entry.stepId)).toEqual([
        first.stepId,
        second.stepId,
        third.stepId,
        final.stepId,
      ]),
    );
    await vi.waitFor(() =>
      expect(canvas.nodes().filter((node) => node.type === "browser").map((node) => node.id)).toEqual([
        first.stepId,
        second.stepId,
        third.stepId,
        final.stepId,
      ]),
    );
    expect(canvas.nodes().find((node) => node.id === final.stepId)?.data.config).toEqual(final.config);
    expect(modules.useBrowserRecordingStore.getState().placedSeq).toBe(4);
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    unsaved = false;
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(3)));
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 4 }),
    );
    await Promise.resolve();
    expect(modules.browser.ackRecording).toHaveBeenCalledTimes(1);
    hook.unmount();
    cleanup();
  });

  it("B1: re-places unconfirmed recovered steps after Load latest during recovery and still waits for save", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    const second = recorded("browser-1-2", "https://dev.test/two");
    const third = recorded("browser-1-3", "https://dev.test/three");
    const final = {
      stepId: "browser-1-4",
      config: { action: "needs-review" as const, reason: "delivery-unproven" as const },
    };
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(modules.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    let resolveInitial: (value: BrowserRecordingResume | null) => void = () => undefined;
    let resolveEnded: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(modules.browser.recordingStatus)
      .mockReturnValueOnce(new Promise((resolve) => (resolveInitial = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveEnded = resolve)));
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    let unsaved = false;
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => unsaved,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(2));
    const savedFirst = recordedNode(first.stepId, "https://dev.test/one");
    const savedSecond = recordedNode(second.stepId, "https://dev.test/two");
    const canvas = createCanvas(
      [frameNode(), startNode, savedFirst, savedSecond],
      [edge(startNode.id, first.stepId), edge(first.stepId, second.stepId)],
    );
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [first, second],
      placedSteps: [first, second],
      picked: null,
      lastSeq: 2,
      appliedSeq: 2,
      placedSeq: 2,
      ackedSeq: 2,
      acknowledgedStepIds: [first.stepId, second.stepId],
      resyncPending: false,
      stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
    });
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) =>
        modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );
    await vi.waitFor(() => expect(modules.browser.recordingStatus).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveInitial(null);
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      emit({ kind: "ended", recordingId, workflowId: "wf", lastSeq: 4 });
    });
    await vi.waitFor(() => expect(modules.browser.recordingStatus).toHaveBeenCalledTimes(2));

    // Load latest while the resync is still in flight: the canvas becomes the saved two steps.
    canvas.setGraph(
      [frameNode(), startNode, savedFirst, savedSecond],
      [edge(startNode.id, first.stepId), edge(first.stepId, second.stepId)],
    );
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 1 });
    expect(canvas.nodes().some((node) => node.id === third.stepId)).toBe(false);

    unsaved = true;
    await act(async () => {
      resolveEnded({
        status: D_STATUS,
        active: false,
        lastSeq: 4,
        steps: [
          { seq: 3, step: third },
          { seq: 4, step: final },
        ],
        acknowledgedStepIds: [],
      });
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(canvas.nodes().filter((node) => node.type === "browser").map((node) => node.id)).toEqual([
        first.stepId,
        second.stepId,
        third.stepId,
        final.stepId,
      ]),
    );
    expect(modules.useBrowserRecordingStore.getState().placedSeq).toBe(4);
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    // Load latest again after the recovered steps were placed but still unsaved.
    canvas.setGraph(
      [frameNode(), startNode, savedFirst, savedSecond],
      [edge(startNode.id, first.stepId), edge(first.stepId, second.stepId)],
    );
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 2 });
    await vi.waitFor(() =>
      expect(canvas.nodes().filter((node) => node.type === "browser").map((node) => node.id)).toEqual([
        first.stepId,
        second.stepId,
        third.stepId,
        final.stepId,
      ]),
    );
    expect(modules.useBrowserRecordingStore.getState().placedSeq).toBe(4);
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    unsaved = false;
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(3)));
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 4 }),
    );
    hook.unmount();
    cleanup();
  });

  it("B1: does not ack before the canvas is hydrated", async () => {
    const modules = await loadSliceD();
    const first = recorded("browser-1-1", "https://dev.test/one");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => false,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    modules.useBrowserRecordingStore.setState({
      phase: "idle",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [first],
      placedSteps: [first],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 1,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: { [first.stepId]: 1 },
    });
    const canvas = createCanvas(
      [frameNode(), startNode, recordedNode(first.stepId, "https://dev.test/one")],
      [edge(startNode.id, first.stepId)],
    );
    const hook = renderHook(
      ({ isHydrated }: { isHydrated: boolean }) =>
        modules.useBrowserRecording({ ...canvas.params, isHydrated }),
      { initialProps: { isHydrated: false } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    hook.rerender({ isHydrated: true });
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({ recordingId, seq: 1 }),
    );
    hook.unmount();
    cleanup();
  });

  it("discard: after discard a remount places and acks nothing", async () => {
    const modules = await loadSliceD();
    const old = recorded("browser-1-1", "https://dev.test/old");
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    vi.mocked(modules.browser.discardRecording).mockResolvedValue(undefined);
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => false,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [old],
      placedSteps: [old],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 1,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: { [old.stepId]: 1 },
    });

    await modules.useBrowserRecordingStore.getState().discardFor("ws", "wf");
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      steps: [],
      lastSeq: 0,
      ackedSeq: 0,
    });

    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await act(async () => {
      await Promise.resolve();
    });
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D7: re-record after reload removes nothing when the first step was already saved", async () => {
    const modules = await loadSliceD();
    const rerecordStatus: BrowserRecordingStatus = {
      recordingId: "recording-2",
      workspaceId: "ws",
      workflowId: "wf",
      operation: "rerecord",
      nodeId: "delete",
      rerecordScope: {
        predecessorId: "open",
        replacedIds: ["delete", "confirm"],
        successorId: "end-1",
        frameId: "frame-recording-old",
        digest: digestConfigs([clickConfig("#delete"), clickConfig("#confirm")]),
      },
    };
    const firstStep = { stepId: "browser-2-1", config: { action: "click" as const, locator: { kind: "css" as const, value: "#remove" } } };
    const second = { stepId: "browser-2-2", config: { action: "click" as const, locator: { kind: "css" as const, value: "#confirm" } } };
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: rerecordStatus,
      active: true,
      lastSeq: 2,
      steps: [{ seq: 2, step: second }],
      acknowledgedStepIds: [firstStep.stepId],
    });
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => true,
      save: async () => undefined,
    });
    const oldFrame: CanvasNode = { id: "frame-recording-old", type: "group", position: { x: 0, y: 0 }, width: 1200, height: 300, data: { label: "Recording", config: {} } };
    const savedFirst: CanvasNode = {
      id: firstStep.stepId,
      type: "browser",
      position: { x: 28, y: 64 },
      parentId: "frame-recording-old",
      extent: "parent",
      data: { label: "Click remove", config: firstStep.config },
    };
    const open: CanvasNode = {
      id: "open",
      type: "browser",
      position: { x: 28, y: 64 },
      parentId: "frame-recording-old",
      extent: "parent",
      data: { label: "Navigate", config: { action: "navigate", url: "https://dev.test/" } },
    };
    const endNode: CanvasNode = { id: "end-1", type: "end", position: { x: 0, y: 0 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [oldFrame, startNode, open, savedFirst, endNode],
      [edge(startNode.id, "open"), edge("open", firstStep.stepId), edge(firstStep.stepId, "end-1")],
    );
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));
    expect(canvas.setNodes).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().find((node) => node.id === firstStep.stepId)).toBe(savedFirst);
    expect(canvas.nodes().find((node) => node.id === second.stepId)).toMatchObject({
      parentId: "frame-recording-old",
      data: { config: second.config },
    });
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    cleanup();
  });
});

describe("useBrowserRecording placement correction D8-D13", () => {
  const PLACEMENT_RECORDING_ID = "recording-2";
  const PLACEMENT_FRAME_ID = "frame-recording-2";
  const OLD_FRAME_ID = "frame-recording-old";
  const PLACEMENT_CONFLICT_WARNING =
    "The workflow changed while recording, so the new steps were not placed. Restore the workflow this recording needs and retry, or discard the recording.";
  const ANCHOR_MISSING_WARNING = "Select a step or add a Start node before recording.";

  const placementBrowser = (id: string, config: Record<string, unknown>, parentId = OLD_FRAME_ID, extra: Partial<CanvasNode> = {}): CanvasNode => ({
    id,
    type: "browser",
    position: { x: 28, y: 64 },
    ...(parentId === "" ? {} : { parentId, extent: "parent" as const }),
    data: { label: id, config },
    ...extra,
  });
  const placementFrame = (id = OLD_FRAME_ID): CanvasNode => ({
    id,
    type: "group",
    position: { x: 0, y: 300 },
    width: 1200,
    height: 300,
    data: { label: "Recording", config: {} },
  });
  const placementEdge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target, type: "custom" });
  const recordedClick = (stepId: string, value: string): RecordedBrowserStep => ({
    stepId,
    config: { action: "click", locator: { kind: "css", value } },
  });
  const recordedNavigate = (stepId: string, url: string): RecordedBrowserStep => ({
    stepId,
    config: { action: "navigate", url },
  });

  const replacementScope = () => ({
    predecessorId: "open",
    replacedIds: ["delete", "confirm"],
    successorId: "end-1",
    frameId: OLD_FRAME_ID,
    digest: digestConfigs([clickConfig("#delete"), clickConfig("#confirm")]),
  });

  const originalRerecordGraph = (): { nodes: CanvasNode[]; edges: CanvasEdge[] } => {
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 400 }, data: { label: "End", config: {} } };
    return {
      nodes: [
        placementFrame(),
        startNode,
        placementBrowser("open", navigateConfig("https://dev.test/")),
        placementBrowser("delete", clickConfig("#delete"), OLD_FRAME_ID, { position: { x: 348, y: 64 } }),
        placementBrowser("confirm", clickConfig("#confirm"), OLD_FRAME_ID, { position: { x: 668, y: 64 } }),
        end,
      ],
      edges: [
        placementEdge("start-1", "open"),
        placementEdge("open", "delete"),
        placementEdge("delete", "confirm"),
        placementEdge("confirm", "end-1"),
      ],
    };
  };

  const quietBrowser = (modules: Awaited<ReturnType<typeof loadSliceD>>): void => {
    vi.mocked(modules.browser.onRecording).mockReturnValue(() => undefined);
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(modules.browser.ackRecording).mockResolvedValue(undefined);
    vi.mocked(modules.browser.discardRecording).mockResolvedValue(undefined);
    vi.mocked(modules.browser.startRecording).mockResolvedValue({
      recordingId: PLACEMENT_RECORDING_ID,
      workspaceId: "ws",
      workflowId: "wf",
      operation: "record",
      anchorId: "start-1",
    });
    modules.fakeToast.warning.mockClear();
  };

  const holdPlacementUnsaved = (modules: Awaited<ReturnType<typeof loadSliceD>>): () => void => {
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    return modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => true,
      save: async () => undefined,
    });
  };

  const rerecordState = (
    first: RecordedBrowserStep,
    overrides: Readonly<Record<string, unknown>> = {},
  ) => ({
    phase: "recording" as const,
    stopping: false,
    operation: "rerecord" as const,
    workspaceId: "ws",
    workflowId: "wf",
    nodeId: "delete",
    recordingId: PLACEMENT_RECORDING_ID,
    anchorId: null,
    frameId: null,
    frameLabel: "Re-recorded",
    rerecordScope: replacementScope(),
    steps: [first],
    placedSteps: [] as RecordedBrowserStep[],
    picked: null,
    lastSeq: 1,
    appliedSeq: 1,
    placedSeq: 0,
    ackedSeq: 0,
    acknowledgedStepIds: [] as string[],
    resyncPending: false,
    stepSeqById: { [first.stepId]: 1 } as Record<string, number>,
    ...overrides,
  });

  const anchorConflictState = (
    steps: readonly RecordedBrowserStep[],
    overrides: Readonly<Record<string, unknown>> = {},
  ) => ({
    phase: "recording" as const,
    stopping: false,
    operation: "record" as const,
    workspaceId: "ws",
    workflowId: "wf",
    nodeId: null,
    recordingId: PLACEMENT_RECORDING_ID,
    anchorId: "gone",
    frameId: null,
    frameLabel: "Recording",
    rerecordScope: null,
    steps,
    placedSteps: [] as RecordedBrowserStep[],
    picked: null,
    lastSeq: steps.length,
    appliedSeq: steps.length,
    placedSeq: 0,
    ackedSeq: 0,
    acknowledgedStepIds: [] as string[],
    resyncPending: false,
    stepSeqById: Object.fromEntries(steps.map((entry, index) => [entry.stepId, index + 1])) as Record<string, number>,
    ...overrides,
  });

  const ordinaryRecordingState = (
    steps: readonly RecordedBrowserStep[],
    overrides: Readonly<Record<string, unknown>> = {},
  ) => anchorConflictState(steps, { anchorId: "start-1", ...overrides });

  const edgePairs = (edges: readonly CanvasEdge[]): string[] => edges.map((item) => `${item.source}->${item.target}`).sort();

  it("D8: restores an unsaved re-record after Load latest, repeats reset, replaces once in one edit with correct edges/frame and no premature ack", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const original = originalRerecordGraph();
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const canvas = createCanvas(original.nodes, original.edges);
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) => modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );

    const expectReplacement = () => {
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
      expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(false);
      expect(canvas.nodes().filter((node) => node.id === first.stepId)).toHaveLength(1);
      expect(canvas.nodes().find((node) => node.id === first.stepId)).toMatchObject({
        parentId: OLD_FRAME_ID,
        data: { config: first.config },
      });
      expect(canvas.nodes().find((node) => node.id === OLD_FRAME_ID)?.type).toBe("group");
      expect(edgePairs(canvas.edges())).toEqual(
        [`start-1->open`, `open->${first.stepId}`, `${first.stepId}->end-1`].sort(),
      );
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        anchorId: "open",
        frameId: OLD_FRAME_ID,
        placedSteps: [first],
      });
    };

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expectReplacement();

    canvas.setGraph(original.nodes, original.edges);
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 1 });
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expectReplacement();

    canvas.setGraph(original.nodes, original.edges);
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 2 });
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expectReplacement();
    expect(modules.toast.warning).not.toHaveBeenCalled();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({ placedSeq: 1, ackedSeq: 0 });
    hook.unmount();
    cleanup();
  });

  it("D9: a partially saved first step survives reset with edits, keeps its frame, and appends the second step", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const second = recordedNavigate("browser-2-2", "https://dev.test/next");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 400 }, data: { label: "End", config: {} } };
    const editedFirst: CanvasNode = {
      ...placementBrowser(first.stepId, first.config, OLD_FRAME_ID, { position: { x: 348, y: 64 } }),
      data: { label: "My renamed step", config: first.config },
      selected: true,
    };
    const savedNodes = [placementFrame(), startNode, placementBrowser("open", navigateConfig("https://dev.test/")), editedFirst, end];
    const savedEdges = [
      placementEdge("start-1", "open"),
      placementEdge("open", first.stepId),
      placementEdge(first.stepId, "end-1"),
    ];
    modules.useBrowserRecordingStore.setState(
      rerecordState(first, {
        anchorId: "open",
        frameId: OLD_FRAME_ID,
        acknowledgedStepIds: [first.stepId],
        placedSteps: [first],
        placedSeq: 1,
        ackedSeq: 1,
      }),
    );
    const canvas = createCanvas(savedNodes, savedEdges);
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) => modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();

    // Reset clears the derived re-record anchor/frame, drops nothing acknowledged, and keeps the user's edit.
    canvas.setGraph(savedNodes, savedEdges);
    hook.rerender({ resetKey: 1 });
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toBe(editedFirst);
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({ anchorId: null, frameId: null });

    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: [first, second],
        lastSeq: 2,
        appliedSeq: 2,
        stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
      }),
    );
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toBe(editedFirst);
    expect(canvas.nodes().find((node) => node.id === second.stepId)).toMatchObject({
      parentId: OLD_FRAME_ID,
      data: { config: second.config },
    });
    expect(canvas.nodes().filter((node) => node.type === "group")).toHaveLength(1);
    expect(edgePairs(canvas.edges())).toEqual(
      [`start-1->open`, `open->${first.stepId}`, `${first.stepId}->${second.stepId}`, `${second.stepId}->end-1`].sort(),
    );
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      anchorId: "open",
      frameId: OLD_FRAME_ID,
      placedSteps: [first, second],
    });
    expect(modules.toast.warning).not.toHaveBeenCalled();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D9: updates a newer config for the first step and puts the third step after the true tail, not the updated step", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const firstOld = recordedClick("browser-2-1", "#first");
    const firstNew = recordedClick("browser-2-1", "#first-updated");
    const second = recordedClick("browser-2-2", "#second");
    const third = recordedClick("browser-2-3", "#third");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 400 }, data: { label: "End", config: {} } };
    const firstNode = placementBrowser(firstOld.stepId, firstOld.config);
    const secondNode = placementBrowser(second.stepId, second.config, OLD_FRAME_ID, { position: { x: 348, y: 64 } });
    const graphNodes = [
      placementFrame(),
      startNode,
      placementBrowser("open", navigateConfig("https://dev.test/")),
      firstNode,
      secondNode,
      end,
    ];
    const graphEdges = [
      placementEdge("start-1", "open"),
      placementEdge("open", firstOld.stepId),
      placementEdge(firstOld.stepId, second.stepId),
      placementEdge(second.stepId, "end-1"),
    ];
    modules.useBrowserRecordingStore.setState(
      rerecordState(firstNew, {
        anchorId: "open",
        frameId: OLD_FRAME_ID,
        acknowledgedStepIds: [firstOld.stepId, second.stepId],
        steps: [firstNew, second, third],
        placedSteps: [firstOld, second],
        placedSeq: 2,
        ackedSeq: 2,
        lastSeq: 3,
        appliedSeq: 3,
        stepSeqById: { [firstOld.stepId]: 1, [second.stepId]: 2, [third.stepId]: 3 },
      }),
    );
    const canvas = createCanvas(graphNodes, graphEdges);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().filter((node) => node.id === firstOld.stepId)).toHaveLength(1);
    expect(canvas.nodes().find((node) => node.id === firstOld.stepId)?.data.config).toEqual(firstNew.config);
    expect(canvas.nodes().find((node) => node.id === second.stepId)?.data.config).toEqual(second.config);
    expect(canvas.nodes().find((node) => node.id === third.stepId)).toMatchObject({
      parentId: OLD_FRAME_ID,
      data: { config: third.config },
    });
    expect(edgePairs(canvas.edges())).toEqual(
      [
        `start-1->open`,
        `open->${firstOld.stepId}`,
        `${firstOld.stepId}->${second.stepId}`,
        `${second.stepId}->${third.stepId}`,
        `${third.stepId}->end-1`,
      ].sort(),
    );
    expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([firstNew, second, third]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D9: cold recovery of coalesced A3 B4 acknowledges only seq4 after complete placement and a successful save", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/a3");
    const second = recordedNavigate("browser-2-2", "https://dev.test/b4");
    let unsaved = true;
    const cleanup = modules.registerPendingEdits("wf", {
      flush: async () => undefined,
      isUnsaved: () => unsaved,
      save: async () => undefined,
    });
    modules.useTabStore.getState().openTab(savedWorkflow(1));
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: {
        recordingId: PLACEMENT_RECORDING_ID,
        workspaceId: "ws",
        workflowId: "wf",
        operation: "record",
        anchorId: "start-1",
      },
      active: false,
      lastSeq: 4,
      steps: [
        { seq: 3, step: first },
        { seq: 4, step: second },
      ],
      acknowledgedStepIds: [],
    });
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(true));
    expect(canvas.nodes().filter((node) => node.type === "browser").map((node) => node.id)).toEqual([
      first.stepId,
      second.stepId,
    ]);
    expect(edgePairs(canvas.edges())).toEqual(
      [
        `start-1->${first.stepId}`,
        `${first.stepId}->${second.stepId}`,
        `${second.stepId}->end-${first.stepId}`,
      ].sort(),
    );
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      placedSeq: 4,
      ackedSeq: 0,
    });
    await Promise.resolve();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();

    unsaved = false;
    act(() => modules.useTabStore.getState().updateTabWorkflow("wf", savedWorkflow(2)));
    await vi.waitFor(() =>
      expect(modules.browser.ackRecording).toHaveBeenCalledWith({
        recordingId: PLACEMENT_RECORDING_ID,
        seq: 4,
      }),
    );
    expect(modules.browser.ackRecording).toHaveBeenCalledTimes(1);
    hook.unmount();
    cleanup();
  });

  it("D10: records the exact selected non-frame anchor once in the start request and calls start(request, frameLabel)", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const selected: CanvasNode = {
      id: "sel-1",
      type: "http-request",
      position: { x: 300, y: 100 },
      selected: true,
      data: { label: "Fetch", config: {} },
    };
    const canvas = createCanvas([startNode, selected]);
    const startSpy = vi.spyOn(modules.useBrowserRecordingStore.getState(), "start").mockResolvedValue(undefined);
    const { result } = renderHook(() => modules.useBrowserRecording(canvas.params));

    await act(async () => {
      result.current.dialog.onStart("https://dev.test/start");
    });

    expect(startSpy).toHaveBeenCalledTimes(1);
    const call = startSpy.mock.calls[0];
    expect(call).toHaveLength(2);
    expect(call?.[0]).toEqual({
      workspaceId: "ws",
      workflowId: "wf",
      environmentId: null,
      startUrl: "https://dev.test/start",
      anchorId: "sel-1",
    });
    expect(call?.[1]).toMatch(/^Recording /);
  });

  it("D10: saves before starting and does not start when the save fails", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const canvas = createCanvas([startNode]);
    const save = vi.fn(async () => false);
    canvas.params.saveWorkflowRef.current = save;
    const startSpy = vi.spyOn(modules.useBrowserRecordingStore.getState(), "start").mockResolvedValue(undefined);
    const { result } = renderHook(() => modules.useBrowserRecording(canvas.params));

    await act(async () => {
      result.current.dialog.onStart("https://dev.test/start");
    });

    expect(save).toHaveBeenCalledWith(false);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it("D10: falls back to the actual Start for empty, frame-only and multiple selections, and refuses when Start is missing", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const first = {
      id: "first",
      type: "browser",
      position: { x: 100, y: 100 },
      selected: true,
      data: { label: "First", config: {} },
    } satisfies CanvasNode;
    const second = {
      id: "second",
      type: "browser",
      position: { x: 200, y: 100 },
      selected: true,
      data: { label: "Second", config: {} },
    } satisfies CanvasNode;
    const frame: CanvasNode = {
      id: "group-user",
      type: "group",
      position: { x: 0, y: 0 },
      selected: true,
      data: { label: "Group", config: {} },
    };
    const canvas = createCanvas([startNode, first, second, frame]);
    const startSpy = vi.spyOn(modules.useBrowserRecordingStore.getState(), "start").mockResolvedValue(undefined);
    const { result } = renderHook(() => modules.useBrowserRecording(canvas.params));

    await act(async () => {
      result.current.dialog.onStart("https://dev.test/empty");
    });
    canvas.setGraph([
      startNode,
      { ...first, selected: false },
      { ...second, selected: false },
      frame,
    ]);
    await act(async () => {
      result.current.dialog.onStart("https://dev.test/frame-only");
    });
    canvas.setGraph([startNode, first, second]);
    await act(async () => {
      result.current.dialog.onStart("https://dev.test/multiple");
    });

    expect(startSpy).toHaveBeenCalledTimes(3);
    expect(startSpy.mock.calls.map((call) => call[0]?.anchorId)).toEqual(["start-1", "start-1", "start-1"]);

    startSpy.mockClear();
    canvas.setGraph([frame, { ...second, id: "lonely", selected: false, type: "http-request" }]);
    await act(async () => {
      result.current.dialog.onStart("https://dev.test/missing");
    });
    expect(startSpy).not.toHaveBeenCalled();
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    expect(modules.toast.warning).toHaveBeenCalledWith(ANCHOR_MISSING_WARNING);
  });

  it("D10: after reload or quit before save an ordinary recording keeps its stored anchor even when the selection changed", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/next");
    const other: CanvasNode = {
      id: "other",
      type: "http-request",
      position: { x: 200, y: 100 },
      selected: true,
      data: { label: "Other", config: {} },
    };
    const sel: CanvasNode = {
      id: "sel",
      type: "http-request",
      position: { x: 400, y: 100 },
      data: { label: "Selected earlier", config: {} },
    };
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 700, y: 100 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [startNode, other, sel, end],
      [placementEdge("start-1", "other"), placementEdge("other", "sel"), placementEdge("sel", "end-1")],
    );
    vi.mocked(modules.browser.recordingStatus).mockResolvedValue({
      status: {
        recordingId: PLACEMENT_RECORDING_ID,
        workspaceId: "ws",
        workflowId: "wf",
        operation: "record",
        anchorId: "sel",
      },
      active: true,
      lastSeq: 1,
      steps: [{ seq: 1, step: first }],
      acknowledgedStepIds: [],
    });
    renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toMatchObject({
      parentId: PLACEMENT_FRAME_ID,
      data: { config: first.config },
    });
    expect(edgePairs(canvas.edges())).toEqual(
      [`start-1->other`, `other->sel`, `sel->${first.stepId}`, `${first.stepId}->end-1`].sort(),
    );
    expect(modules.toast.warning).not.toHaveBeenCalled();
    cleanup();
  });

  it("D11: refuses a missing ordinary anchor without guessing Start and warns once per conflict while retaining pending steps", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId: PLACEMENT_RECORDING_ID,
      anchorId: "gone",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [first],
      placedSteps: [],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 0,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: { [first.stepId]: 1 },
    });
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
    expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      steps: [first],
      placedSteps: [],
      placedSeq: 0,
      ackedSeq: 0,
    });

    act(() => modules.useBrowserRecordingStore.setState({ lastSeq: 2 }));
    await vi.waitFor(() => expect(modules.useBrowserRecordingStore.getState().lastSeq).toBe(2));
    await Promise.resolve();
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D11: refuses missing and invalid record-after targets without changing the graph", async () => {
    for (const variant of ["missing", "invalid"] as const) {
      const modules = await loadSliceD();
      quietBrowser(modules);
      const cleanup = holdPlacementUnsaved(modules);
      const first = recordedNavigate("browser-2-1", "https://dev.test/after");
      const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
      const end: CanvasNode = { id: "end-1", type: "end", position: { x: 800, y: 100 }, data: { label: "End", config: {} } };
      const nodes =
        variant === "missing"
          ? [startNode, open, end]
          : [startNode, open, placementBrowser("left", navigateConfig("https://dev.test/l"), ""), placementBrowser("right", navigateConfig("https://dev.test/r"), ""), end];
      const edges =
        variant === "missing"
          ? [placementEdge("start-1", "open"), placementEdge("open", "end-1")]
          : [
              placementEdge("start-1", "open"),
              placementEdge("open", "left"),
              placementEdge("open", "right"),
              placementEdge("left", "end-1"),
            ];
      const target = variant === "missing" ? "gone" : "open";
      modules.useBrowserRecordingStore.setState({
        phase: "recording",
        stopping: false,
        operation: "record-after",
        workspaceId: "ws",
        workflowId: "wf",
        nodeId: target,
        recordingId: PLACEMENT_RECORDING_ID,
        anchorId: target,
        frameId: null,
        frameLabel: "Recording",
        rerecordScope: null,
        steps: [first],
        placedSteps: [],
        picked: null,
        lastSeq: 1,
        appliedSeq: 1,
        placedSeq: 0,
        ackedSeq: 0,
        acknowledgedStepIds: [],
        resyncPending: false,
        stepSeqById: { [first.stepId]: 1 },
      });
      const canvas = createCanvas(nodes, edges);
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
      expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        steps: [first],
        placedSteps: [],
        placedSeq: 0,
        ackedSeq: 0,
      });
      hook.unmount();
      cleanup();
    }
  });

  it("D11: refuses a re-record whose original chain changed in topology or config, leaving it and pending untouched", async () => {
    for (const variant of ["config", "topology"] as const) {
      const modules = await loadSliceD();
      quietBrowser(modules);
      const cleanup = holdPlacementUnsaved(modules);
      const first = recordedClick("browser-2-1", "#new");
      const original = originalRerecordGraph();
      let changed = original;
      if (variant === "config") {
        changed = {
          nodes: original.nodes.map((node) =>
            node.id === "delete" ? { ...node, data: { ...node.data, config: clickConfig("#delete-edited") } } : node,
          ),
          edges: original.edges,
        };
      } else {
        const extra = placementBrowser("extra", clickConfig("#extra"), OLD_FRAME_ID, { position: { x: 988, y: 64 } });
        changed = {
          nodes: [...original.nodes, extra],
          edges: original.edges.filter((item) => item.target !== "end-1").concat(placementEdge("extra", "end-1"), placementEdge("confirm", "extra")),
        };
      }
      modules.useBrowserRecordingStore.setState(rerecordState(first));
      const canvas = createCanvas(changed.nodes, changed.edges);
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
      expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        steps: [first],
        placedSteps: [],
        placedSeq: 0,
      });
      expect(modules.browser.ackRecording).not.toHaveBeenCalled();
      hook.unmount();
      cleanup();
    }
  });

  it("D11: refuses a re-record when both the original chain and a saved replacement are present", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#new");
    const second = recordedNavigate("browser-2-2", "https://dev.test/next");
    const original = originalRerecordGraph();
    const replacementNode = placementBrowser(first.stepId, first.config);
    modules.useBrowserRecordingStore.setState(
      rerecordState(first, {
        steps: [first, second],
        placedSteps: [first],
        acknowledgedStepIds: [first.stepId],
        lastSeq: 2,
        appliedSeq: 2,
        placedSeq: 1,
        ackedSeq: 1,
        stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
      }),
    );
    const canvas = createCanvas([...original.nodes, replacementNode], original.edges);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
    expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === replacementNode.id)).toBe(true);
    expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(false);
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D11: ignores unrelated step-prefix nodes and refuses to guess an anchor or a missing re-record target", async () => {
    for (const variant of ["ordinary", "rerecord"] as const) {
      const modules = await loadSliceD();
      quietBrowser(modules);
      const cleanup = holdPlacementUnsaved(modules);
      const first = recordedNavigate("browser-2-1", "https://dev.test/new");
      const unrelated = placementBrowser("browser-2-9", navigateConfig("https://dev.test/unrelated"), "");
      const nodes =
        variant === "ordinary"
          ? [startNode, unrelated]
          : [placementFrame(), startNode, placementBrowser("open", navigateConfig("https://dev.test/"), ""), unrelated];
      const edges =
        variant === "ordinary"
          ? [placementEdge("start-1", "browser-2-9")]
          : [placementEdge("start-1", "open"), placementEdge("open", "browser-2-9")];
      const state =
        variant === "ordinary"
          ? {
              phase: "recording" as const,
              stopping: false,
              operation: "record" as const,
              workspaceId: "ws",
              workflowId: "wf",
              nodeId: null,
              recordingId: PLACEMENT_RECORDING_ID,
              anchorId: null,
              frameId: null,
              frameLabel: "Recording",
              rerecordScope: null,
              steps: [first],
              placedSteps: [],
              picked: null,
              lastSeq: 1,
              appliedSeq: 1,
              placedSeq: 0,
              ackedSeq: 0,
              acknowledgedStepIds: [],
              resyncPending: false,
              stepSeqById: { [first.stepId]: 1 },
            }
          : rerecordState(first, { rerecordScope: replacementScope() });
      modules.useBrowserRecordingStore.setState(state);
      const canvas = createCanvas(nodes, edges);
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
      expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(canvas.nodes().some((node) => node.id === "browser-2-9")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
      expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([]);
      expect(modules.browser.ackRecording).not.toHaveBeenCalled();
      hook.unmount();
      cleanup();
    }
  });

  it("D11: failed Retries keep both controls, Retry after repair places and dismisses, and stale Discard is inert", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    expect(entry.message).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(entry.options.dismissible).toBe(false);
    expect(entry.options.closeButton).toBe(false);
    expect(modules.fakeToast.tryClose(entry.id)).toBe(false);
    expect(modules.fakeToast.visibleList()).toHaveLength(1);

    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        expect(modules.fakeToast.clickAction(entry.id)).toBe(true);
        await Promise.resolve();
      });
      expect(modules.fakeToast.visibleList()).toHaveLength(1);
      expect(modules.fakeToast.visible.get(entry.id)).toBeDefined();
      expect(modules.toast.warning).toHaveBeenCalledTimes(1);
      expect(canvas.setNodes).not.toHaveBeenCalled();
    }
    const staleCancel = modules.fakeToast.cancelHandler(entry.id);
    expect(staleCancel).not.toBeNull();

    const restoredAnchor: CanvasNode = {
      id: "gone",
      type: "http-request",
      position: { x: 200, y: 100 },
      data: { label: "Anchor", config: {} },
    };
    canvas.setGraph([startNode, restoredAnchor]);
    await act(async () => {
      modules.fakeToast.clickAction(entry.id);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    expect(modules.fakeToast.reusedDismissedIds.size).toBe(0);
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toMatchObject({
      parentId: PLACEMENT_FRAME_ID,
      data: { config: first.config },
    });
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);

    act(() => staleCancel?.());
    await Promise.resolve();
    expect(modules.browser.discardRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      phase: "recording",
      workflowId: "wf",
      recordingId: PLACEMENT_RECORDING_ID,
    });
    hook.unmount();
    cleanup();
  });

  it("D11: after a failed Retry, Discard remains available and clears the recording and toast", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");

    await act(async () => {
      modules.fakeToast.clickAction(entry.id);
      await Promise.resolve();
    });
    expect(modules.fakeToast.visibleList()).toHaveLength(1);
    expect(modules.fakeToast.cancelHandler(entry.id)).not.toBeNull();

    await act(async () => {
      expect(modules.fakeToast.clickCancel(entry.id)).toBe(true);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    await vi.waitFor(() =>
      expect(modules.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" }),
    );
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
      placedSteps: [],
    });
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    expect(modules.fakeToast.reusedDismissedIds.size).toBe(0);
    hook.unmount();
    cleanup();
  });

  it("D12: preserves an unrelated edit and both originals on Undo, remount and duplicate delivery without destructive replay", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const second = recordedNavigate("browser-2-2", "https://dev.test/later");
    const original = originalRerecordGraph();
    const side: CanvasNode = {
      id: "side-note",
      type: "http-request",
      position: { x: 40, y: 40 },
      data: { label: "My side note", config: { method: "GET", url: "https://dev.test/side" } },
    };
    const originalNodes = [...original.nodes, side];
    const originalEdges = [...original.edges, placementEdge("start-1", "side-note")];
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const canvas = createCanvas(originalNodes, originalEdges);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.nodes().find((node) => node.id === side.id)).toBe(side);
    expect(canvas.edges().some((item) => item.source === "start-1" && item.target === "side-note")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(false);
    expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true);

    // One Undo puts both replaced steps back and takes the replacement out.
    canvas.setGraph(originalNodes, originalEdges);
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    hook.rerender({ resetKey: 0 });
    await Promise.resolve();
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(edgePairs(canvas.edges())).toEqual([
      "confirm->end-1",
      "delete->confirm",
      "open->delete",
      "start-1->open",
      "start-1->side-note",
    ]);

    // Remounting and re-delivering the same step do not reapply the replacement.
    hook.unmount();
    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    const remounted = renderHook(() => modules.useBrowserRecording(canvas.params));
    await Promise.resolve();
    act(() => modules.useBrowserRecordingStore.setState({ steps: [first] }));
    await Promise.resolve();
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.toast.warning).not.toHaveBeenCalled();

    // A later recorded step cannot turn the intentional Undo into a destructive replay either.
    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: [first, second],
        lastSeq: 2,
        appliedSeq: 2,
        stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
      }),
    );
    await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
    expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
    expect(canvas.nodes().find((node) => node.id === side.id)).toBe(side);
    expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
    expect(canvas.nodes().some((node) => node.id === second.stepId)).toBe(false);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([first]);
    remounted.unmount();
    cleanup();
  });

  it("D12: never resurrects an acknowledged step the user deleted, and connects the next new step after the anchor", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const deleted = recordedNavigate("browser-2-1", "https://dev.test/deleted");
    const laterUpdate = recordedNavigate("browser-2-1", "https://dev.test/deleted-newer");
    const next = recordedNavigate("browser-2-2", "https://dev.test/next");
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId: PLACEMENT_RECORDING_ID,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [laterUpdate],
      placedSteps: [],
      picked: null,
      lastSeq: 2,
      appliedSeq: 2,
      placedSeq: 0,
      ackedSeq: 1,
      acknowledgedStepIds: [deleted.stepId],
      resyncPending: false,
      stepSeqById: { [deleted.stepId]: 2 },
    });
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() =>
      expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([laterUpdate]),
    );
    expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.toast.warning).not.toHaveBeenCalled();

    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: [laterUpdate, next],
        lastSeq: 3,
        appliedSeq: 3,
        stepSeqById: { [deleted.stepId]: 2, [next.stepId]: 3 },
      }),
    );
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
    expect(canvas.nodes().find((node) => node.id === next.stepId)).toMatchObject({
      parentId: PLACEMENT_FRAME_ID,
      data: { config: next.config },
    });
    expect(edgePairs(canvas.edges())).toEqual([`start-1->${next.stepId}`]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    expect(modules.browser.ackRecording).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D12: applies a newer config to a recorded step in place exactly once and leaves the chain untouched", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const firstV1 = recordedNavigate("browser-2-1", "https://dev.test/v1");
    const firstV2 = recordedNavigate("browser-2-1", "https://dev.test/v2");
    const firstV3 = recordedNavigate("browser-2-1", "https://dev.test/v3");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 800, y: 300 }, data: { label: "End", config: {} } };
    const frame: CanvasNode = {
      id: PLACEMENT_FRAME_ID,
      type: "group",
      position: { x: 0, y: 300 },
      width: 400,
      height: 200,
      data: { label: "Recording", config: {} },
    };
    const nodeV1 = placementBrowser(firstV1.stepId, firstV1.config, PLACEMENT_FRAME_ID);
    const canvas = createCanvas(
      [frame, startNode, nodeV1, end],
      [placementEdge("start-1", firstV1.stepId), placementEdge(firstV1.stepId, "end-1")],
    );
    modules.useBrowserRecordingStore.setState({
      phase: "recording",
      stopping: false,
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: null,
      recordingId: PLACEMENT_RECORDING_ID,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [firstV1],
      placedSteps: [firstV1],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 1,
      ackedSeq: 1,
      acknowledgedStepIds: [firstV1.stepId],
      resyncPending: false,
      stepSeqById: { [firstV1.stepId]: 1 },
    });
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();

    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: [firstV2],
        lastSeq: 2,
        appliedSeq: 2,
        stepSeqById: { [firstV1.stepId]: 2 },
      }),
    );
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().filter((node) => node.id === firstV1.stepId)).toHaveLength(1);
    expect(canvas.nodes().find((node) => node.id === firstV1.stepId)?.data.config).toEqual(firstV2.config);
    expect(edgePairs(canvas.edges())).toEqual([`start-1->${firstV1.stepId}`, `${firstV1.stepId}->end-1`].sort());
    expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([firstV2]);
    expect(modules.toast.warning).not.toHaveBeenCalled();

    canvas.setNodes.mockClear();
    canvas.setEdges.mockClear();
    // Re-delivering the same recorded object or remounting does not apply it again.
    act(() => modules.useBrowserRecordingStore.setState({ steps: [firstV2] }));
    hook.unmount();
    const remounted = renderHook(() => modules.useBrowserRecording(canvas.params));
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();

    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: [firstV3],
        lastSeq: 3,
        appliedSeq: 3,
        stepSeqById: { [firstV1.stepId]: 3 },
      }),
    );
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    expect(canvas.setEdges).toHaveBeenCalledTimes(1);
    expect(canvas.nodes().filter((node) => node.id === firstV1.stepId)).toHaveLength(1);
    expect(canvas.nodes().find((node) => node.id === firstV1.stepId)?.data.config).toEqual(firstV3.config);
    expect(modules.useBrowserRecordingStore.getState().placedSteps).toEqual([firstV3]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    remounted.unmount();
    cleanup();
  });

  it("D13: drops a stale async re-record plan when Load latest resets the canvas before the scope digest returns", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    vi.mocked(modules.browser.recordingStatus).mockReturnValue(new Promise<never>(() => undefined));
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const original = originalRerecordGraph();
    const changed: { nodes: CanvasNode[]; edges: CanvasEdge[] } = {
      nodes: original.nodes.map((node) =>
        node.id === "delete" ? { ...node, data: { ...node.data, config: clickConfig("#delete-changed") } } : node,
      ),
      edges: original.edges,
    };
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const resolvers: Array<(value: ArrayBuffer) => void> = [];
    const digestSpy = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(
      () => new Promise<ArrayBuffer>((resolve) => resolvers.push(resolve)),
    );
    try {
      const canvas = createCanvas(original.nodes, original.edges);
      const hook = renderHook(
        ({ resetKey }: { resetKey: number }) => modules.useBrowserRecording({ ...canvas.params, resetKey }),
        { initialProps: { resetKey: 0 } },
      );
      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThanOrEqual(2));
      const beforeReset = resolvers.length;
      const originalDigest = replacementScope().digest;

      // The reset brings in a graph whose digest does not match the stored scope.
      canvas.setGraph(changed.nodes, changed.edges);
      hook.rerender({ resetKey: 1 });
      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThan(beforeReset));

      await act(async () => {
        for (const resolve of resolvers.slice(0, beforeReset)) resolve(hexBuffer(originalDigest));
        await Promise.resolve();
      });
      await Promise.resolve();
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
      expect(modules.toast.warning).not.toHaveBeenCalled();

      await act(async () => {
        for (const resolve of resolvers.slice(beforeReset)) resolve(new Uint8Array(32).buffer);
        await Promise.resolve();
      });
      await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
      expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        steps: [first],
        placedSteps: [],
        placedSeq: 0,
      });
      expect(modules.browser.ackRecording).not.toHaveBeenCalled();
      hook.unmount();
    } finally {
      digestSpy.mockRestore();
      cleanup();
    }
  });

  it("D13: drops a stale async re-record plan when the recording is discarded before the scope digest returns", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    vi.mocked(modules.browser.recordingStatus).mockReturnValue(new Promise<never>(() => undefined));
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const original = originalRerecordGraph();
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const resolvers: Array<(value: ArrayBuffer) => void> = [];
    const digestSpy = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(
      () => new Promise<ArrayBuffer>((resolve) => resolvers.push(resolve)),
    );
    try {
      const canvas = createCanvas(original.nodes, original.edges);
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThanOrEqual(2));

      await act(async () => {
        await modules.useBrowserRecordingStore.getState().discardFor("ws", "wf");
      });
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        phase: "idle",
        workflowId: null,
        recordingId: null,
        steps: [],
        placedSteps: [],
      });
      expect(modules.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" });

      await act(async () => {
        for (const resolve of resolvers) resolve(hexBuffer(replacementScope().digest));
        await Promise.resolve();
      });
      await Promise.resolve();
      expect(canvas.setNodes).not.toHaveBeenCalled();
      expect(canvas.setEdges).not.toHaveBeenCalled();
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(true);
      expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(false);
      expect(modules.toast.warning).not.toHaveBeenCalled();
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        phase: "idle",
        workflowId: null,
        recordingId: null,
        steps: [],
        placedSteps: [],
      });
      hook.unmount();
    } finally {
      digestSpy.mockRestore();
      cleanup();
    }
  });

  const midchainSteps = (count: number): RecordedBrowserStep[] =>
    Array.from({ length: count }, (_, index) => ({
      stepId: `browser-2-${index + 1}`,
      config: {
        action: "navigate",
        url: `https://dev.test/${index + 1}`,
      },
    }));

  const dropCanvasNode = (canvas: ReturnType<typeof createCanvas>, nodeId: string, reconnect: boolean): void => {
    const before = canvas.edges().find((entry) => entry.target === nodeId)?.source;
    const after = canvas.edges().find((entry) => entry.source === nodeId)?.target;
    const edges = canvas.edges().filter((entry) => entry.source !== nodeId && entry.target !== nodeId);
    if (reconnect && before !== undefined && after !== undefined) edges.push(placementEdge(before, after));
    canvas.setGraph(canvas.nodes().filter((node) => node.id !== nodeId), edges);
  };

  const deliverNext = async (
    modules: Awaited<ReturnType<typeof loadSliceD>>,
    canvas: ReturnType<typeof createCanvas>,
    steps: readonly RecordedBrowserStep[],
    nextIndex: number,
  ): Promise<void> => {
    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps,
        lastSeq: steps.length,
        appliedSeq: steps.length,
        stepSeqById: Object.fromEntries(steps.map((entry, index) => [entry.stepId, index + 1])),
      }),
    );
    const next = steps[nextIndex];
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === next?.stepId)).toBe(true));
  };

  const mountOrdinaryInitial = async (steps: readonly RecordedBrowserStep[], count: number) => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    modules.useBrowserRecordingStore.setState(ordinaryRecordingState(steps.slice(0, count)));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[count - 1]?.stepId)).toBe(true));
    return { modules, cleanup, canvas, hook };
  };

  it.each([
    [0, true],
    [0, false],
    [1, true],
    [1, false],
  ] as const)(
    "D14: deleting ordinary recorded step index %i (reconnected %s) stays deleted and the next step follows the exact tail",
    async (index, reconnect) => {
      const steps = midchainSteps(4);
      const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 3);
      const deleted = steps[index];
      if (deleted === undefined) throw new Error("missing test step");
      dropCanvasNode(canvas, deleted.stepId, reconnect);
      await deliverNext(modules, canvas, steps, 3);

      expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
      expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
        steps[2]?.stepId,
      ]);
      expect(canvas.nodes().find((node) => node.id === steps[3]?.stepId)?.parentId).toBe(PLACEMENT_FRAME_ID);
      expect(modules.toast.warning).not.toHaveBeenCalled();
      hook.unmount();
      cleanup();
    },
  );

  it("D14: deleting the last ordinary recorded step stays deleted and the next step follows the new tail", async () => {
    const steps = midchainSteps(4);
    const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 3);
    const deleted = steps[2];
    if (deleted === undefined) throw new Error("missing test step");
    dropCanvasNode(canvas, deleted.stepId, false);
    await deliverNext(modules, canvas, steps, 3);

    expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[1]?.stepId,
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D14: inserting a user node between recorded steps preserves it and the next step follows the exact tail", async () => {
    const steps = midchainSteps(4);
    const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 3);
    const inserted: CanvasNode = {
      id: "mine",
      type: "browser",
      position: { x: 400, y: 64 },
      parentId: PLACEMENT_FRAME_ID,
      extent: "parent",
      data: { label: "Mine", config: navigateConfig("https://dev.test/mine") },
    };
    canvas.setGraph(
      [...canvas.nodes(), inserted],
      [
        ...canvas.edges().filter((entry) => entry.target !== steps[1]?.stepId),
        placementEdge(steps[0]?.stepId ?? "", "mine"),
        placementEdge("mine", steps[1]?.stepId ?? ""),
      ],
    );
    await deliverNext(modules, canvas, steps, 3);

    expect(canvas.nodes().find((node) => node.id === "mine")).toBe(inserted);
    expect(edgePairs(canvas.edges())).toEqual(
      expect.arrayContaining([
        `${steps[0]?.stepId}->mine`,
        `mine->${steps[1]?.stepId}`,
        `${steps[1]?.stepId}->${steps[2]?.stepId}`,
        `${steps[2]?.stepId}->${steps[3]?.stepId}`,
      ]),
    );
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[2]?.stepId,
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D14: a newer update to a deleted recorded step never resurrects it and the next step follows the tail", async () => {
    const steps = midchainSteps(4);
    const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 3);
    const deleted = steps[1];
    if (deleted === undefined) throw new Error("missing test step");
    dropCanvasNode(canvas, deleted.stepId, false);
    const updatedDeleted: RecordedBrowserStep = {
      stepId: deleted.stepId,
      config: { action: "navigate", url: "https://dev.test/2-updated" },
    };
    const updatedSteps = [steps[0], updatedDeleted, steps[2], steps[3]].filter(
      (entry): entry is RecordedBrowserStep => entry !== undefined,
    );
    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: updatedSteps,
        lastSeq: 5,
        appliedSeq: 5,
        stepSeqById: {
          [steps[0]?.stepId ?? ""]: 1,
          [deleted.stepId]: 5,
          [steps[2]?.stepId ?? ""]: 3,
          [steps[3]?.stepId ?? ""]: 4,
        },
      }),
    );
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[3]?.stepId)).toBe(true));

    expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[2]?.stepId,
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D15: deleting a middle record-after step stays deleted and the next step follows the tail", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(4);
    const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 100 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [startNode, open, end],
      [placementEdge("start-1", "open"), placementEdge("open", "end-1")],
    );
    modules.useBrowserRecordingStore.setState(
      ordinaryRecordingState(steps.slice(0, 3), { operation: "record-after", nodeId: "open", anchorId: "open" }),
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[2]?.stepId)).toBe(true));

    const deleted = steps[1];
    if (deleted === undefined) throw new Error("missing test step");
    dropCanvasNode(canvas, deleted.stepId, false);
    await deliverNext(modules, canvas, steps, 3);

    expect(canvas.nodes().some((node) => node.id === deleted.stepId)).toBe(false);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[2]?.stepId,
    ]);
    expect(canvas.edges().some((entry) => entry.source === steps[3]?.stepId && entry.target === "end-1")).toBe(true);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it.each(["branch", "handle"] as const)(
    "D15: record-after revalidation does not block appending at the tail after the anchor's outgoing %s edge changes",
    async (edit) => {
      const modules = await loadSliceD();
      quietBrowser(modules);
      const cleanup = holdPlacementUnsaved(modules);
      const steps = midchainSteps(3);
      const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
      const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 100 }, data: { label: "End", config: {} } };
      const canvas = createCanvas(
        [startNode, open, end],
        [placementEdge("start-1", "open"), placementEdge("open", "end-1")],
      );
      modules.useBrowserRecordingStore.setState(
        ordinaryRecordingState(steps.slice(0, 2), { operation: "record-after", nodeId: "open", anchorId: "open" }),
      );
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[1]?.stepId)).toBe(true));

      if (edit === "branch") {
        const extra: CanvasNode = {
          id: "anchor-branch",
          type: "http-request",
          position: { x: 300, y: 200 },
          data: { label: "Branch", config: {} },
        };
        canvas.setGraph(
          [...canvas.nodes(), extra],
          [...canvas.edges(), placementEdge("open", "anchor-branch")],
        );
      } else {
        canvas.setGraph(
          canvas.nodes(),
          canvas.edges().map((entry) =>
            entry.source === "open" && entry.target === steps[0]?.stepId
              ? { ...entry, sourceHandle: "yes" }
              : entry,
          ),
        );
      }
      act(() =>
        modules.useBrowserRecordingStore.setState({
          steps,
          lastSeq: 3,
          appliedSeq: 3,
          stepSeqById: Object.fromEntries(steps.map((entry, index) => [entry.stepId, index + 1])),
        }),
      );
      await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[2]?.stepId)).toBe(true));

      expect(canvas.edges().filter((entry) => entry.target === steps[2]?.stepId).map((entry) => entry.source)).toEqual([
        steps[1]?.stepId,
      ]);
      if (edit === "branch") {
        expect(canvas.edges().some((entry) => entry.source === "open" && entry.target === "anchor-branch")).toBe(true);
      }
      expect(modules.toast.warning).not.toHaveBeenCalled();
      hook.unmount();
      cleanup();
    },
  );

  it("D16: deleting a middle re-record replacement step stays deleted and the next step follows the tail", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(4);
    const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 300 }, data: { label: "End", config: {} } };
    const rendered = steps.slice(0, 3).map((entry, index) =>
      placementBrowser(entry.stepId, entry.config, OLD_FRAME_ID, { position: { x: 28 + index * 320, y: 64 } }),
    );
    const kept = rendered.filter((_, index) => index !== 1);
    const canvas = createCanvas(
      [placementFrame(), startNode, open, ...kept, end],
      [
        placementEdge("start-1", "open"),
        placementEdge("open", steps[0]?.stepId ?? ""),
        placementEdge(steps[0]?.stepId ?? "", steps[2]?.stepId ?? ""),
        placementEdge(steps[2]?.stepId ?? "", "end-1"),
      ],
    );
    modules.useBrowserRecordingStore.setState(
      rerecordState(steps[0] ?? recordedNavigate("browser-2-1", "https://dev.test/1"), {
        anchorId: "open",
        frameId: OLD_FRAME_ID,
        rerecordScope: replacementScope(),
        steps,
        placedSteps: steps.slice(0, 3),
        acknowledgedStepIds: steps.slice(0, 3).map((entry) => entry.stepId),
        lastSeq: 4,
        appliedSeq: 4,
        placedSeq: 3,
        ackedSeq: 3,
        stepSeqById: Object.fromEntries(steps.map((entry, index) => [entry.stepId, index + 1])),
      }),
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[3]?.stepId)).toBe(true));
    expect(canvas.nodes().some((node) => node.id === steps[1]?.stepId)).toBe(false);
    expect(canvas.nodes().find((node) => node.id === steps[3]?.stepId)?.parentId).toBe(OLD_FRAME_ID);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[2]?.stepId,
    ]);
    expect(canvas.edges().some((entry) => entry.source === steps[3]?.stepId && entry.target === "end-1")).toBe(true);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D16: if every ordinary recorded step is deleted, the next step continues from the stored anchor", async () => {
    const steps = midchainSteps(4);
    const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 3);
    const ids = steps.slice(0, 3).map((entry) => entry.stepId);
    canvas.setGraph(
      canvas.nodes().filter((node) => !ids.includes(node.id)),
      canvas.edges().filter((entry) => !ids.includes(entry.source) && !ids.includes(entry.target)),
    );
    await deliverNext(modules, canvas, steps, 3);

    for (const id of ids) expect(canvas.nodes().some((node) => node.id === id)).toBe(false);
    expect(canvas.nodes().find((node) => node.id === steps[3]?.stepId)?.parentId).toBe(PLACEMENT_FRAME_ID);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      "start-1",
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D16: if every record-after step is deleted, the next step continues from the stored anchor", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(4);
    const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 100 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [startNode, open, end],
      [placementEdge("start-1", "open"), placementEdge("open", "end-1")],
    );
    modules.useBrowserRecordingStore.setState(
      ordinaryRecordingState(steps.slice(0, 3), { operation: "record-after", nodeId: "open", anchorId: "open" }),
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[2]?.stepId)).toBe(true));

    const ids = steps.slice(0, 3).map((entry) => entry.stepId);
    canvas.setGraph(
      canvas.nodes().filter((node) => !ids.includes(node.id)),
      canvas.edges().filter((entry) => !ids.includes(entry.source) && !ids.includes(entry.target)),
    );
    await deliverNext(modules, canvas, steps, 3);

    for (const id of ids) expect(canvas.nodes().some((node) => node.id === id)).toBe(false);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      "open",
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D17: if every re-record replacement step is deleted with evidence, the next step continues from the scope predecessor", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(4);
    const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 300 }, data: { label: "End", config: {} } };
    const canvas = createCanvas(
      [placementFrame(), startNode, open, end],
      [placementEdge("start-1", "open")],
    );
    modules.useBrowserRecordingStore.setState(
      rerecordState(steps[0] ?? recordedNavigate("browser-2-1", "https://dev.test/1"), {
        anchorId: "open",
        frameId: OLD_FRAME_ID,
        rerecordScope: replacementScope(),
        steps,
        placedSteps: steps.slice(0, 3),
        acknowledgedStepIds: steps.slice(0, 3).map((entry) => entry.stepId),
        lastSeq: 4,
        appliedSeq: 4,
        placedSeq: 3,
        ackedSeq: 3,
        stepSeqById: Object.fromEntries(steps.map((entry, index) => [entry.stepId, index + 1])),
      }),
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === steps[3]?.stepId)).toBe(true));
    for (const entry of steps.slice(0, 3)) expect(canvas.nodes().some((node) => node.id === entry.stepId)).toBe(false);
    expect(canvas.nodes().find((node) => node.id === steps[3]?.stepId)?.parentId).toBe(OLD_FRAME_ID);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      "open",
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D17: if every re-record replacement step is missing without deletion evidence, it stays a conflict", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const next = midchainSteps(1)[0];
    if (next === undefined) throw new Error("missing test step");
    const open = placementBrowser("open", navigateConfig("https://dev.test/"), "");
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 300 }, data: { label: "End", config: {} } };
    const canvas = createCanvas([placementFrame(), startNode, open, end], [placementEdge("start-1", "open")]);
    modules.useBrowserRecordingStore.setState(
      rerecordState(next, {
        rerecordScope: replacementScope(),
        steps: [next],
        placedSteps: [],
        acknowledgedStepIds: [],
        lastSeq: 1,
        appliedSeq: 1,
        placedSeq: 0,
        ackedSeq: 0,
        stepSeqById: { [next.stepId]: 1 },
      }),
    );
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
    expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(canvas.nodes().some((node) => node.id === next.stepId)).toBe(false);
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({ steps: [next], placedSteps: [] });
    hook.unmount();
    cleanup();
  });

  it("D18: Load latest preserving an acknowledged middle step deletion continues after the surviving tail", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(4);
    const end: CanvasNode = { id: "end-1", type: "end", position: { x: 900, y: 300 }, data: { label: "End", config: {} } };
    const savedFirst = placementBrowser(steps[0]?.stepId ?? "", steps[0]?.config ?? {}, PLACEMENT_FRAME_ID);
    const savedThird = placementBrowser(steps[2]?.stepId ?? "", steps[2]?.config ?? {}, PLACEMENT_FRAME_ID, {
      position: { x: 348, y: 64 },
    });
    const savedNodes = [placementFrame(PLACEMENT_FRAME_ID), startNode, savedFirst, savedThird, end];
    const savedEdges = [
      placementEdge("start-1", steps[0]?.stepId ?? ""),
      placementEdge(steps[2]?.stepId ?? "", "end-1"),
    ];
    modules.useBrowserRecordingStore.setState(
      ordinaryRecordingState(steps.slice(0, 3), {
        steps: steps.slice(0, 3),
        placedSteps: steps.slice(0, 3),
        acknowledgedStepIds: steps.slice(0, 3).map((entry) => entry.stepId),
        placedSeq: 3,
        ackedSeq: 3,
      }),
    );
    const canvas = createCanvas(savedNodes, savedEdges);
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) => modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();

    canvas.setGraph(
      [placementFrame(PLACEMENT_FRAME_ID), startNode, savedFirst, savedThird, end],
      [placementEdge("start-1", steps[0]?.stepId ?? ""), placementEdge(steps[2]?.stepId ?? "", "end-1")],
    );
    hook.rerender({ resetKey: 1 });
    await Promise.resolve();
    expect(canvas.setNodes).not.toHaveBeenCalled();

    await deliverNext(modules, canvas, steps, 3);
    expect(canvas.nodes().some((node) => node.id === steps[1]?.stepId)).toBe(false);
    expect(canvas.nodes().find((node) => node.id === steps[3]?.stepId)?.parentId).toBe(PLACEMENT_FRAME_ID);
    expect(canvas.edges().filter((entry) => entry.target === steps[3]?.stepId).map((entry) => entry.source)).toEqual([
      steps[2]?.stepId,
    ]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D18: a missing step that is neither acknowledged nor placed before a later present step stays ambiguous", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(3);
    const first = placementBrowser(steps[0]?.stepId ?? "", steps[0]?.config ?? {}, PLACEMENT_FRAME_ID);
    const third = placementBrowser(steps[2]?.stepId ?? "", steps[2]?.config ?? {}, PLACEMENT_FRAME_ID, {
      position: { x: 348, y: 64 },
    });
    const canvas = createCanvas(
      [placementFrame(PLACEMENT_FRAME_ID), startNode, first, third],
      [placementEdge("start-1", steps[0]?.stepId ?? "")],
    );
    modules.useBrowserRecordingStore.setState(ordinaryRecordingState(steps));
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));

    await vi.waitFor(() => expect(modules.toast.warning).toHaveBeenCalledTimes(1));
    expect(modules.toast.warning.mock.calls[0]?.[0]).toBe(PLACEMENT_CONFLICT_WARNING);
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(canvas.setEdges).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState()).toMatchObject({ steps, placedSteps: [] });
    hook.unmount();
    cleanup();
  });

  it("D18: a tail with several and handle-specific outgoing edges is taken over by the next recorded step", async () => {
    const steps = midchainSteps(4);
    const { modules, cleanup, canvas, hook } = await mountOrdinaryInitial(steps, 2);
    const first = steps[0];
    const second = steps[1];
    if (first === undefined || second === undefined) throw new Error("missing test steps");
    const extraOne: CanvasNode = {
      id: "branch-a",
      type: "http-request",
      position: { x: 700, y: 200 },
      data: { label: "A", config: {} },
    };
    const extraTwo: CanvasNode = {
      id: "branch-b",
      type: "http-request",
      position: { x: 700, y: 400 },
      data: { label: "B", config: {} },
    };
    const endTarget = canvas.edges().find((entry) => entry.source === second.stepId)?.target;
    if (endTarget === undefined) throw new Error("missing tail outgoing edge");
    canvas.setGraph(
      [...canvas.nodes(), extraOne, extraTwo],
      [
        ...canvas.edges(),
        { ...placementEdge(second.stepId, "branch-a"), sourceHandle: "yes" },
        { ...placementEdge(second.stepId, "branch-b"), sourceHandle: "no" },
      ],
    );
    act(() =>
      modules.useBrowserRecordingStore.setState({
        steps: steps.slice(0, 3),
        lastSeq: 3,
        appliedSeq: 3,
        stepSeqById: Object.fromEntries(steps.slice(0, 3).map((entry, index) => [entry.stepId, index + 1])),
      }),
    );
    const third = steps[2];
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === third?.stepId)).toBe(true));

    expect(canvas.nodes().some((node) => node.id === "branch-a")).toBe(true);
    expect(canvas.nodes().some((node) => node.id === "branch-b")).toBe(true);
    expect(canvas.nodes().find((node) => node.id === third?.stepId)?.parentId).toBe(PLACEMENT_FRAME_ID);
    const outgoing = canvas.edges().filter((entry) => entry.source === third?.stepId);
    expect(outgoing.map((entry) => [entry.target, entry.sourceHandle])).toEqual(
      expect.arrayContaining([
        ["branch-a", "yes"],
        ["branch-b", "no"],
        [endTarget, undefined],
      ]),
    );
    expect(canvas.edges().some((entry) => entry.source === second.stepId && entry.target === third?.stepId)).toBe(true);
    expect(canvas.edges().filter((entry) => entry.source === second.stepId && entry.target !== third?.stepId)).toEqual([]);
    expect(modules.toast.warning).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D19: Retry works after a Load latest reset while the same conflict remains", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(
      ({ resetKey }: { resetKey: number }) =>
        modules.useBrowserRecording({ ...canvas.params, resetKey }),
      { initialProps: { resetKey: 0 } },
    );
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);

    hook.rerender({ resetKey: 1 });
    await Promise.resolve();
    expect(modules.fakeToast.visibleList()).toHaveLength(1);
    expect(modules.fakeToast.visible.get(entry.id)).toBeDefined();
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);

    const restoredAnchor: CanvasNode = {
      id: "gone",
      type: "http-request",
      position: { x: 200, y: 100 },
      data: { label: "Anchor", config: {} },
    };
    canvas.setGraph([startNode, restoredAnchor]);
    await act(async () => {
      expect(modules.fakeToast.clickAction(entry.id)).toBe(true);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    expect(canvas.nodes().find((node) => node.id === first.stepId)).toMatchObject({
      parentId: PLACEMENT_FRAME_ID,
      data: { config: first.config },
    });
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    hook.unmount();
    cleanup();
  });

  it("D19: Undo followed by an early Retry places the replacement once and dismisses the toast", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const original = originalRerecordGraph();
    const changed: { nodes: CanvasNode[]; edges: CanvasEdge[] } = {
      nodes: original.nodes.map((node) =>
        node.id === "delete" ? { ...node, data: { ...node.data, config: clickConfig("#delete-edited") } } : node,
      ),
      edges: original.edges,
    };
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const canvas = createCanvas(changed.nodes, changed.edges);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);

    await act(async () => {
      // Undo restores the intended original chain, then Retry is clicked immediately.
      canvas.setGraph(original.nodes, original.edges);
      expect(modules.fakeToast.clickAction(entry.id)).toBe(true);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
    expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(false);
    expect(canvas.nodes().filter((node) => node.id === first.stepId)).toHaveLength(1);
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    expect(modules.fakeToast.reusedDismissedIds.size).toBe(0);
    hook.unmount();
    cleanup();
  });

  it("D19: a plan dropped because the graph changed during a slowed scope digest reruns and places once", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    vi.mocked(modules.browser.recordingStatus).mockReturnValue(new Promise<never>(() => undefined));
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedClick("browser-2-1", "#remove");
    const original = originalRerecordGraph();
    const extra: CanvasNode = {
      id: "unrelated-edit",
      type: "http-request",
      position: { x: 40, y: 40 },
      data: { label: "Unrelated", config: {} },
    };
    modules.useBrowserRecordingStore.setState(rerecordState(first));
    const resolvers: Array<(value: ArrayBuffer) => void> = [];
    const digestSpy = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(
      () => new Promise<ArrayBuffer>((resolve) => resolvers.push(resolve)),
    );
    try {
      const canvas = createCanvas(original.nodes, original.edges);
      const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThanOrEqual(2));

      // The graph changes while the original plans are waiting on the digest.
      canvas.setGraph([...original.nodes, extra], original.edges);
      await act(async () => {
        for (const resolve of resolvers.splice(0)) resolve(hexBuffer(replacementScope().digest));
        await Promise.resolve();
      });

      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThanOrEqual(1));
      await act(async () => {
        for (const resolve of resolvers.splice(0)) resolve(hexBuffer(replacementScope().digest));
        await Promise.resolve();
      });
      await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === first.stepId)).toBe(true));
      expect(canvas.setNodes).toHaveBeenCalledTimes(1);
      expect(canvas.nodes().find((node) => node.id === extra.id)).toBe(extra);
      expect(canvas.nodes().some((node) => node.id === "delete")).toBe(false);
      expect(canvas.nodes().some((node) => node.id === "confirm")).toBe(false);
      expect(canvas.nodes().find((node) => node.id === first.stepId)?.parentId).toBe(OLD_FRAME_ID);
      expect(modules.toast.warning).not.toHaveBeenCalled();

      const callsAtRest = resolvers.length;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(resolvers.length).toBe(callsAtRest);
      expect(canvas.setNodes).toHaveBeenCalledTimes(1);
      hook.unmount();
    } finally {
      digestSpy.mockRestore();
      cleanup();
    }
  });

  it("D19: further steps in the same conflict do not duplicate or spam the toast", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const steps = midchainSteps(2);
    const first = steps[0];
    const second = steps[1];
    if (first === undefined || second === undefined) throw new Error("missing test steps");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");

    await act(async () => {
      modules.useBrowserRecordingStore.setState({
        steps: [first, second],
        lastSeq: 2,
        appliedSeq: 2,
        stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
      });
      await Promise.resolve();
    });
    expect(modules.fakeToast.visibleList()).toHaveLength(1);
    expect(modules.fakeToast.visible.get(entry.id)).toBeDefined();
    expect(modules.toast.warning).toHaveBeenCalledTimes(1);
    expect(modules.fakeToast.dismiss).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D19: conflict toast disappears when no pending steps remain and its stale actions are inert", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    const staleCancel = modules.fakeToast.cancelHandler(entry.id);
    const staleAction = modules.fakeToast.actionHandler(entry.id);

    await act(async () => {
      modules.useBrowserRecordingStore.setState({ placedSteps: [first], placedSeq: 1 });
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    await act(async () => {
      staleAction?.();
      staleCancel?.();
      await Promise.resolve();
    });
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(modules.browser.discardRecording).not.toHaveBeenCalled();
    hook.unmount();
    cleanup();
  });

  it("D19: switching workflow tabs dismisses the conflict toast and stale controls do nothing", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(
      ({ workflowId }: { workflowId: string }) =>
        modules.useBrowserRecording({ ...canvas.params, workflowId }),
      { initialProps: { workflowId: "wf" } },
    );
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    const staleCancel = modules.fakeToast.cancelHandler(entry.id);
    const staleAction = modules.fakeToast.actionHandler(entry.id);

    hook.rerender({ workflowId: "other" });
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    await act(async () => {
      staleCancel?.();
      staleAction?.();
      await Promise.resolve();
    });
    expect(canvas.setNodes).not.toHaveBeenCalled();
    expect(modules.browser.discardRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState().recordingId).toBe(PLACEMENT_RECORDING_ID);
    hook.unmount();
    cleanup();
  });

  it("D19: replacing the recording dismisses the old conflict toast and its stale controls", async () => {
    const modules = await loadSliceD();
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(1));
    const entry = modules.fakeToast.visibleList()[0];
    if (entry === undefined) throw new Error("missing conflict toast");
    const staleCancel = modules.fakeToast.cancelHandler(entry.id);
    const staleAction = modules.fakeToast.actionHandler(entry.id);

    const replacement = {
      stepId: "browser-3-1",
      config: { action: "navigate" as const, url: "https://dev.test/new" },
    };
    await act(async () => {
      modules.useBrowserRecordingStore.setState(
        anchorConflictState([replacement], {
          recordingId: "recording-3",
          anchorId: "start-1",
        }),
      );
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(modules.fakeToast.visibleList()).toHaveLength(0));
    await vi.waitFor(() => expect(canvas.nodes().some((node) => node.id === replacement.stepId)).toBe(true));
    expect(modules.fakeToast.dismiss).toHaveBeenCalledWith(entry.id);
    await act(async () => {
      staleAction?.();
      staleCancel?.();
      await Promise.resolve();
    });
    expect(modules.browser.discardRecording).not.toHaveBeenCalled();
    expect(modules.useBrowserRecordingStore.getState().recordingId).toBe("recording-3");
    expect(canvas.setNodes).toHaveBeenCalledTimes(1);
    hook.unmount();
    cleanup();
  });

  it("D19: real Toaster removes the conflict toast on canvas unmount and remounts one working conflict toast", async () => {
    const modules = await loadSliceD({ realToast: true });
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const ActualToaster = modules.actualToaster;
    modules.actualToast.dismiss();
    const view = render(<ActualToaster closeButton />);
    let firstMounted = true;
    const firstHook = renderHook(() => modules.useBrowserRecording(canvas.params));
    let secondHook: { readonly unmount: () => void } | null = null;
    try {
      await vi.waitFor(() => expect(screen.getByText(PLACEMENT_CONFLICT_WARNING)).toBeTruthy());
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();

      firstHook.unmount();
      firstMounted = false;
      await vi.waitFor(() => expect(screen.queryByText(PLACEMENT_CONFLICT_WARNING)).toBeNull(), { timeout: 3000 });
      await vi.waitFor(() => expect(modules.actualToast.getToasts()).toHaveLength(0));

      secondHook = renderHook(() => modules.useBrowserRecording(canvas.params));
      await vi.waitFor(() => expect(screen.getAllByText(PLACEMENT_CONFLICT_WARNING)).toHaveLength(1), { timeout: 3000 });
      expect(modules.actualToast.getToasts()).toHaveLength(1);
      expect(screen.queryByLabelText("Close toast")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await vi.waitFor(() => expect(screen.getAllByText(PLACEMENT_CONFLICT_WARNING)).toHaveLength(1));
      const restoredAnchor: CanvasNode = {
        id: "gone",
        type: "http-request",
        position: { x: 200, y: 100 },
        data: { label: "Anchor", config: {} },
      };
      canvas.setGraph([startNode, restoredAnchor]);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(screen.queryByText(PLACEMENT_CONFLICT_WARNING)).toBeNull(), { timeout: 3000 });

      const second = recordedNavigate("browser-2-2", "https://dev.test/two");
      await act(async () => {
        modules.useBrowserRecordingStore.setState({
          anchorId: "missing-again",
          steps: [first, second],
          placedSteps: [first],
          placedSeq: 1,
          lastSeq: 2,
          appliedSeq: 2,
          stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
        });
        await Promise.resolve();
      });
      await vi.waitFor(() => expect(screen.getAllByText(PLACEMENT_CONFLICT_WARNING)).toHaveLength(1), { timeout: 3000 });
      expect(modules.actualToast.getToasts()).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await vi.waitFor(() => expect(screen.getAllByText(PLACEMENT_CONFLICT_WARNING)).toHaveLength(1));
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await vi.waitFor(() =>
        expect(modules.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" }),
      );
      await vi.waitFor(() => expect(screen.queryByText(PLACEMENT_CONFLICT_WARNING)).toBeNull(), { timeout: 3000 });
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        phase: "idle",
        workflowId: null,
        recordingId: null,
      });
    } finally {
      if (firstMounted) firstHook.unmount();
      secondHook?.unmount();
      modules.actualToast.dismiss();
      view.unmount();
      cleanup();
    }
  });

  it("D19: real Toaster keeps controls through failed Retry, places after repair, and Discard works after failed Retry", async () => {
    const modules = await loadSliceD({ realToast: true });
    quietBrowser(modules);
    const cleanup = holdPlacementUnsaved(modules);
    const first = recordedNavigate("browser-2-1", "https://dev.test/one");
    modules.useBrowserRecordingStore.setState(anchorConflictState([first]));
    const canvas = createCanvas([startNode]);
    const hook = renderHook(() => modules.useBrowserRecording(canvas.params));
    const ActualToaster = modules.actualToaster;
    modules.actualToast.dismiss();
    const view = render(<ActualToaster closeButton />);
    try {
      await vi.waitFor(() => expect(modules.actualToast.getToasts().length).toBeGreaterThan(0));
      await vi.waitFor(() => expect(screen.getByText(PLACEMENT_CONFLICT_WARNING)).toBeTruthy());
      expect(screen.queryByLabelText("Close toast")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await vi.waitFor(() => expect(screen.getByText(PLACEMENT_CONFLICT_WARNING)).toBeTruthy());
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();

      const restoredAnchor: CanvasNode = {
        id: "gone",
        type: "http-request",
        position: { x: 200, y: 100 },
        data: { label: "Anchor", config: {} },
      };
      canvas.setGraph([startNode, restoredAnchor]);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await vi.waitFor(() => expect(canvas.setNodes).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(screen.queryByText(PLACEMENT_CONFLICT_WARNING)).toBeNull(), { timeout: 3000 });

      const second = recordedNavigate("browser-2-2", "https://dev.test/two");
      await act(async () => {
        modules.useBrowserRecordingStore.setState({
          anchorId: "missing-again",
          steps: [first, second],
          placedSteps: [first],
          placedSeq: 1,
          lastSeq: 2,
          appliedSeq: 2,
          stepSeqById: { [first.stepId]: 1, [second.stepId]: 2 },
        });
        await Promise.resolve();
      });
      await vi.waitFor(() => expect(screen.getByText(PLACEMENT_CONFLICT_WARNING)).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await vi.waitFor(() => expect(screen.getByText(PLACEMENT_CONFLICT_WARNING)).toBeTruthy());
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await vi.waitFor(() =>
        expect(modules.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" }),
      );
      await vi.waitFor(() => expect(screen.queryByText(PLACEMENT_CONFLICT_WARNING)).toBeNull(), { timeout: 3000 });
      expect(modules.useBrowserRecordingStore.getState()).toMatchObject({
        phase: "idle",
        workflowId: null,
        recordingId: null,
      });
    } finally {
      modules.actualToast.dismiss();
      view.unmount();
      hook.unmount();
      cleanup();
    }
  });
});
