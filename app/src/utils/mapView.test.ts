import { applyEdgeChanges, applyNodeChanges } from "@xyflow/react";
import type { EdgeChange, NodeChange } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { isMapEdgeId, mapView, toRealChanges, toRealEdgeChanges } from "./mapView";

const step = (id: string, parentId?: string, type = "http-request"): CanvasNode => ({
  id,
  type,
  position: { x: 40, y: 40 },
  measured: { width: 280, height: 72 },
  ...(parentId ? { parentId, extent: "parent" as const } : {}),
  data: { label: id, config: {} },
});
const frame = (id: string): CanvasNode => ({
  id,
  type: "group",
  position: { x: 900, y: 900 },
  width: 700,
  height: 300,
  data: { label: id, config: {} },
});
const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, target });

const nodes: CanvasNode[] = [
  frame("a"),
  frame("b"),
  frame("open"),
  step("a1", "a"),
  step("a2", "a"),
  step("b1", "b"),
  step("b2", "b"),
  step("o1", "open"),
  step("o2", "open"),
  step("loose"),
  step("memo", undefined, "note"),
];
const edges = [
  edge("loose", "a1"),
  edge("a1", "a2"),
  edge("a1", "b1"),
  edge("a2", "b2"),
  edge("b2", "o1"),
  edge("o1", "o2"),
];
for (const [id, executionStatus] of [["a1", "error"], ["loose", "success"]] as const) {
  nodes.find((n) => n.id === id)!.data.executionStatus = executionStatus;
}
const openIds: ReadonlySet<string> = new Set(["open"]);

/** What `canvasToWorkflow` saves of a node. */
const saved = (all: readonly CanvasNode[]) =>
  all.map(({ id, type, position, parentId, width, height, data }) => ({
    id,
    type,
    position,
    parentId,
    width,
    height,
    data,
  }));

const changesFor = (node: CanvasNode): NodeChange<CanvasNode>[] => [
  { id: node.id, type: "position", position: { x: -999, y: -999 }, dragging: true },
  { id: node.id, type: "dimensions", dimensions: { width: 11, height: 12 }, resizing: true, setAttributes: true },
  { id: node.id, type: "dimensions", dimensions: { width: 11, height: 12 } },
  { id: node.id, type: "select", selected: true },
  { id: node.id, type: "replace", item: { ...node, data: { ...node.data, label: "renamed" } } },
  { type: "add", item: { ...node } },
  { id: node.id, type: "remove" },
];

describe("mapView", () => {
  const view = mapView(nodes, edges, openIds);
  const byId = new Map(view.nodes.map((n) => [n.id, n]));

  it("folds closed chapters and merges their edges", () => {
    expect(byId.get("a")).toMatchObject({ width: 300, height: 132, draggable: false, data: { folded: true } });
    // The card's status colours the edges leaving it.
    expect(byId.get("a")!.data.executionStatus).toBe("error");
    expect(view.nodes.filter((n) => n.hidden).map((n) => n.id)).toEqual(["a1", "a2", "b1", "b2"]);
    expect(view.edges.map((e) => [e.source, e.target])).toEqual([
      ["loose", "a"],
      ["a", "b"],
      ["b", "o1"],
      ["o1", "o2"],
    ]);
    expect(view.edges.at(-1)).toBe(edges.at(-1));
    expect(view.edges.filter((e) => isMapEdgeId(e.id))).toHaveLength(3);
    // A member of the open chapter is drawn exactly as it is saved.
    expect(byId.get("o1")).toBe(nodes.find((n) => n.id === "o1"));

    const boxes = ["a", "b", "open", "loose"].map((id) => {
      const n = byId.get(id)!;
      return { ...n.position, w: n.width ?? 280, h: n.height ?? 72 };
    });
    const overlaps = boxes.flatMap((p, i) =>
      boxes.slice(i + 1).filter((q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h),
    );
    expect(overlaps).toEqual([]);
    expect(byId.get("memo")!.position.y).toBeGreaterThan(Math.max(...boxes.map((b) => b.y + b.h)));

    // Nothing moved, so React Flow is handed the same objects again.
    mapView(nodes, edges, openIds).nodes.forEach((n, i) => expect(n).toBe(view.nodes[i]));
    const unframed = [step("loose")];
    expect(mapView(unframed, [], openIds).nodes).toBe(unframed);
  });

  it("never lets a drawn value reach the saved nodes", () => {
    for (const drawnNode of view.nodes) {
      const id = drawnNode.id;
      const real = nodes.find((n) => n.id === id)!;
      const inOpen = real.parentId === "open";
      for (const change of changesFor(drawnNode)) {
        const next = applyNodeChanges(toRealChanges([change], nodes, openIds), nodes);
        let expected = saved(nodes);
        const only = (patch: Partial<CanvasNode>) =>
          (expected = saved(nodes.map((n) => (n.id === id ? { ...n, ...patch } : n))));
        const renamed = { data: { ...real.data, label: "renamed" } };
        // The real edits: moving or resizing inside an open chapter, renaming, deleting what is on screen.
        if (change.type === "position" && inOpen) only({ position: { x: -999, y: -999 } });
        if (change.type === "dimensions" && change.setAttributes && inOpen) only({ width: 11, height: 12 });
        if (change.type === "replace") only(renamed);
        if (change.type === "remove" && !["a", "b"].includes(id) && !drawnNode.hidden) {
          expected = expected.filter((n) => n.id !== id);
        }
        if (change.type === "add") expected = [...expected, saved([real])[0]!];
        expect(saved(next), `${change.type} of ${id}`).toStrictEqual(expected);
      }
    }
  });

  it("never lets a merged edge change the saved edges", () => {
    for (const drawnEdge of view.edges.filter((e) => isMapEdgeId(e.id))) {
      const changes: EdgeChange<CanvasEdge>[] = [
        { id: drawnEdge.id, type: "select", selected: true },
        { id: drawnEdge.id, type: "replace", item: drawnEdge },
        { type: "add", item: drawnEdge },
        { id: drawnEdge.id, type: "remove" },
      ];
      expect(applyEdgeChanges(toRealEdgeChanges(changes), edges)).toEqual(edges);
    }
  });
});
