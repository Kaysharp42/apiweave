import { isCanvasOnlyNode, isFrameNode } from "@shared/graph/frames";
import type { CanvasNode } from "../types/CanvasNode";
import type { RouteBand } from "../types/RouteBand";
import type { RouteBox } from "../types/RouteBox";
import type { RouteEnds } from "../types/RouteEnds";
import type { RouteRows } from "../types/RouteRows";
import type { RouteScene } from "../types/RouteScene";
import {
  absoluteNodePosition,
  nodesById,
  sizeWithFrames,
} from "./canvasGroups";

function boxOf(
  node: CanvasNode,
  byId: ReadonlyMap<string, CanvasNode>,
): RouteBox {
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
function rowsOf(boxes: RouteBox[]): RouteRows {
  const bands: RouteBand[] = [];
  let left = Infinity;
  let right = -Infinity;
  for (const box of boxes.sort((a, b) => a.top - b.top)) {
    left = Math.min(left, box.left);
    right = Math.max(right, box.right);
    const band = bands.at(-1);
    if (band && box.top <= band.bottom) {
      band.bottom = Math.max(band.bottom, box.bottom);
      band.boxes.push(box);
    } else {
      bands.push({ top: box.top, bottom: box.bottom, boxes: [box] });
    }
  }
  return { bands, left, right };
}

/** Notes are not obstacles: an edge may pass under one. */
export function routeScene(nodes: readonly CanvasNode[]): RouteScene {
  const byId = nodesById(nodes);
  const boxes = new Map(
    nodes
      .filter((node) => isFrameNode(node) || !isCanvasOnlyNode(node))
      .map((node) => [node.id, boxOf(node, byId)]),
  );
  const members = new Map<string, RouteBox[]>();
  for (const box of boxes.values()) {
    const key = box.parentId ?? "";
    const list = members.get(key);
    if (list) list.push(box);
    else members.set(key, [box]);
  }
  const root = rowsOf(members.get("") ?? []);
  members.delete("");
  const frames = new Map([...members].map(([id, list]) => [id, rowsOf(list)]));
  return { boxes, root, frames };
}

/** The first row that ends below `y`. */
export function firstBandBelow(bands: readonly RouteBand[], y: number): number {
  let low = 0;
  let high = bands.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (bands[mid]!.bottom <= y) low = mid + 1;
    else high = mid;
  }
  return low;
}

const overlaps = (
  box: RouteBox,
  left: number,
  right: number,
  top: number,
  bottom: number,
) => right > box.left && left < box.right && bottom > box.top && top < box.bottom;

/** Only the rows the rectangle reaches are looked at. */
function hits(
  { bands }: RouteRows,
  [left, right, top, bottom]: [number, number, number, number],
  skip: readonly (string | undefined)[],
): boolean {
  for (let i = firstBandBelow(bands, top); i < bands.length; i++) {
    const band = bands[i]!;
    if (band.top >= bottom) return false;
    const hit = band.boxes.some(
      (box) => overlaps(box, left, right, top, bottom) && !skip.includes(box.id),
    );
    if (hit) return true;
  }
  return false;
}

/**
 * What one edge must keep off: every other box, other than the frames holding
 * its ends, and the ends themselves (which its legs touch, so with a margin of
 * their own).
 * An edge between two members of a frame stays inside it, so only they count.
 */
export function routeEnds(
  scene: RouteScene,
  source: RouteBox,
  target: RouteBox,
): RouteEnds {
  const inner = [...new Set([source.parentId, target.parentId])].flatMap(
    (id) => (id === undefined ? [] : [scene.frames.get(id)!]),
  );
  const sameFrame =
    source.parentId !== undefined && source.parentId === target.parentId;
  const containers = sameFrame ? inner : [scene.root, ...inner];
  const skip = [source.id, target.id, source.parentId, target.parentId];

  const ends = [source, target];
  const clear: RouteEnds["clear"] = (left, right, top, bottom, x, y = x, own = 0) => {
    if (ends.some((box) => overlaps(box, left - own, right + own, top - own, bottom + own))) return false;
    // Growing the rectangle is the same as growing every box.
    const grown: [number, number, number, number] = [
      left - x,
      right + x,
      top - y,
      bottom + y,
    ];
    return !containers.some((rows) => hits(rows, grown, skip));
  };
  return { scene, source, target, clear };
}
