import { ROW_GAP } from "@shared/layout/wrapRows";
import type { CanvasNode } from "../types/CanvasNode";
import { adoptIntoFrame, frameContainingNode, withAbsolutePositions } from "./canvasGroups";
import { nodeBounds } from "./nodeBounds";

/*
 * Where a node put or dropped on a map belongs. `openFrames` are the open
 * chapters as drawn: the only thing a point on screen can be inside.
 */

/**
 * `nodes` with `node` added, its position being where it was put on screen. On
 * an open chapter it joins it. Anywhere else it is loose, saved below the
 * unfolded workflow: the map places it, and a screen position is not a place on
 * the canvas.
 */
export function placeOnMap(
  nodes: readonly CanvasNode[],
  openFrames: readonly CanvasNode[],
  node: CanvasNode,
): CanvasNode[] {
  const frameId = frameContainingNode([...openFrames, node], node.id);
  const frame = openFrames.find((candidate) => candidate.id === frameId);
  if (frame) {
    const position = { x: node.position.x - frame.position.x, y: node.position.y - frame.position.y };
    return [...nodes, { ...node, parentId: frame.id, extent: "parent", position }];
  }
  const bounds = nodeBounds(withAbsolutePositions(nodes));
  return [...nodes, { ...node, position: { x: bounds.x, y: bounds.y + bounds.height + ROW_GAP } }];
}

/** `nodes` after `node` was dragged and dropped: which chapter it is now in. */
export function dropOnMap(
  nodes: CanvasNode[],
  openFrames: readonly CanvasNode[],
  node: CanvasNode,
): CanvasNode[] {
  const from = openFrames.find((frame) => frame.id === node.parentId);
  // A loose node is measured where it is drawn, not inside a frame.
  const dragged = from ? node : ({ ...node, parentId: undefined } as unknown as CanvasNode);
  const frameId = frameContainingNode([...openFrames, dragged], node.id);
  const to = openFrames.find((frame) => frame.id === frameId);
  // Staying, or leaving for loose ground, both keep to the saved coordinates.
  if (!to || !from || to.id === from.id) return adoptIntoFrame(nodes, node.id, to ? to.id : null);
  const position = {
    x: from.position.x + node.position.x - to.position.x,
    y: from.position.y + node.position.y - to.position.y,
  };
  return nodes.map((item) =>
    item.id === node.id ? { ...item, parentId: to.id, extent: "parent", position } : item,
  );
}
