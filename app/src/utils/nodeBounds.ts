import type { Rect } from "@xyflow/react";
import {
  NODE_FALLBACK_HEIGHT,
  NODE_FALLBACK_WIDTH,
} from "@shared/layout/dagreLayout";

/**
 * The box a set of nodes occupies in flow coordinates.
 *
 * Measured size lives on `measured` in React Flow v12; `width`/`height` are only
 * what a caller set explicitly. Before the first measurement the layout's own
 * guess stands in, so a graph that has not painted yet still has a box. An empty
 * set is the zero box at the origin.
 */
export function nodeBounds(
  nodes: readonly {
    readonly position: { readonly x: number; readonly y: number };
    readonly measured?: { readonly width?: number; readonly height?: number };
    readonly width?: number;
    readonly height?: number;
  }[],
): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of nodes) {
    const width = node.measured?.width ?? node.width ?? NODE_FALLBACK_WIDTH;
    const height = node.measured?.height ?? node.height ?? NODE_FALLBACK_HEIGHT;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }

  return Number.isFinite(minX)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : { x: 0, y: 0, width: 0, height: 0 };
}
