import { useMemo, useRef } from "react";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { EdgeRoute } from "../types/EdgeRoute";
import { routeEdges } from "../utils/edgeRoutes";

/** Only what routing reads, so run status and selection cannot change it. */
function geometryOf(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): string {
  return JSON.stringify([
    nodes.map(({ id, type, parentId, position, width, height, measured }) => ({
      id,
      type,
      parentId,
      position,
      width,
      height,
      measured,
    })),
    edges.map(({ id, source, target }) => ({ id, source, target })),
  ]);
}

/**
 * The edge routes of the canvas. The map keeps its identity until a route
 * changes, so edges do not re-render, and a drag or resize keeps the routes
 * it started with until it ends.
 */
export default function useEdgeRoutes(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): ReadonlyMap<string, EdgeRoute> {
  const settled = useRef("[[],[]]");
  if (!nodes.some((node) => node.dragging || node.resizing)) {
    settled.current = geometryOf(nodes, edges);
  }
  const geometry = settled.current;

  const routes = useMemo(() => {
    const [settledNodes, settledEdges] = JSON.parse(geometry) as [
      CanvasNode[],
      CanvasEdge[],
    ];
    return JSON.stringify([...routeEdges(settledNodes, settledEdges)]);
  }, [geometry]);

  return useMemo(
    () => new Map(JSON.parse(routes) as [string, EdgeRoute][]),
    [routes],
  );
}
