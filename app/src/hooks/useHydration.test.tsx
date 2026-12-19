import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { preserveCanvasRuntimeState, useHydration } from "./useHydration";
import type { Workflow } from "@shared/types/Workflow";
import type { Edge, Node } from "@xyflow/react";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";
import type { WorkflowCanvasEdgeData } from "../types/WorkflowCanvasEdgeData";
import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "wf",
    nodes: [
      { nodeId: "n1", type: "http-request", position: { x: 0, y: 0 }, config: {} },
    ],
    edges: [],
    variables: {},
    tags: [],
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Workflow;
}

/** A `setNodes` that behaves like the real one: applies updater functions to
 * the nodes currently on the canvas, so what hydration hands back is testable. */
function makeNodesState(initial: Node<WorkflowCanvasNodeData>[]) {
  const state = { nodes: initial };
  const setNodes = vi.fn((next: unknown) => {
    state.nodes =
      typeof next === "function"
        ? (
            next as (
              previous: Node<WorkflowCanvasNodeData>[],
            ) => Node<WorkflowCanvasNodeData>[]
          )(state.nodes)
        : (next as Node<WorkflowCanvasNodeData>[]);
  });
  return { state, setNodes };
}

describe("useHydration", () => {
  it("re-hydrates on content change but not on rev-only echoes", () => {
    const setNodes = vi.fn();
    const setEdges = vi.fn();
    const { rerender, result } = renderHook(
      ({ workflow }) => useHydration({ workflow, nodes: [], edges: [], setNodes, setEdges }),
      { initialProps: { workflow: makeWorkflow() } },
    );

    // initial hydration
    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(result.current.hydrationVersion).toBe(1);

    // save echo: only rev/updatedAt bumped, new object identity -> no re-hydrate
    rerender({
      workflow: makeWorkflow({ rev: 2, updatedAt: "2026-01-02T00:00:00.000Z" }),
    });
    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(result.current.hydrationVersion).toBe(1);

    // genuine content change -> re-hydrate
    rerender({
      workflow: makeWorkflow({
        rev: 3,
        nodes: [
          { nodeId: "n1", type: "http-request", position: { x: 5, y: 5 }, config: {} },
        ],
      }),
    });
    expect(setNodes).toHaveBeenCalledTimes(2);
    // The canvas got a new graph; consumers reset their baseline on this, so
    // the replacement is never read as an edit.
    expect(result.current.hydrationVersion).toBe(2);
  });

  it("keeps the displayed run on nodes that survive a re-hydration", () => {
    const { state, setNodes } = makeNodesState([]);
    const setEdges = vi.fn();
    const { rerender } = renderHook(
      ({ workflow }) => useHydration({ workflow, nodes: [], edges: [], setNodes, setEdges }),
      { initialProps: { workflow: makeWorkflow() } },
    );

    // The run paints its result onto the hydrated node.
    state.nodes = state.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        executionStatus: "success",
        executionResult: { statusCode: 200 },
        executionTimestamp: 1234,
      },
    }));

    rerender({
      workflow: makeWorkflow({
        rev: 2,
        nodes: [
          {
            nodeId: "n1",
            type: "http-request",
            position: { x: 5, y: 5 },
            config: { url: "https://example.test" },
          },
        ],
      }),
    });

    const node = state.nodes[0];
    expect(node?.position).toEqual({ x: 5, y: 5 });
    expect(node?.data.config).toEqual({ url: "https://example.test" });
    expect(node?.data.executionStatus).toBe("success");
    expect(node?.data.executionResult).toEqual({ statusCode: 200 });
    expect(node?.data.executionTimestamp).toBe(1234);
  });

  it("keeps the graph, edits included, when only metadata changes", () => {
    const { state, setNodes } = makeNodesState([]);
    const setEdges = vi.fn();
    const { rerender, result } = renderHook(
      ({ workflow }) => useHydration({ workflow, nodes: [], edges: [], setNodes, setEdges }),
      { initialProps: { workflow: makeWorkflow() } },
    );
    expect(setNodes).toHaveBeenCalledTimes(1);

    // What the canvas holds that the server does not: an unsaved node.
    const unsaved = {
      id: "draft-1",
      type: "delay",
      position: { x: 40, y: 40 },
      data: { config: { duration: 10 } },
    } as Node<WorkflowCanvasNodeData>;
    state.nodes = [...state.nodes, unsaved];

    // A rename from the sidebar — with the rest of the row's metadata — is not
    // a graph change: the tab owns the name, so the canvas must be left alone.
    rerender({
      workflow: makeWorkflow({
        rev: 2,
        name: "Renamed",
        tags: ["smoke"],
        collectionId: "collection-1",
        selectedEnvironmentId: "environment-1",
        nodeTemplates: [{ label: "Create order", type: "http-request" }],
      }),
    });

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(setEdges).toHaveBeenCalledTimes(1);
    expect(result.current.hydrationVersion).toBe(1);
    expect(state.nodes).toContain(unsaved);
  });

  it("treats the same graph in a different key order as unchanged", () => {
    const setNodes = vi.fn();
    const setEdges = vi.fn();
    const initial = makeWorkflow();
    const { rerender } = renderHook(
      ({ workflow }) => useHydration({ workflow, nodes: [], edges: [], setNodes, setEdges }),
      { initialProps: { workflow: initial } },
    );
    expect(setNodes).toHaveBeenCalledTimes(1);

    // The tab is opened with the raw IPC copy, then the canvas's own reload
    // parses the same graph through `WorkflowSchema`, which writes its keys in
    // schema order. Same content, different encoding — not a new graph.
    rerender({
      workflow: makeWorkflow({
        rev: 2,
        nodes: [
          {
            config: {},
            position: { x: 0, y: 0 },
            type: "http-request",
            nodeId: "n1",
          },
        ],
      }),
    });

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(setEdges).toHaveBeenCalledTimes(1);
  });

  it("does not re-hydrate from the echo of a save it made itself", () => {
    const setNodes = vi.fn();
    const setEdges = vi.fn();
    const saved = makeWorkflow({
      rev: 2,
      updatedAt: "2026-01-02T00:00:00.000Z",
      // A real graph change, so only the claim below keeps it off the canvas.
      nodes: [
        {
          nodeId: "n1",
          type: "http-request",
          label: "Saved",
          position: { x: 5, y: 5 },
          config: {},
        },
      ],
      variables: { actorId: "actor-1" },
    });

    const { result, rerender } = renderHook(
      ({ workflow }) => useHydration({ workflow, nodes: [], edges: [], setNodes, setEdges }),
      { initialProps: { workflow: makeWorkflow() } },
    );
    expect(setNodes).toHaveBeenCalledTimes(1);

    // The canvas saved its own edit; the echo carries a real graph change.
    act(() => result.current.noteSavedWorkflow(saved));
    rerender({ workflow: saved });

    expect(setNodes).toHaveBeenCalledTimes(1);
  });
});

describe("useHydration canvasMatchesBaseline", () => {
  type CanvasNodes = Node<WorkflowCanvasNodeData>[];
  type CanvasEdges = Edge<WorkflowCanvasEdgeData>[];

  /** `setNodes` is a spy that does not re-render, which is exactly the lag:
   * the canvas shows the previous graph until the test commits a new one. */
  function mount(workflow: Workflow) {
    const setNodes = vi.fn();
    const setEdges = vi.fn();
    const initial = { nodes: [] as CanvasNodes, edges: [] as CanvasEdges };
    const hook = renderHook(
      ({ workflow: wf, nodes, edges }) =>
        useHydration({ workflow: wf, nodes, edges, setNodes, setEdges }),
      { initialProps: { workflow, ...initial } },
    );
    return { ...hook, initial };
  }

  const startEnd = initialWorkflowGraph();
  const startEndWorkflow = () =>
    makeWorkflow({ nodes: startEnd.nodes, edges: startEnd.edges });

  it("is not satisfied between the baseline write and the canvas commit", () => {
    const { result, rerender, initial } = mount(startEndWorkflow());

    // Hydration queued its graph and wrote the baseline; the canvas has not
    // committed it, so a save would still read the pre-hydration state.
    expect(result.current.hydratedBaselineRef.current).toEqual({
      nodeCount: 2,
      edgeCount: 1,
    });
    expect(result.current.canvasMatchesBaseline()).toBe(false);

    // An unrelated re-render that keeps the same arrays changes nothing.
    rerender({ workflow: startEndWorkflow(), ...initial });
    expect(result.current.canvasMatchesBaseline()).toBe(false);

    // The commit carrying the hydrated graph.
    rerender({ workflow: startEndWorkflow(), nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);
  });

  it("survives a commit of the old graph in the very render that delivers the workflow", () => {
    const hydratedFromScratch = {
      nodes: [] as CanvasNodes,
      edges: [] as CanvasEdges,
    };
    const { result, rerender } = renderHook(
      (props: {
        workflow: Workflow | null;
        nodes: CanvasNodes;
        edges: CanvasEdges;
      }) =>
        useHydration({
          ...props,
          setNodes: vi.fn(),
          setEdges: vi.fn(),
        }),
      {
        initialProps: {
          workflow: null as Workflow | null,
          ...hydratedFromScratch,
        },
      },
    );

    // The canvas re-renders with rebuilt (still pre-hydration) arrays in the
    // same commit the workflow arrives in, as a derived-state hook would.
    rerender({ workflow: startEndWorkflow(), nodes: [], edges: [] });

    expect(result.current.canvasMatchesBaseline()).toBe(false);
    rerender({ workflow: startEndWorkflow(), nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);
  });

  it("allows saves once a hydrated Start→End canvas is committed, and after the user edits back to Start→End", () => {
    const { result, rerender } = mount(startEndWorkflow());
    const workflow = startEndWorkflow();

    rerender({ workflow, nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);

    // The user adds a node, saves, then deletes it: the baseline follows the
    // saves and the canvas commits each edit.
    result.current.hydratedBaselineRef.current = { nodeCount: 3, edgeCount: 2 };
    rerender({ workflow, nodes: [], edges: [] });
    result.current.hydratedBaselineRef.current = { nodeCount: 2, edgeCount: 1 };
    rerender({ workflow, nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);
  });

  it("holds a save back after showWorkflow-style baseline writes until the canvas commits", () => {
    const { result, rerender } = mount(startEndWorkflow());
    rerender({ workflow: startEndWorkflow(), nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);

    act(() => result.current.setHydratedBaseline({ nodeCount: 14, edgeCount: 13 }));
    expect(result.current.canvasMatchesBaseline()).toBe(false);

    rerender({ workflow: startEndWorkflow(), nodes: [], edges: [] });
    expect(result.current.canvasMatchesBaseline()).toBe(true);
  });
});

describe("preserveCanvasRuntimeState", () => {
  it("carries canvas-only data across and lets persisted fields win", () => {
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 1 },
        data: { label: "Renamed", config: { url: "b" } },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: {
          label: "Old",
          config: { url: "a" },
          executionStatus: "error",
          branchCount: 3,
        },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]?.data).toEqual({
      label: "Renamed",
      config: { url: "b" },
      executionStatus: "error",
      branchCount: 3,
    });
  });

  it("leaves nodes the reload introduced untouched", () => {
    const loaded = [
      {
        id: "n2",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: {}, executionStatus: "success" },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).toBe(loaded[0]);
  });

  it("keeps the previous node object when persisted content is unchanged", () => {
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { label: "Call", config: { url: "a", method: "GET" } },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        measured: { width: 200, height: 80 },
        selected: true,
        data: {
          label: "Call",
          config: { method: "GET", url: "a" },
          executionStatus: "success",
        },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).toBe(previous[0]);
  });

  it("keeps the previous node object for an undo-style entry sharing config", () => {
    const config = { url: "a" };
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { config },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { config },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).toBe(previous[0]);
  });

  it("returns a new object storing the loaded frame size while keeping measurement", () => {
    const loaded = [
      {
        id: "f1",
        type: "group",
        position: { x: 0, y: 0 },
        width: 400,
        height: 300,
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "f1",
        type: "group",
        position: { x: 0, y: 0 },
        width: 300,
        height: 300,
        measured: { width: 300, height: 300 },
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).not.toBe(previous[0]);
    expect(merged[0]?.width).toBe(400);
    expect(merged[0]?.measured).toEqual({ width: 300, height: 300 });
  });

  it("keeps measurement, selection and canvas-only data when config changes", () => {
    const loadedConfig = { url: "b" };
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { config: loadedConfig },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        measured: { width: 200, height: 80 },
        selected: true,
        data: {
          config: { url: "a" },
          executionStatus: "success",
        },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).not.toBe(previous[0]);
    expect(merged[0]?.measured).toEqual({ width: 200, height: 80 });
    expect(merged[0]?.selected).toBe(true);
    expect(merged[0]?.data.config).toBe(loadedConfig);
    expect(merged[0]?.data.executionStatus).toBe("success");
    expect(merged[0]?.data).not.toBe(previous[0]?.data);
  });

  it("keeps measurement when only position changes", () => {
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 5, y: 6 },
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        measured: { width: 200, height: 80 },
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).not.toBe(previous[0]);
    expect(merged[0]?.position).toEqual({ x: 5, y: 6 });
    expect(merged[0]?.measured).toEqual({ width: 200, height: 80 });
  });

  it("omits selected when the previous node was not selected", () => {
    const loaded = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { config: { url: "b" } },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "n1",
        type: "http-request",
        position: { x: 1, y: 2 },
        data: { config: { url: "a" } },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect("selected" in (merged[0] ?? {})).toBe(false);
  });

  it("keeps identity only for unchanged nodes in a mixed list", () => {
    const loaded = [
      {
        id: "unchanged",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: { url: "a" } },
      },
      {
        id: "changed",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: { url: "b" } },
      },
      {
        id: "new",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: {} },
      },
    ] as Node<WorkflowCanvasNodeData>[];
    const previous = [
      {
        id: "unchanged",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: { url: "a" }, executionStatus: "success" },
      },
      {
        id: "changed",
        type: "http-request",
        position: { x: 0, y: 0 },
        data: { config: { url: "a" }, executionStatus: "error" },
      },
    ] as Node<WorkflowCanvasNodeData>[];

    const merged = preserveCanvasRuntimeState(loaded, previous);

    expect(merged[0]).toBe(previous[0]);
    expect(merged[1]).not.toBe(previous[1]);
    expect(merged[1]?.data.executionStatus).toBe("error");
    expect(merged[2]).toBe(loaded[2]);
  });
});
