import type { RouteBand } from "../types/RouteBand";
import type { RouteBox } from "../types/RouteBox";
import type { RouteEnds } from "../types/RouteEnds";
import type { RouteLines } from "../types/RouteLines";
import type { RouteRows } from "../types/RouteRows";
import { firstBandBelow } from "./edgeRouteScene";

/** How far a line stands off the box it goes round. */
const STUB = 20;
/** The same above and below a box, when nothing roomier leads through. */
const CLOSE = 12;
/** How far outside the outermost boxes the margins run. */
const MARGIN = 60;
/** Above the first row and below the last. */
const OUTER_GAP = 42;
/** A gap between rows lower than this has no room for a line. */
const MIN_GAP = 24;
/** A gutter narrower than this is not worth a line. */
const GUTTER = 40;
/** Rows searched for gutters, half from each end: more adds little and costs much. */
const GUTTER_ROWS = 8;
const TRIES = 3;
/** How far a run stays off a box. */
export const RUN_CLEAR = 10;

export const middle = (box: RouteBox) => (box.top + box.bottom) / 2;

/** Lines found so far, with the free height around each level one. */
interface Found {
  xs: Map<number, number>;
  ys: Set<number>;
  rooms: Map<number, number>;
}

function addY(found: Found, y: number, room: number): void {
  found.ys.add(y);
  found.rooms.set(y, Math.min(room, found.rooms.get(y) ?? Infinity));
}

function addX(found: Found, x: number, rank = 1): void {
  found.xs.set(x, Math.min(rank, found.xs.get(x) ?? rank));
}

/** The middle of the free space above row `i`; `i` past the last row is below it. False when a line does not fit. */
function addGap(found: Found, { bands }: RouteRows, i: number, most = Infinity): boolean {
  const above = bands[i - 1];
  const below = bands[i];
  const top = above ? above.bottom : below!.top - 2 * OUTER_GAP;
  const bottom = below ? below.top : above!.bottom + 2 * OUTER_GAP;
  if (bottom - top < MIN_GAP) return false;
  addY(found, (top + bottom) / 2, Math.min(bottom - top, most));
  return true;
}

function addGaps(found: Found, rows: RouteRows, from: number, to: number, most?: number): void {
  for (let i = from; i <= to; i++) addGap(found, rows, i, most);
}

/** The nearest gap with room above row `from`, and below row `to`. The outermost always have it. */
function addOuterGaps(found: Found, rows: RouteRows, from: number, to: number): void {
  let above = from;
  while (!addGap(found, rows, above)) above--;
  let below = to + 1;
  while (!addGap(found, rows, below)) below++;
}

/** The row a box stands in. */
const bandOf = (rows: RouteRows, box: RouteBox) =>
  firstBandBelow(rows.bands, box.top);

/**
 * Where an edge can get from one side of a box to a line it can turn onto:
 * just off the side, and past whatever stacks above or below that.
 */
function addExits(
  found: Found,
  rows: RouteRows,
  box: RouteBox,
  side: 1 | -1,
): void {
  const band = rows.bands[bandOf(rows, box)]!;
  let x = (side > 0 ? box.right : box.left) + side * STUB;
  for (let i = 0; i <= TRIES; i++) {
    addX(found, x);
    const blocker = band.boxes.find(
      (other) => other !== box && x > other.left && x < other.right,
    );
    if (!blocker) return;
    x = (side > 0 ? blocker.right : blocker.left) + side * STUB;
  }
}

/** The free x intervals of a row, unbounded at both sides. */
function gutters(band: RouteBand): [number, number][] {
  const free: [number, number][] = [];
  let from = -Infinity;
  for (const box of [...band.boxes].sort((a, b) => a.left - b.left)) {
    if (box.left - from >= GUTTER) free.push([from, box.left]);
    from = Math.max(from, box.right);
  }
  free.push([from, Infinity]);
  return free;
}

/** `x`, or the nearest to it that stands well inside one of the free intervals. */
function nearestSpot(free: readonly [number, number][], x: number): number {
  let best = Infinity;
  for (const [low, high] of free) {
    const spot = Math.min(Math.max(x, low + STUB), high - STUB);
    if (Math.abs(spot - x) < Math.abs(best - x)) best = spot;
  }
  return best;
}

/** In each row between the ends, the free spot nearest the way out and the way in. */
function addGutters(
  found: Found,
  rows: RouteRows,
  [from, to]: [number, number],
  near: number[],
): void {
  const half = GUTTER_ROWS / 2;
  for (let i = from; i <= to; i++) {
    if (i === from + half && to - from >= GUTTER_ROWS) i = to - half + 1;
    const free = gutters(rows.bands[i]!);
    for (const x of near) addX(found, nearestSpot(free, x));
  }
}

/** The inside of the frame both ends are in. */
function addFrameLines(found: Found, frame: RouteBox, rows: RouteRows): void {
  addGaps(found, rows, 1, rows.bands.length - 1);
  const first = rows.bands[0]!.top;
  const last = rows.bands.at(-1)!.bottom;
  addY(found, (frame.top + first) / 2, first - frame.top);
  addY(found, (last + frame.bottom) / 2, frame.bottom - last);
  addX(found, (frame.left + rows.left) / 2);
  addX(found, (rows.right + frame.right) / 2);
}

/** The root canvas, and the rows of any frame one of the ends is in. */
function addRootLines(
  found: Found,
  { scene, source, target }: RouteEnds,
  [from, to]: [number, number],
): void {
  const { root, frames, boxes } = scene;
  addGaps(found, root, from + 1, to);
  addOuterGaps(found, root, from, to);
  addX(found, root.left - MARGIN);
  addX(found, root.right + MARGIN);
  for (const id of [source.parentId, target.parentId]) {
    if (id === undefined) continue;
    const rows = frames.get(id)!;
    // On its way out the line passes other boxes, which may be closer.
    addGaps(found, rows, 1, rows.bands.length - 1, 2 * RUN_CLEAR);
    addX(found, boxes.get(id)!.left - STUB);
    addX(found, boxes.get(id)!.right + STUB);
  }
}

/** Halfway between the two sides, leaving out of any frame only one end is in. */
function addMiddle(found: Found, { scene, source, target }: RouteEnds): void {
  const apart = source.parentId !== target.parentId;
  const outer = (box: RouteBox) =>
    (apart ? scene.boxes.get(box.parentId ?? "") : undefined) ?? box;
  const from = outer(source).right;
  const to = outer(target).left;
  if (to > from) addX(found, (from + to) / 2, 0);
}

/** The frame both ends are in. */
function sharedFrame({ scene, source, target }: RouteEnds): RouteBox | undefined {
  return source.parentId === target.parentId
    ? scene.boxes.get(source.parentId ?? "")
    : undefined;
}

/** `lines`, and ones close around every box in the rows the ends stand in: for when those alone show no way. */
export function closeLines(
  { scene, source, target }: RouteEnds,
  lines: RouteLines,
  rooms: Map<number, number>,
): RouteLines {
  const found: Found = { xs: new Map(), ys: new Set(), rooms };
  for (const { x, rank } of lines.xs) addX(found, x, rank);
  for (const box of [source, target]) {
    const rows = scene.frames.get(box.parentId ?? "") ?? scene.root;
    for (const { left, right, top, bottom } of rows.bands[bandOf(rows, box)]!.boxes) {
      addX(found, left - STUB);
      addX(found, right + STUB);
      addY(found, top - CLOSE, 0);
      addY(found, bottom + CLOSE, 0);
    }
  }
  const ys = new Map(lines.ys.map(({ y, run }) => [y, run]));
  for (const y of found.ys) ys.set(y, true);
  return {
    xs: [...found.xs].map(([x, rank]) => ({ x, rank })).sort((a, b) => a.x - b.x),
    ys: [...ys].map(([y, run]) => ({ y, run })).sort((a, b) => a.y - b.y),
  };
}

/** The lines of one edge, and in `rooms` the free height around the level ones. */
export function routeLines(
  ends: RouteEnds,
  rooms: Map<number, number>,
): RouteLines {
  const { scene, source, target } = ends;
  const frame = sharedFrame(ends);
  const own = (box: RouteBox) =>
    scene.frames.get(box.parentId ?? "") ?? scene.root;
  const rows = frame ? own(source) : scene.root;
  // On the root canvas a member of a frame stands where its frame does.
  const stand = (box: RouteBox) =>
    frame ? box : (scene.boxes.get(box.parentId ?? "") ?? box);
  const bands = [bandOf(rows, stand(source)), bandOf(rows, stand(target))];
  const span: [number, number] = [Math.min(...bands), Math.max(...bands)];

  const found: Found = { xs: new Map(), ys: new Set(), rooms };
  if (frame) addFrameLines(found, frame, rows);
  else addRootLines(found, ends, span);
  addExits(found, own(source), source, 1);
  addExits(found, own(target), target, -1);
  addMiddle(found, ends);
  addGutters(found, rows, span, [source.right + STUB, target.left - STUB]);

  const inside = (x: number) => !frame || (x > frame.left && x < frame.right);
  const ys = new Set([...found.ys, middle(source), middle(target)]);
  return {
    xs: [...found.xs]
      .filter(([x]) => inside(x))
      .map(([x, rank]) => ({ x, rank }))
      .sort((a, b) => a.x - b.x),
    ys: [...ys].sort((a, b) => a - b).map((y) => ({ y, run: found.ys.has(y) })),
  };
}
