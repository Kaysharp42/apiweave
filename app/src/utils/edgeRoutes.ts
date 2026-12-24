import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { EdgeRoute } from "../types/EdgeRoute";
import type { RouteEnds } from "../types/RouteEnds";
import type { RouteScene } from "../types/RouteScene";
import type { RoutedEdge } from "../types/RoutedEdge";
import { closeLines, middle, routeLines } from "./edgeRouteLines";
import { routeEnds, routeScene } from "./edgeRouteScene";
import { searchRoute } from "./edgeRouteSearch";
import { spreadRoutes } from "./edgeRouteTracks";

/** How far the curve has to stay off a box to be kept. */
const CURVE_CLEAR = 4;
/** A curve this many times taller than wide cuts across the rows. */
const STEEP = 4;
/** Distance between the points of the curve that are checked. */
const SAMPLE = 16;

const cubic = (t: number, a: number, b: number, c: number, d: number) =>
  (1 - t) ** 3 * a +
  3 * (1 - t) ** 2 * t * b +
  3 * (1 - t) * t ** 2 * c +
  t ** 3 * d;

/**
 * Whether the curve React Flow draws from a right-hand handle to a left-hand
 * one, further right, passes under no box.
 */
function curveIsClear({ source, target, clear }: RouteEnds): boolean {
  const [x1, x2] = [source.right, target.left];
  const [y1, y2] = [middle(source), middle(target)];
  if (Math.abs(y2 - y1) > STEEP * (x2 - x1)) return false;
  if (clear(x1, x2, Math.min(y1, y2), Math.max(y1, y2), CURVE_CLEAR)) return true;
  const half = (x1 + x2) / 2;
  const points = Math.ceil((x2 - x1 + Math.abs(y2 - y1)) / SAMPLE);
  for (let i = 1; i < points; i++) {
    const t = i / points;
    const x = cubic(t, x1, half, half, x2);
    const y = cubic(t, y1, y1, y2, y2);
    if (!clear(x, x, y, y, CURVE_CLEAR)) return false;
  }
  return true;
}

/** Between two places in the same frame, or on the root, a clear curve is best. */
function keepsCurve(ends: RouteEnds): boolean {
  const { source, target } = ends;
  return (
    source.parentId === target.parentId &&
    target.left > source.right &&
    curveIsClear(ends)
  );
}

function routeEdge(
  scene: RouteScene,
  edge: CanvasEdge,
  rooms: Map<number, number>,
): RoutedEdge | undefined {
  const source = scene.boxes.get(edge.source);
  const target = scene.boxes.get(edge.target);
  if (!source || !target || source === target) return undefined;
  const ends = routeEnds(scene, source, target);
  if (keepsCurve(ends)) return undefined;
  const lines = routeLines(ends, rooms);
  const route =
    searchRoute(ends, lines) ??
    searchRoute(ends, closeLines(ends, lines, rooms));
  return (
    route && {
      edge,
      route: [...route],
      heights: [middle(source), middle(target)],
    }
  );
}

/**
 * The edges the default curve would draw under a step, or out of a frame across
 * its rows, and the way each takes through the empty space instead. Read from
 * positions on the canvas alone, so a hand-arranged graph is routed like a
 * laid-out one. An edge with no way through keeps its curve.
 */
export function routeEdges(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): Map<string, EdgeRoute> {
  const scene = routeScene(nodes);
  const rooms = new Map<number, number>();
  const routed = edges.flatMap((edge) => routeEdge(scene, edge, rooms) ?? []);
  spreadRoutes(routed, rooms);
  return new Map(routed.map(({ edge, route }) => [edge.id, route]));
}
