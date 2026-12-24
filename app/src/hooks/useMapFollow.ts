import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { getViewportForBounds, type Rect, type ReactFlowInstance, type Viewport } from "@xyflow/react";
import { CanvasToolbarBand } from "../constants/CanvasChrome";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { visibleMapNodes } from "../utils/mapView";
import { nodeBounds } from "../utils/nodeBounds";

/** Room kept around a chapter the view moves to. */
const FIT_PADDING = 0.15;

function isOnScreen(bounds: Rect, live: Viewport, box: DOMRect): boolean {
  const left = bounds.x * live.zoom + live.x;
  const top = bounds.y * live.zoom + live.y;
  return (
    left >= 0 &&
    top >= CanvasToolbarBand &&
    left + bounds.width * live.zoom <= box.width &&
    top + bounds.height * live.zoom <= box.height
  );
}

/**
 * Moves the view to a node once the next drawing has it, so it goes to where
 * things are then rather than where they were. `ifHidden` moves only when the
 * node is not all on screen.
 */
export function useMapFollow(
  drawnNodes: readonly CanvasNode[],
  instanceRef: MutableRefObject<ReactFlowInstance<CanvasNode, CanvasEdge> | null>,
  rootRef: RefObject<HTMLElement | null>,
  glide: () => number,
): (id: string, ifHidden: boolean) => void {
  const followRef = useRef<{ readonly id: string; readonly ifHidden: boolean } | null>(null);

  useEffect(() => {
    const follow = followRef.current;
    if (!follow) return;
    followRef.current = null;
    const instance = instanceRef.current;
    const box = rootRef.current?.getBoundingClientRect();
    const target = visibleMapNodes(drawnNodes).find((node) => node.id === follow.id);
    if (!instance || !box || !target) return;
    const bounds = nodeBounds([target]);
    const live = instance.getViewport();
    if (follow.ifHidden && isOnScreen(bounds, live, box)) return;
    // Never closer than now for a chapter; a step jumped to is read at full size.
    const maxZoom = follow.ifHidden ? live.zoom : 1;
    void instance.setViewport(
      getViewportForBounds(bounds, box.width, box.height, 0.02, maxZoom, FIT_PADDING),
      { duration: glide() },
    );
  }, [drawnNodes, instanceRef, rootRef, glide]);

  return useCallback((id: string, ifHidden: boolean) => {
    followRef.current = { id, ifHidden };
  }, []);
}
