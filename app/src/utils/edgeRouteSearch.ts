import type { EdgeRoute } from "../types/EdgeRoute";
import type { RouteBox } from "../types/RouteBox";
import type { RouteEnds } from "../types/RouteEnds";
import type { RouteLines } from "../types/RouteLines";
import { middle, RUN_CLEAR } from "./edgeRouteLines";

/** What a turn costs, in pixels of length. */
const TURN = 120;
/** Extra for turning inside a frame the edge is on its way out of, or into. */
const INSIDE = 200;
/**
 * Steps tried before giving up. Nearly every route is found within 150, while an
 * edge with no way through a crowded row would try over 100,000.
 */
const MAX_STEPS = 2000;

type Axis = 0 | 1;
const LEVEL: Axis = 0;
const UPRIGHT: Axis = 1;

interface Step {
  /** Cost so far. */
  cost: number;
  /** Cost so far and the least that can be left. */
  total: number;
  order: number;
  xi: number;
  yi: number;
  axis: Axis;
  from: Step | undefined;
  done: boolean;
}

interface Search {
  ends: RouteEnds;
  lines: RouteLines;
  heap: Step[];
  /** The cheapest cost each crossing has been reached at, per direction. */
  best: Map<number, number>;
  order: number;
}

const before = (a: Step, b: Step) =>
  a.total < b.total || (a.total === b.total && a.order < b.order);

/** A binary heap of the steps still to try, cheapest first. */
function push(heap: Step[], step: Step): void {
  let i = heap.length;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!before(step, heap[parent]!)) break;
    heap[i] = heap[parent]!;
    i = parent;
  }
  heap[i] = step;
}

function cheaperChild(heap: readonly Step[], i: number): number {
  const child = 2 * i + 1;
  const next = child + 1;
  return next < heap.length && before(heap[next]!, heap[child]!) ? next : child;
}

function pop(heap: Step[]): Step {
  const first = heap[0]!;
  const last = heap.pop()!;
  if (heap.length === 0) return first;
  let i = 0;
  while (2 * i + 1 < heap.length) {
    const child = cheaperChild(heap, i);
    if (!before(heap[child]!, last)) break;
    heap[i] = heap[child]!;
    i = child;
  }
  heap[i] = last;
  return first;
}

const stateKey = ({ lines }: Search, { xi, yi, axis }: Step) =>
  (xi * lines.ys.length + yi) * 2 + axis;

function offer(search: Search, step: Step): void {
  const { ends, lines, best } = search;
  step.total = step.cost;
  if (!step.done) {
    const key = stateKey(search, step);
    if (step.cost >= (best.get(key) ?? Infinity)) return;
    best.set(key, step.cost);
    step.total +=
      Math.abs(ends.target.left - lines.xs[step.xi]!.x) +
      Math.abs(middle(ends.target) - lines.ys[step.yi]!.y);
  }
  step.order = search.order++;
  push(search.heap, step);
}

/** Whether `x` is still inside a frame the edge is on its way out of, or into. */
function turnsInside(
  { scene, source, target }: RouteEnds,
  box: RouteBox,
  x: number,
): boolean {
  if (source.parentId === target.parentId) return false;
  const frame = scene.boxes.get(box.parentId ?? "");
  return frame !== undefined && x > frame.left && x < frame.right;
}

/** The leg between a box and the line at `x`, clear whatever height its handle is. */
function legCost(ends: RouteEnds, box: RouteBox, x: number): number | undefined {
  const out = box === ends.source;
  const side = out ? box.right : box.left;
  if (out ? x <= side : x >= side) return undefined;
  const [low, high] = [Math.min(side, x), Math.max(side, x)];
  if (!ends.clear(low, high, box.top, box.bottom, RUN_CLEAR, 0)) return undefined;
  return Math.abs(x - side) + (turnsInside(ends, box, x) ? INSIDE : 0);
}

/**
 * A turn, plus what breaks ties: the preferred line, then the run nearest the
 * source. A wrap then goes down in the margin, not between the steps of the rows
 * it passes.
 */
function turnCost({ ends, lines }: Search, { xi, yi }: Step): number {
  const fromSource = Math.abs(lines.ys[yi]!.y - middle(ends.source));
  return TURN + lines.xs[xi]!.rank + fromSource * 1e-4;
}

/** Try the next crossing along one axis. */
function move(search: Search, step: Step, axis: Axis, by: 1 | -1): void {
  const { xs, ys } = search.lines;
  const xi = step.xi + (axis === LEVEL ? by : 0);
  const yi = step.yi + (axis === UPRIGHT ? by : 0);
  if (!xs[xi] || !ys[yi]) return;
  const [a, b] = [xs[step.xi]!.x, xs[xi]!.x];
  const [c, d] = [ys[step.yi]!.y, ys[yi]!.y];
  const free = search.ends.clear(
    Math.min(a, b),
    Math.max(a, b),
    Math.min(c, d),
    Math.max(c, d),
    RUN_CLEAR,
    RUN_CLEAR,
    RUN_CLEAR,
  );
  if (!free) return;
  const turn = step.axis === axis ? 0 : turnCost(search, step);
  const cost = step.cost + Math.abs(b - a) + Math.abs(d - c) + turn;
  offer(search, { ...step, cost, xi, yi, axis, from: step });
}

/** Finish here if this is at the target's height with a clear way in. */
function arrive(search: Search, step: Step): void {
  const { ends, lines } = search;
  if (lines.ys[step.yi]!.y !== middle(ends.target)) return;
  const leg = legCost(ends, ends.target, lines.xs[step.xi]!.x);
  if (leg === undefined) return;
  // Ranked even with no turn: handles level with each other need not be drawn so.
  const turn =
    step.axis === UPRIGHT
      ? turnCost(search, step)
      : lines.xs[step.xi]!.rank;
  offer(search, { ...step, cost: step.cost + leg + turn, from: step, done: true });
}

function expand(search: Search, step: Step): void {
  arrive(search, step);
  move(search, step, UPRIGHT, -1);
  move(search, step, UPRIGHT, 1);
  if (!search.lines.ys[step.yi]!.run) return;
  move(search, step, LEVEL, -1);
  move(search, step, LEVEL, 1);
}

/** The steps of the path found, from its first. */
function pathTo(last: Step): Step[] {
  const steps: Step[] = [];
  for (let step = last.from; step; step = step.from) steps.push(step);
  return steps.reverse();
}

/** The lines a path runs along between its two legs: x, y, x, ..., x. */
function routeOf({ lines }: Search, steps: readonly Step[]): EdgeRoute {
  const route: number[] = [];
  for (const { xi, yi, axis } of steps.slice(1)) {
    const upright = route.length % 2 === 0;
    if (upright !== (axis === UPRIGHT)) continue;
    route.push(upright ? lines.xs[xi]!.x : lines.ys[yi]!.y);
  }
  // Ending level, or never upright: the last x is where the way in starts.
  if (route.length % 2 === 0) route.push(lines.xs[steps.at(-1)!.xi]!.x);
  return route;
}

function start(search: Search): void {
  const { ends, lines } = search;
  const yi = lines.ys.findIndex(({ y }) => y === middle(ends.source));
  lines.xs.forEach(({ x }, xi) => {
    const cost = legCost(ends, ends.source, x);
    if (cost === undefined) return;
    const at = { cost, total: 0, order: 0, xi, yi, axis: LEVEL };
    offer(search, { ...at, from: undefined, done: false });
  });
}

/** A* over the crossings of the lines: the shortest way with the fewest turns. */
export function searchRoute(
  ends: RouteEnds,
  lines: RouteLines,
): EdgeRoute | undefined {
  const search: Search = { ends, lines, heap: [], best: new Map(), order: 0 };
  start(search);
  for (let tried = 0; tried < MAX_STEPS && search.heap.length > 0; tried++) {
    const step = pop(search.heap);
    if (step.done) return routeOf(search, pathTo(step));
    if (step.cost <= search.best.get(stateKey(search, step))!) {
      expand(search, step);
    }
  }
  return undefined;
}
