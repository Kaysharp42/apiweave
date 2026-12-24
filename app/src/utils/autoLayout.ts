import type { Node, Edge } from "@xyflow/react";
import { layoutGraph, NODE_FALLBACK_WIDTH, NODE_FALLBACK_HEIGHT } from "@shared/layout/layoutGraph";
import type { CanvasLayout } from "@shared/types/CanvasLayout";

export { NODE_FALLBACK_WIDTH, NODE_FALLBACK_HEIGHT };

/**
 * The canvas's auto-layout: `layoutGraph` over React Flow nodes.
 *
 * Measured size lives on `node.measured` since React Flow v12; `node.width` is
 * now only what the caller set explicitly, and is undefined for every node the
 * app creates. Reading it alone would lay the whole graph out at
 * NODE_FALLBACK_WIDTH and overlap every real node.
 */
export function autoLayoutRootNodes<N extends Node, E extends Edge>(
  nodes: N[],
  edges: E[],
  layout: CanvasLayout = "rows",
): N[] {
  const placements = layoutGraph(
    nodes.map((n) => ({
      id: n.id,
      type: n.type,
      parentId: n.parentId,
      position: n.position,
      width: n.measured?.width ?? n.width,
      height: n.measured?.height ?? n.height,
    })),
    edges,
    layout,
  );
  return nodes.map((n) => {
    const placement = placements.get(n.id);
    if (placement === undefined) return n;
    const { x, y, width, height } = placement;
    if (width === undefined || height === undefined) return { ...n, position: { x, y } };
    // `measured` too, so what reads the frame before React Flow re-measures sees the new size.
    return { ...n, position: { x, y }, width, height, measured: { width, height } };
  });
}
