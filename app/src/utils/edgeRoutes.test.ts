import { describe, it, expect } from "vitest";
import { getBezierPath, Position } from "@xyflow/react";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { autoLayoutRootNodes } from "./autoLayout";
import { regroupCanvas } from "./canvasChapters";
import { absoluteNodePosition, nodesById } from "./canvasGroups";
import { edgeRoutePath } from "./edgeRoutePath";
import { routeEdges } from "./edgeRoutes";
import { mapView } from "./mapView";

const NODE_W = 280;
const NODE_H = 96;
/** Three columns 90px apart, three rows 84px apart. */
const COLUMNS = [0, 370, 740];
const ROWS = [0, 180, 360];

function step(
  id: string,
  x: number,
  y: number,
  extra: Partial<CanvasNode> = {},
): CanvasNode {
  return {
    id,
    type: "http-request",
    position: { x, y },
    width: NODE_W,
    height: NODE_H,
    data: {},
    ...extra,
  } as CanvasNode;
}

const frame = (id: string, x: number, y: number) =>
  step(id, x, y, { type: "group", width: 1076, height: 512 });

/** `a1`..`c3`: row letter, then column. In a frame, padded 28px. */
function grid(parentId?: string, prefix = ""): CanvasNode[] {
  const pad = parentId ? 28 : 0;
  return ["a", "b", "c"].flatMap((row, r) =>
    COLUMNS.map((x, c) =>
      step(
        `${prefix}${row}${c + 1}`,
        x + pad,
        ROWS[r]! + pad,
        parentId ? { parentId } : {},
      ),
    ),
  );
}

const edge = (source: string, target: string): CanvasEdge =>
  ({ id: `${source}-${target}`, source, target }) as CanvasEdge;

/** Whole numbers below a limit, the same on every run. */
function seeded(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
}

/** Points along the `M`, `L`, `Q` and `C` commands of a path. */
function sample(path: string): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let at = [0, 0];
  for (const [, command, args] of path.matchAll(/([MLQC])([^MLQC]+)/g)) {
    const n = args!.trim().split(/[ ,]+/).map(Number);
    for (let i = 0; command !== "M" && i <= 200; i++) {
      // De Casteljau over the control points of this command.
      let hull = [...at, ...n];
      while (hull.length > 2) {
        const t = i / 200;
        hull = hull.slice(2).map((v, j) => hull[j]! * (1 - t) + v * t);
      }
      points.push({ x: hull[0]!, y: hull[1]! });
    }
    at = n.slice(-2);
  }
  return points;
}

/** Route the graph, and check every edge, curve or not, stays off the other boxes. */
function routed(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const routes = routeEdges(nodes, edges);
  const byId = nodesById(nodes);
  const box = (node: CanvasNode) => {
    const { x, y } = absoluteNodePosition(node, byId);
    return { x, y, right: x + node.width!, bottom: y + node.height! };
  };
  for (const { id, source, target } of edges) {
    const from = box(byId.get(source)!);
    const to = box(byId.get(target)!);
    const a = { x: from.right, y: (from.y + from.bottom) / 2 };
    const b = { x: to.x, y: (to.y + to.bottom) / 2 };
    const route = routes.get(id);
    const [path] = route
      ? edgeRoutePath(a, b, route)
      : getBezierPath({
          sourceX: a.x,
          sourceY: a.y,
          sourcePosition: Position.Right,
          targetX: b.x,
          targetY: b.y,
          targetPosition: Position.Left,
        });
    // The frames holding the ends may be crossed; the ends themselves not.
    const frames = [byId.get(source)!.parentId, byId.get(target)!.parentId];
    const points = sample(path);
    const hit = nodes
      .filter((node) => !frames.includes(node.id))
      .find((node) => {
        const r = box(node);
        return points.some(
          (p) => p.x > r.x && p.x < r.right && p.y > r.y && p.y < r.bottom,
        );
      });
    expect(hit?.id, `${id} passes under it`).toBeUndefined();
  }
  return routes;
}

describe("routeEdges", () => {
  it("wraps to the next row through the gap, and leaves a clear curve alone", () => {
    const routes = routed(grid(), [edge("a3", "b1"), edge("a1", "a2")]);
    expect([...routes]).toEqual([["a3-b1", [1040, 138, -20]]]);
  });

  it("goes round a step standing between two of the same row", () => {
    const route = routed(grid(), [edge("b1", "b3")]).get("b1-b3");
    expect(route).toEqual([300, 138, 720]);
  });

  it("routes an edge going back up", () => {
    expect(routed(grid(), [edge("c2", "a2")]).has("c2-a2")).toBe(true);
  });

  it("reaches a distant row past rows that block both legs", () => {
    const nodes = grid().map((node) =>
      node.id === "b1"
        ? step("b1", -40, ROWS[1]!)
        : node.id === "b3"
          ? step("b3", 800, ROWS[1]!)
          : node,
    );
    const route = routed(nodes, [edge("a3", "c1")]).get("a3-c1");
    expect(route).toEqual([1040, 138, -60]);
  });

  it("turns halfway outside an open frame on the way out or in", () => {
    const nodes = [
      step("before", -400, 208),
      frame("f", 0, 0),
      ...grid("f").filter(({ id }) => id !== "c3"),
      step("after", 1200, 208),
    ];
    const routes = routed(nodes, [edge("before", "b1"), edge("b3", "after")]);
    expect([...routes.values()]).toEqual([[-60], [1138]]);
  });

  it("enters an open frame in a lower row without crossing a card beside it", () => {
    const nodes = [
      step("start", 1200, 0),
      step("card", 1200, 200, { type: "group" }),
      frame("f", 0, 400),
      ...grid("f"),
    ];
    expect(routed(nodes, [edge("start", "b1")]).has("start-b1")).toBe(true);
  });

  it("joins members of two open frames", () => {
    const nodes = [
      frame("f", 0, 0),
      frame("g", 0, 600),
      ...grid("f"),
      ...grid("g", "g"),
    ];
    const routes = routed(nodes, [edge("b2", "gb2"), edge("a3", "ga1")]);
    expect(routes.size).toBe(2);
  });

  it("stays inside the frame holding both ends", () => {
    const nodes = [frame("f", 1000, 1000), ...grid("f")];
    const route = routed(nodes, [edge("c3", "a1")]).get("c3-a1")!;
    route.forEach((value, i) => {
      expect(value).toBeGreaterThan(1000);
      expect(value).toBeLessThan(1000 + (i % 2 ? 512 : 1076));
    });
  });

  it("draws a fan-out as one trunk, and unrelated edges side by side", () => {
    const fan = routed(grid(), [edge("a3", "b1"), edge("a3", "b2")]);
    expect([...fan.values()].map((route) => route[1])).toEqual([138, 138]);

    const apart = routed(grid(), [edge("a2", "b1"), edge("a3", "b2")]);
    expect([...apart.values()].map((route) => route[1])).toEqual([133, 143]);
  });

  it("gives up quickly on edges with no way through a crowded row", () => {
    const random = seeded(11);
    const count = 200;
    const nodes = Array.from({ length: count }, (_, i) =>
      step(`n${i}`, i * 320 + random(150), random(150), { width: 240, height: 110 }),
    );
    const edges = nodes.slice(1).map((_, i) => edge(`n${i}`, `n${i + 1}`));
    for (let i = 0; i < count / 3; i++) {
      edges.push(edge(`n${random(count)}`, `n${random(count)}`));
    }
    const started = performance.now();
    routeEdges(nodes, edges);
    // Under 100ms; seconds when a search may try every crossing.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("keeps every line off every box in laid-out forks, joins, skips and loops", () => {
    const random = seeded(1);
    for (let graph = 0; graph < 24; graph++) {
      const nodes = Array.from({ length: 20 + random(70) }, (_, i) =>
        step(`n${i}`, 0, 0, { width: 180 + random(140), height: 48 + random(90) }),
      );
      const edges = nodes.slice(1).flatMap((_, i) => {
        const lines = [edge(`n${Math.max(0, i - random(5) * random(5))}`, `n${i + 1}`)];
        if (random(8) === 0) lines.push(edge(`n${random(i + 1)}`, `n${i + 1}`));
        if (random(25) === 0) lines.push(edge(`n${i + 1}`, `n${random(i + 1)}`));
        return lines;
      });
      routed(autoLayoutRootNodes(nodes, edges, "rows"), edges);
      routed(autoLayoutRootNodes(nodes, edges, "line"), edges);

      const map = autoLayoutRootNodes(regroupCanvas("map", nodes, edges), edges, "map");
      const chapters = map.filter((node) => node.type === "group");
      const view = mapView(map, edges, new Set(chapters.filter((_, i) => i % 3 === 0).map((node) => node.id)));
      routed(view.nodes.filter((node) => !node.hidden), view.edges);
    }
  });
});
