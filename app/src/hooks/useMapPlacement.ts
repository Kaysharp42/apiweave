import { useCallback, useRef } from "react";
import { isFrameNode } from "@shared/graph/frames";
import type { CanvasNode } from "../types/CanvasNode";
import { adoptIntoFrame, frameContainingNode } from "../utils/canvasGroups";
import { dropOnMap, placeOnMap } from "../utils/mapPlacement";
import { standClear } from "../utils/stepPlacement";

/** Which frame a node joins when it is put or dropped somewhere, in any layout. */
export function useMapPlacement(
  isMap: boolean,
  drawnNodes: readonly CanvasNode[],
  follow: (id: string, ifHidden: boolean) => void,
) {
  // Read when the handlers run, not when they are made.
  const isMapRef = useRef(isMap);
  isMapRef.current = isMap;
  const drawnRef = useRef(drawnNodes);
  drawnRef.current = drawnNodes;
  /** A map with no chapters is drawn as saved, so it places like any canvas (as `mapView`). */
  const drawsMap = useCallback(() => isMapRef.current && drawnRef.current.some(isFrameNode), []);
  /** The open chapters as drawn: what a point on screen can be inside. */
  const openFrames = useCallback(() => drawnRef.current.filter((node) => node.data.folded === false), []);

  /** `nodes` with `node` added where it was put on screen. */
  const placeNode = useCallback(
    (nodes: CanvasNode[], node: CanvasNode): CanvasNode[] => {
      if (drawsMap()) {
        follow(node.id, true);
        const placed = placeOnMap(nodes, openFrames(), node);
        // A loose step is already saved below everything.
        const inChapter = placed.some((item) => item.id === node.id && item.parentId !== undefined);
        return inChapter ? standClear(placed, node.id) : placed;
      }
      const next = [...nodes, node];
      return standClear(adoptIntoFrame(next, node.id, frameContainingNode(next, node.id)), node.id);
    },
    [drawsMap, follow, openFrames],
  );

  /** `nodes` after `node` was dragged and dropped. */
  const dropNode = useCallback(
    (nodes: CanvasNode[], node: CanvasNode): CanvasNode[] =>
      drawsMap()
        ? dropOnMap(nodes, openFrames(), node)
        : adoptIntoFrame(nodes, node.id, frameContainingNode(nodes, node.id)),
    [drawsMap, openFrames],
  );

  return { placeNode, dropNode };
}
