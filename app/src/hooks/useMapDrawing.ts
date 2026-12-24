import { useMemo } from "react";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { withAbsolutePositions } from "../utils/canvasGroups";
import { flatMapNodes, mapView, visibleMapNodes } from "../utils/mapView";

/** What a map draws, or the real arrays themselves in any other layout. */
function useMapLists(
  isMap: boolean,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  openIds: ReadonlySet<string>,
) {
  const view = useMemo(
    () => (isMap ? mapView(nodes, edges, openIds) : { nodes, edges }),
    [isMap, nodes, edges, openIds],
  );
  /** What is drawn and not folded away: edge routes read this. */
  const onScreen = useMemo(
    () => (isMap ? view.nodes.filter((node) => !node.hidden) : view.nodes),
    [isMap, view.nodes],
  );
  return { view, onScreen };
}

/** The drawing, and the lists derived from it for what measures the canvas. */
export function useMapDrawing(
  isMap: boolean,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  openIds: ReadonlySet<string>,
) {
  const { view, onScreen } = useMapLists(isMap, nodes, edges, openIds);
  const minimapNodes = useMemo(
    () => (isMap ? visibleMapNodes(view.nodes) : view.nodes),
    [isMap, view.nodes],
  );
  /** For the run camera: positions on the canvas, a folded step standing where its card does. */
  const cameraNodes = useMemo(
    () => (isMap ? flatMapNodes(view.nodes) : withAbsolutePositions(view.nodes)),
    [isMap, view.nodes],
  );
  /** For keyboard focus: what can be seen and selected, so cards but no open frame. */
  const focusNodes = useMemo(
    () => (isMap ? minimapNodes.filter((node) => node.data.folded !== false) : cameraNodes),
    [isMap, minimapNodes, cameraNodes],
  );
  return { nodes: view.nodes, edges: view.edges, onScreen, minimapNodes, cameraNodes, focusNodes };
}
