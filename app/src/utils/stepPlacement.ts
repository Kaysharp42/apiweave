import { RANK_GAP } from "@shared/layout/strip";
import { NOTE_NODE_TYPE } from "@shared/graph/frames";
import type { CanvasNode } from "../types/CanvasNode";
import type { StepBox } from "../types/StepBox";
import { absoluteNodePosition, GROUP_PAD, isFrameNode, nodesById, sizeWithFrames } from "./canvasGroups";

/** Kept between a step that was moved out of the way and the one above it. */
const CLEAR_GAP = 24;

function overlaps(a: Omit<StepBox, "id">, b: Omit<StepBox, "id">): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The place nearest below `wanted` that covers none of `boxes`. */
export function freeSpot(boxes: readonly StepBox[], wanted: Omit<StepBox, "id">): { x: number; y: number } {
  let spot = wanted;
  for (;;) {
    const hit = boxes.find((box) => overlaps(box, spot));
    if (!hit) return { x: spot.x, y: spot.y };
    spot = { ...spot, y: hit.y + hit.height + CLEAR_GAP };
  }
}

/**
 * Which boxes move when `first` moves right by `by`: itself, and whatever one of
 * them would touch on its way. So a row moves as one and nothing new is covered.
 */
export function pushRight(boxes: readonly StepBox[], first: string, by: number): Set<string> {
  const moved = new Set([first]);
  const queue = boxes.filter((box) => box.id === first);
  for (const from of queue) {
    const way = { ...from, width: from.width + by + RANK_GAP };
    for (const box of boxes) {
      if (moved.has(box.id) || box.x < from.x || !overlaps(way, box)) continue;
      moved.add(box.id);
      queue.push(box);
    }
  }
  return moved;
}

/**
 * The boxes of one level, in that level's coordinates: a frame's members, or
 * what lies loose on the canvas with each frame as one block. Notes cover what
 * they like.
 */
export function levelBoxes(nodes: readonly CanvasNode[], frameId: string | undefined): StepBox[] {
  return nodes
    .filter((node) => node.parentId === frameId && node.type !== NOTE_NODE_TYPE)
    .map((node) => ({ id: node.id, ...node.position, ...sizeWithFrames(node) }));
}

export function shift(nodes: readonly CanvasNode[], ids: ReadonlySet<string>, x: number, y: number): CanvasNode[] {
  return nodes.map((node) =>
    ids.has(node.id) ? { ...node, position: { x: node.position.x + x, y: node.position.y + y } } : node,
  );
}

const turned = ({ id, x, y, width, height }: StepBox): StepBox => ({ id, x: y, y: x, width: height, height: width });

/**
 * Grow a frame until it holds its members. What it covers only now moves out of
 * its way: to the right, or down when the frame reached it from above.
 */
export function fitFrame(nodes: readonly CanvasNode[], frameId: string): CanvasNode[] {
  const frame = nodes.find((node) => node.id === frameId);
  if (!frame) return [...nodes];
  const before = { ...frame.position, ...sizeWithFrames(frame) };
  const members = levelBoxes(nodes, frameId);
  const width = Math.max(before.width, ...members.map((box) => box.x + box.width + GROUP_PAD));
  const height = Math.max(before.height, ...members.map((box) => box.y + box.height + GROUP_PAD));
  if (width === before.width && height === before.height) return [...nodes];

  const others = levelBoxes(nodes, undefined).filter((box) => box.id !== frameId);
  const covered = others.filter((box) => overlaps(box, { ...before, width, height }) && !overlaps(box, before));
  const right = new Set<string>();
  const down = new Set<string>();
  for (const box of covered) {
    if (box.x >= before.x + before.width) {
      for (const id of pushRight(others, box.id, width - before.width)) right.add(id);
    } else {
      for (const id of pushRight(others.map(turned), box.id, height - before.height)) down.add(id);
    }
  }
  const grown = nodes.map((node) => (node.id === frameId ? { ...node, width, height } : node));
  return shift(shift(grown, right, width - before.width, 0), down, 0, height - before.height);
}

/**
 * `nodes` with the step `id` moved below whatever it was put on. Notes and
 * frames cover what they like, and are not moved.
 */
export function standClear(nodes: readonly CanvasNode[], id: string): CanvasNode[] {
  const byId = nodesById(nodes);
  const node = byId.get(id);
  if (!node || node.type === NOTE_NODE_TYPE || isFrameNode(node)) return [...nodes];
  const frameId = node.parentId;
  // Loose on the canvas, a step in a frame is in the way too.
  const others = nodes
    .filter((other) => other.id !== id && other.type !== NOTE_NODE_TYPE && !isFrameNode(other))
    .filter((other) => frameId === undefined || other.parentId === frameId)
    .map((other) => ({
      id: other.id,
      ...(frameId === undefined ? absoluteNodePosition(other, byId) : other.position),
      ...sizeWithFrames(other),
    }));
  const spot = freeSpot(others, { ...node.position, ...sizeWithFrames(node) });
  if (spot.y === node.position.y) return [...nodes];
  const moved = nodes.map((other) => (other.id === id ? { ...other, position: spot } : other));
  return frameId === undefined ? moved : fitFrame(moved, frameId);
}
