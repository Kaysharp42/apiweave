import { useMemo, useRef } from "react";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { RowRoute } from "../types/RowRoute";
import { routeRowEdges } from "../utils/rowRoutes";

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
 * The row routes of the canvas. The map keeps its identity until a route
 * changes, so edges do not re-render, and a drag keeps the routes it started
 * with until the node is dropped.
 */
export default function useRowRoutes(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): ReadonlyMap<string, RowRoute> {
  const settled = useRef("[[],[]]");
  if (!nodes.some((node) => node.dragging)) {
    settled.current = geometryOf(nodes, edges);
  }
  const geometry = settled.current;

  const routes = useMemo(() => {
    const [settledNodes, settledEdges] = JSON.parse(geometry) as [
      CanvasNode[],
      CanvasEdge[],
    ];
    return JSON.stringify([...routeRowEdges(settledNodes, settledEdges)]);
  }, [geometry]);

  return useMemo(
    () => new Map(JSON.parse(routes) as [string, RowRoute][]),
    [routes],
  );
}
