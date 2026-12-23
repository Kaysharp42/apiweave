import { isCanvasOnlyNode, isFrameNode } from "@shared/graph/frames";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { RowRoute } from "../types/RowRoute";
import {
  absoluteNodePosition,
  nodesById,
  sizeWithFrames,
} from "./canvasGroups";
import { ROW_EDGE_STUB } from "./rowEdgePath";

/** How far outside the leftmost box the run between distant rows goes. */
const LEFT_MARGIN = 60;
/** Between edges that share a gap or the left run. */
const SPREAD = 10;

interface Box {
  id: string;
  parentId: string | undefined;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Band {
  top: number;
  bottom: number;
}

/** A frame, or the root canvas: what rows and gaps are measured within. */
interface Container {
  bands: Band[];
  left: number;
}

type WrapRoute = Extract<RowRoute, { gapY: number }>;

interface Candidate {
  id: string;
  container: string;
  /** The gap of `route.gapY`, counted as `gapBelow` does. */
  gap: number;
  /** The gap of `route.back.targetGapY`. */
  backGap: number;
  route: WrapRoute;
}

/** An edge that changes height between two boxes standing side by side. */
interface Turn {
  id: string;
  /** The empty space it turns in. */
  from: number;
  to: number;
}

function boxOf(
  node: CanvasNode,
  byId: ReadonlyMap<string, CanvasNode>,
): Box {
  const { x, y } = absoluteNodePosition(node, byId);
  const { width, height } = sizeWithFrames(node);
  return {
    id: node.id,
    parentId: byId.has(node.parentId ?? "") ? node.parentId : undefined,
    left: x,
    right: x + width,
    top: y,
    bottom: y + height,
  };
}

/** Rows are whatever overlaps vertically, so a tall step just makes a tall row. */
function containerOf(boxes: readonly Box[]): Container {
  const bands: Band[] = [];
  for (const box of [...boxes].sort((a, b) => a.top - b.top)) {
    const band = bands.at(-1);
    if (band && box.top <= band.bottom) {
      band.bottom = Math.max(band.bottom, box.bottom);
    } else {
      bands.push({ top: box.top, bottom: box.bottom });
    }
  }
  return { bands, left: Math.min(...boxes.map((box) => box.left)) };
}

/** Middle of the gap under `bands[index]`, and its height. */
function gapBelow(bands: readonly Band[], index: number) {
  const top = bands[index]!.bottom;
  const height = bands[index + 1]!.top - top;
  return { y: top + height / 2, height };
}

function crosses(box: Box, x: number, from: number, to: number): boolean {
  return x > box.left && x < box.right && to > box.top && from < box.bottom;
}

function spans(box: Box, y: number, from: number, to: number): boolean {
  return y > box.top && y < box.bottom && to > box.left && from < box.right;
}

/** The frame both ends sit in, else the root canvas (""). */
function sharedFrame(source: Box, target: Box): string {
  return source.parentId !== undefined && source.parentId === target.parentId
    ? source.parentId
    : "";
}

/** A step's row; outside its frame's own rows, it stands where its frame does. */
function bandOf(
  box: Box,
  frameId: string,
  boxes: ReadonlyMap<string, Box>,
  bands: readonly Band[],
): number {
  const stand = frameId ? box : (boxes.get(box.parentId ?? "") ?? box);
  return bands.findIndex(
    (band) => stand.top >= band.top && stand.top <= band.bottom,
  );
}

/** Whether a vertical run is free. The borders of the ends' own frames may be crossed; nothing else may. */
function clearance(
  boxes: ReadonlyMap<string, Box>,
  source: Box,
  target: Box,
): (x: number, from: number, to: number) => boolean {
  const obstacles = [...boxes.values()].filter(
    (box) =>
      box !== source &&
      box !== target &&
      box.id !== source.parentId &&
      box.id !== target.parentId,
  );
  return (x, from, to) => !obstacles.some((box) => crosses(box, x, from, to));
}

/** The two ends of an edge to route, and the rows they stand in. */
interface Wrap {
  source: Box;
  target: Box;
  sourceBand: number;
  targetBand: number;
  container: Container;
  clear: (x: number, from: number, to: number) => boolean;
}

type Path = Pick<Candidate, "gap" | "backGap" | "route">;

const sourceLegClear = ({ source, clear }: Wrap, gapY: number) =>
  clear(source.right + ROW_EDGE_STUB, source.top, gapY);

const targetLegClear = ({ target, clear }: Wrap, gapY: number) =>
  clear(target.left - ROW_EDGE_STUB, gapY, target.bottom);

/** One run through a gap between the rows, the one nearest the target first. */
function singleRun(wrap: Wrap): Path | undefined {
  const { bands } = wrap.container;
  for (let gap = wrap.targetBand - 1; gap >= wrap.sourceBand; gap--) {
    const { y } = gapBelow(bands, gap);
    if (sourceLegClear(wrap, y) && targetLegClear(wrap, y)) {
      return { gap, backGap: gap, route: { gapY: y } };
    }
  }
  return undefined;
}

/** Between distant rows: out under the source's row, down the left, in above the target's. */
function leftRun(wrap: Wrap): Path | undefined {
  const { sourceBand, targetBand, container, clear } = wrap;
  if (targetBand <= sourceBand + 1) return undefined;
  const gapY = gapBelow(container.bands, sourceBand).y;
  const targetGapY = gapBelow(container.bands, targetBand - 1).y;
  const leftX = container.left - LEFT_MARGIN;
  const free =
    sourceLegClear(wrap, gapY) &&
    targetLegClear(wrap, targetGapY) &&
    clear(leftX, gapY, targetGapY);
  if (!free) return undefined;
  return {
    gap: sourceBand,
    backGap: targetBand - 1,
    route: { gapY, back: { leftX, targetGapY } },
  };
}

const middle = (box: Box) => (box.top + box.bottom) / 2;

/**
 * Out of an open frame, or into one, sideways: the curve would cut across the
 * frame's own rows, so the edge changes height in the space outside it.
 */
function turnFor(
  { id, source: from, target: to }: CanvasEdge,
  boxes: ReadonlyMap<string, Box>,
): Turn | undefined {
  const source = boxes.get(from);
  const target = boxes.get(to);
  if (!source || !target || source.parentId === target.parentId) return undefined;

  const right = (boxes.get(source.parentId ?? "") ?? source).right;
  const left = (boxes.get(target.parentId ?? "") ?? target).left;
  if (left <= right) return undefined;

  const turnX = (right + left) / 2;
  const [out, into] = [middle(source), middle(target)];
  const inTheWay = [...boxes.values()].some(
    (box) =>
      ![from, to, source.parentId, target.parentId].includes(box.id) &&
      (crosses(box, turnX, Math.min(out, into), Math.max(out, into)) ||
        spans(box, out, source.right, turnX) ||
        spans(box, into, turnX, target.left)),
  );
  return inTheWay ? undefined : { id, from: right, to: left };
}

/** Side by side when several edges turn in the same space. */
function turnRoutes(turns: readonly Turn[]): [string, RowRoute][] {
  const spaces = new Map<string, Turn[]>();
  for (const turn of turns) {
    const space = `${turn.from}:${turn.to}`;
    spaces.set(space, [...(spaces.get(space) ?? []), turn]);
  }
  return [...spaces.values()].flatMap((sharing) => {
    const step = Math.min(SPREAD, (sharing[0]!.to - sharing[0]!.from) / sharing.length);
    return [...sharing]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, from, to }, i): [string, RowRoute] => [
        id,
        { turnX: (from + to) / 2 + (i - (sharing.length - 1) / 2) * step },
      ]);
  });
}

/** The route of one edge, if it wraps to a lower row and there is room for it. */
function candidateFor(
  edge: CanvasEdge,
  boxes: ReadonlyMap<string, Box>,
  containerFor: (frameId: string) => Container,
): Candidate | undefined {
  const source = boxes.get(edge.source);
  const target = boxes.get(edge.target);
  if (!source || !target || target.left >= source.right) return undefined;

  const frameId = sharedFrame(source, target);
  const container = containerFor(frameId);
  const sourceBand = bandOf(source, frameId, boxes, container.bands);
  const targetBand = bandOf(target, frameId, boxes, container.bands);
  if (targetBand <= sourceBand) return undefined;

  const clear = clearance(boxes, source, target);
  const wrap = { source, target, sourceBand, targetBand, container, clear };
  const path = singleRun(wrap) ?? leftRun(wrap);
  return path && { id: edge.id, container: frameId, ...path };
}

/**
 * The edges that wrap from one row to the start of a lower one, or that leave
 * or enter a frame sideways, and where the empty space they should be drawn
 * through is. Read from positions on the
 * canvas alone, so a hand-arranged graph is routed like a laid-out one.
 */
export function routeRowEdges(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): Map<string, RowRoute> {
  const byId = nodesById(nodes);
  const boxes = new Map(
    nodes
      .filter((node) => isFrameNode(node) || !isCanvasOnlyNode(node))
      .map((node) => [node.id, boxOf(node, byId)]),
  );

  const containers = new Map<string, Container>();
  const containerFor = (frameId: string): Container => {
    let container = containers.get(frameId);
    if (!container) {
      container = containerOf(
        [...boxes.values()].filter((box) => (box.parentId ?? "") === frameId),
      );
      containers.set(frameId, container);
    }
    return container;
  };

  const candidates = edges.flatMap((edge) => candidateFor(edge, boxes, containerFor) ?? []);
  spread(candidates, containerFor);
  const turns = edges.flatMap((edge) => turnFor(edge, boxes) ?? []);
  return new Map([
    ...turnRoutes(turns),
    ...candidates.map(({ id, route }): [string, RowRoute] => [id, route]),
  ]);
}

/** Keep edges that share a gap, or the left run, from being drawn on top of each other. */
function spread(
  candidates: Candidate[],
  containerFor: (frameId: string) => Container,
): void {
  const gaps = new Map<
    string,
    { height: number; runs: ((offset: number) => void)[] }
  >();
  const share = (
    container: string,
    index: number,
    run: (offset: number) => void,
  ) => {
    const key = `${index}:${container}`;
    const gap = gaps.get(key) ?? {
      height: gapBelow(containerFor(container).bands, index).height,
      runs: [],
    };
    gap.runs.push(run);
    gaps.set(key, gap);
  };

  const lanes = new Map<string, number>();
  // By id, so the order of the edge array cannot shuffle the lanes.
  candidates.sort((a, b) => a.id.localeCompare(b.id));
  for (const { container, gap, backGap, route } of candidates) {
    const { back } = route;
    share(container, gap, (offset) => {
      route.gapY += offset;
    });
    if (!back) continue;
    share(container, backGap, (offset) => {
      back.targetGapY += offset;
    });
    const lane = lanes.get(container) ?? 0;
    lanes.set(container, lane + 1);
    back.leftX -= lane * SPREAD;
  }

  for (const { height, runs } of gaps.values()) {
    const step = Math.min(SPREAD, height / runs.length);
    runs.forEach((run, i) => run((i - (runs.length - 1) / 2) * step));
  }
}
