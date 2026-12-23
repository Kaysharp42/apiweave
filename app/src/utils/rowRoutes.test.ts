import { describe, it, expect } from "vitest";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { absoluteNodePosition, nodesById } from "./canvasGroups";
import { rowEdgePath } from "./rowEdgePath";
import { routeRowEdges } from "./rowRoutes";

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

/** `a1`..`c3`: row letter, then column. */
function grid(parentId?: string): CanvasNode[] {
  return ["a", "b", "c"].flatMap((row, r) =>
    COLUMNS.map((x, c) =>
      step(`${row}${c + 1}`, x, ROWS[r]!, parentId ? { parentId } : {}),
    ),
  );
}

const edge = (source: string, target: string): CanvasEdge =>
  ({ id: `${source}-${target}`, source, target }) as CanvasEdge;

/** Points along the `M`, `L` and `Q` commands `rowEdgePath` writes. */
function sample(path: string): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let at = { x: 0, y: 0 };
  for (const [, command, args] of path.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const n = args!.trim().split(/[ ,]+/).map(Number);
    const end = { x: n.at(-2)!, y: n.at(-1)! };
    const control = command === "Q" ? { x: n[0]!, y: n[1]! } : null;
    for (let i = 0; command !== "M" && i <= 100; i++) {
      const t = i / 100;
      const u = 1 - t;
      points.push(
        control
          ? {
              x: u * u * at.x + 2 * u * t * control.x + t * t * end.x,
              y: u * u * at.y + 2 * u * t * control.y + t * t * end.y,
            }
          : { x: u * at.x + t * end.x, y: u * at.y + t * end.y },
      );
    }
    at = end;
  }
  return points;
}

/** Route the graph, and check every routed path stays off the other steps. */
function routesClearOfSteps(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const routes = routeRowEdges(nodes, edges);
  const byId = nodesById(nodes);
  for (const { id, source, target } of edges) {
    const route = routes.get(id);
    if (!route) continue;
    const from = absoluteNodePosition(byId.get(source)!, byId);
    const to = absoluteNodePosition(byId.get(target)!, byId);
    const [path] = rowEdgePath(
      { x: from.x + NODE_W, y: from.y + NODE_H / 2 },
      { x: to.x, y: to.y + NODE_H / 2 },
      route,
    );
    const hit = nodes
      .filter((n) => n.type !== "group" && n.id !== source && n.id !== target)
      .find((n) => {
        const { x, y } = absoluteNodePosition(n, byId);
        return sample(path).some(
          (p) =>
            p.x > x && p.x < x + n.width! && p.y > y && p.y < y + n.height!,
        );
      });
    expect(hit?.id, `${id} passes under it`).toBeUndefined();
  }
  return routes;
}

describe("routeRowEdges", () => {
  it("runs a wrap to the next row through the gap, and leaves other edges alone", () => {
    const routes = routesClearOfSteps(grid(), [
      edge("a3", "b1"),
      edge("a1", "a2"),
      edge("b1", "a3"),
    ]);
    expect([...routes]).toEqual([["a3-b1", { gapY: 138 }]]);
  });

  it("drops an edge skipping a clear row straight to the gap above its target", () => {
    const routes = routesClearOfSteps(grid(), [edge("a3", "c1")]);
    expect(routes.get("a3-c1")).toEqual({ gapY: 318 });
  });

  it("takes an edge down the left side when the row between blocks both legs", () => {
    // Row b reaches under a3's way out and over c1's way in.
    const nodes = grid().map((n) =>
      n.id === "b1"
        ? step("b1", -40, ROWS[1]!)
        : n.id === "b3"
          ? step("b3", 800, ROWS[1]!)
          : n,
    );
    const routes = routesClearOfSteps(nodes, [edge("a3", "c1")]);
    expect(routes.get("a3-c1")).toEqual({
      gapY: 138,
      back: { leftX: -100, targetGapY: 318 },
    });
  });

  it("needs one run past a row of stacked branches that reads as two bands", () => {
    const nodes = [
      step("up1", 0, 0),
      step("up2", 370, 0),
      step("low1", 0, 156),
      step("low2", 370, 156),
      step("next", 0, 336),
    ];
    const routes = routesClearOfSteps(nodes, [edge("up2", "next")]);
    expect(routes.get("up2-next")).toEqual({ gapY: 294 });
  });

  it("spreads edges that share a gap", () => {
    const routes = routesClearOfSteps(grid(), [
      edge("a2", "b1"),
      edge("a3", "b1"),
    ]);
    expect([...routes.values()].map((r) => "gapY" in r && r.gapY)).toEqual([133, 143]);
  });

  it("keeps the curve when a leg would cross a step", () => {
    const nodes = [
      step("source", 0, 0),
      step("below", 100, 150),
      step("tall", 700, 0, { height: 260 }),
      step("target", 0, 400),
    ];
    const routes = routesClearOfSteps(nodes, [
      edge("source", "target"),
      edge("tall", "target"),
    ]);
    expect([...routes.keys()]).toEqual(["tall-target"]);
  });

  it("uses the rows inside a frame for two of its members", () => {
    const frame = {
      id: "frame",
      type: "group",
      position: { x: 1000, y: 1000 },
      width: 1100,
      height: 500,
      data: {},
    } as CanvasNode;
    const routes = routesClearOfSteps(
      [frame, ...grid("frame")],
      [edge("a3", "c1")],
    );
    expect(routes.get("a3-c1")).toEqual({ gapY: 1318 });
  });

  it("leaves and enters an open frame sideways by turning outside it", () => {
    const frame = {
      id: "frame",
      type: "group",
      position: { x: 0, y: 0 },
      width: 1100,
      height: 500,
      data: {},
    } as CanvasNode;
    const members = grid("frame").filter(({ id }) => id !== "c3");
    const nodes = [step("before", -400, 200), frame, ...members, step("after", 1200, 200)];
    const routes = routesClearOfSteps(nodes, [
      edge("before", "a1"),
      edge("c2", "after"),
      // Steps stand between this one and the way out.
      edge("a1", "after"),
    ]);

    expect([...routes]).toEqual([
      ["before-a1", { turnX: -60 }],
      ["c2-after", { turnX: 1150 }],
    ]);
  });
});
