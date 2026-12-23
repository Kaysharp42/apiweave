import { isCanvasOnlyNode, isFrameNode } from "@shared/graph/frames";
import {
  NODE_FALLBACK_HEIGHT,
  NODE_FALLBACK_WIDTH,
} from "@shared/layout/layoutGraph";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { RowRoute } from "../types/RowRoute";
import {
  absoluteNodePosition,
  FRAME_FALLBACK_HEIGHT,
  FRAME_FALLBACK_WIDTH,
  nodesById,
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

interface Candidate {
  id: string;
  container: string;
  /** The gap of `route.gapY`, counted as `gapBelow` does. */
  gap: number;
  /** The gap of `route.back.targetGapY`. */
  backGap: number;
  route: RowRoute;
}

function boxOf(
  node: CanvasNode,
  byId: ReadonlyMap<string, CanvasNode>,
): Box {
  const frame = isFrameNode(node);
  const { x, y } = absoluteNodePosition(node, byId);
  const width =
    node.measured?.width ??
    node.width ??
    (frame ? FRAME_FALLBACK_WIDTH : NODE_FALLBACK_WIDTH);
  const height =
    node.measured?.height ??
    node.height ??
    (frame ? FRAME_FALLBACK_HEIGHT : NODE_FALLBACK_HEIGHT);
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

/**
 * The edges that wrap from one row to the start of a lower one, and where the
 * empty space they should be drawn through is. Read from positions on the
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

  const candidates: Candidate[] = [];
  for (const edge of edges) {
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    if (!source || !target || target.left >= source.right) continue;

    const frameId =
      source.parentId !== undefined && source.parentId === target.parentId
        ? source.parentId
        : "";
    const { bands, left } = containerFor(frameId);
    const bandOf = (box: Box) => {
      // Outside its frame's own rows, a step stands where its frame does.
      const stand = frameId ? box : (boxes.get(box.parentId ?? "") ?? box);
      return bands.findIndex(
        (band) => stand.top >= band.top && stand.top <= band.bottom,
      );
    };
    const sourceBand = bandOf(source);
    const targetBand = bandOf(target);
    if (targetBand <= sourceBand) continue;

    // The borders of the ends' own frames may be crossed; nothing else may.
    const obstacles = [...boxes.values()].filter(
      (box) =>
        box !== source &&
        box !== target &&
        box.id !== source.parentId &&
        box.id !== target.parentId,
    );
    const clear = (x: number, from: number, to: number) =>
      !obstacles.some((box) => crosses(box, x, from, to));
    const sourceLegClear = (gapY: number) =>
      clear(source.right + ROW_EDGE_STUB, source.top, gapY);
    const targetLegClear = (gapY: number) =>
      clear(target.left - ROW_EDGE_STUB, gapY, target.bottom);
    const found = (gap: number, backGap: number, route: RowRoute) =>
      candidates.push({ id: edge.id, container: frameId, gap, backGap, route });

    // One run if any gap between the rows allows it, nearest the target first.
    let gap = targetBand - 1;
    while (gap >= sourceBand) {
      const { y } = gapBelow(bands, gap);
      if (sourceLegClear(y) && targetLegClear(y)) break;
      gap--;
    }
    if (gap >= sourceBand) {
      found(gap, gap, { gapY: gapBelow(bands, gap).y });
    } else if (targetBand > sourceBand + 1) {
      const gapY = gapBelow(bands, sourceBand).y;
      const targetGapY = gapBelow(bands, targetBand - 1).y;
      const leftX = left - LEFT_MARGIN;
      if (
        sourceLegClear(gapY) &&
        targetLegClear(targetGapY) &&
        clear(leftX, gapY, targetGapY)
      ) {
        found(sourceBand, targetBand - 1, {
          gapY,
          back: { leftX, targetGapY },
        });
      }
    }
  }
  spread(candidates, containerFor);
  return new Map(candidates.map(({ id, route }) => [id, route]));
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
