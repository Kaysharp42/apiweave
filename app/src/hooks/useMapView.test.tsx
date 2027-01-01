import { act, renderHook } from "@testing-library/react";
import { useEdgesState, useNodesState } from "@xyflow/react";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import useMapViewStore from "../stores/MapViewStore";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { useMapView } from "./useMapView";

const step = (id: string, parentId: string, x: number): CanvasNode => ({
  id,
  type: "delay",
  parentId,
  position: { x, y: 40 },
  data: { label: id, config: {} },
});
const frame = (id: string, x: number): CanvasNode => ({
  id,
  type: "group",
  position: { x, y: 500 },
  width: 700,
  height: 200,
  data: { label: id, config: { auto: true } },
});
const NODES = [frame("one", 0), frame("two", 900), step("a", "one", 20), step("b", "one", 320), step("c", "two", 20)];
const LOOSE: CanvasNode[] = [{ id: "a", type: "delay", position: { x: 0, y: 0 }, data: { label: "a", config: {} } }];
const EDGES: CanvasEdge[] = [
  { id: "ab", source: "a", target: "b" },
  { id: "bc", source: "b", target: "c" },
];

function useHarness(initial: CanvasNode[] = NODES) {
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(initial);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CanvasEdge>(EDGES);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const map = useMapView({
    workflowId: "wf",
    isMap: true,
    nodes,
    edges,
    nodesRef,
    onNodesChange,
    onEdgesChange,
    setNodes,
    setEdges,
    instanceRef: useRef(null),
    rootRef: useRef(null),
    selectedNodeRef: useRef(null),
    glide: () => 0,
  });
  return { nodes, setNodes, map };
}

const places = (nodes: readonly CanvasNode[]) =>
  nodes.map(({ id, parentId, position }) => ({ id, parentId, position }));

describe("useMapView", () => {
  it("puts a new step where it was dropped when the map has no chapters", () => {
    const { result } = renderHook(() => useHarness(LOOSE));
    const added = { id: "new", type: "delay", position: { x: 33, y: 444 }, data: { label: "new", config: {} } };

    expect(result.current.map.placeNode(LOOSE, added)).toEqual([...LOOSE, added]);
  });

  it("keeps every other saved position when a step is dragged inside an open chapter", () => {
    useMapViewStore.setState({ openByWorkflow: { wf: new Set(["one"]) } });
    const { result } = renderHook(useHarness);
    const before = places(result.current.nodes);

    const position = { x: 60, y: 90 };
    act(() => result.current.map.onNodesChange([{ id: "a", type: "position", position, dragging: false }]));
    act(() => result.current.setNodes((current) => result.current.map.dropNode(current, { ...current.find((n) => n.id === "a")! })));

    expect(places(result.current.nodes)).toEqual(before.map((node) => (node.id === "a" ? { ...node, position } : node)));
  });
});
