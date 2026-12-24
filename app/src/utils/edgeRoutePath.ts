import type { EdgeRoute } from "../types/EdgeRoute";

const RADIUS = 16;

type Point = { x: number; y: number };

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** The point `length` along the way from `from` to `to`. */
function toward(from: Point, to: Point, length: number): Point {
  const t = length / (distance(from, to) || 1);
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

/** The corners of a route, its two ends included. */
function cornersOf(source: Point, target: Point, route: EdgeRoute): Point[] {
  const points = [source];
  let y = source.y;
  for (let i = 0; i < route.length; i += 2) {
    const x = route[i]!;
    const next = route[i + 1] ?? target.y;
    points.push({ x, y }, { x, y: next });
    y = next;
  }
  points.push(target);
  return points;
}

/**
 * The orthogonal path of a routed edge, with its label point:
 * `[path, labelX, labelY]`, as `getBezierPath` returns it.
 */
export function edgeRoutePath(
  source: Point,
  target: Point,
  route: EdgeRoute,
): [path: string, labelX: number, labelY: number] {
  const points = cornersOf(source, target, route);

  let path = `M${source.x},${source.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const radius = Math.min(
      RADIUS,
      distance(before, corner) / 2,
      distance(corner, after) / 2,
    );
    const start = toward(corner, before, radius);
    const end = toward(corner, after, radius);
    path += ` L${start.x},${start.y} Q${corner.x},${corner.y} ${end.x},${end.y}`;
  }
  path += ` L${target.x},${target.y}`;

  let remaining =
    points.slice(1).reduce((sum, p, i) => sum + distance(points[i]!, p), 0) / 2;
  let label = source;
  for (let i = 1; i < points.length; i++) {
    const length = distance(points[i - 1]!, points[i]!);
    if (remaining <= length) {
      label = toward(points[i - 1]!, points[i]!, remaining);
      break;
    }
    remaining -= length;
  }

  return [path, label.x, label.y];
}
