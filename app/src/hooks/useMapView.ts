import { useCallback, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import type { EdgeChange, NodeChange, ReactFlowInstance } from "@xyflow/react";
import useMapViewStore from "../stores/MapViewStore";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { useMapChanges } from "./useMapChanges";
import { useMapDrawing } from "./useMapDrawing";
import { useMapPlacement } from "./useMapPlacement";
import { useMapEnterKey } from "./useMapEnterKey";
import { useMapFollow } from "./useMapFollow";
import { useMapKeepSelectionVisible } from "./useMapKeepSelectionVisible";

const CLOSED: ReadonlySet<string> = new Set();

interface UseMapViewParams {
  workflowId: string;
  isMap: boolean;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  nodesRef: MutableRefObject<CanvasNode[]>;
  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void;
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
  setEdges: Dispatch<SetStateAction<CanvasEdge[]>>;
  instanceRef: MutableRefObject<ReactFlowInstance<CanvasNode, CanvasEdge> | null>;
  rootRef: RefObject<HTMLElement | null>;
  selectedNodeRef: MutableRefObject<{ readonly id: string } | null>;
  /** Marks the canvas so the steps glide; returns the glide's length. */
  glide: () => number;
}

/**
 * The Map layout on the canvas. The real nodes stay the only state: this draws
 * them folded for `<ReactFlow>` and turns what React Flow reports back into
 * changes to the real ones. Any other layout gets its own arrays and handlers
 * back.
 */
export function useMapView({
  workflowId,
  isMap,
  nodes,
  edges,
  nodesRef,
  onNodesChange,
  onEdgesChange,
  setNodes,
  setEdges,
  instanceRef,
  rootRef,
  selectedNodeRef,
  glide,
}: UseMapViewParams) {
  const openIds = useMapViewStore((state) => state.openByWorkflow[workflowId]) ?? CLOSED;
  const drawing = useMapDrawing(isMap, nodes, edges, openIds);
  const isMapRef = useRef(isMap);
  isMapRef.current = isMap;
  const follow = useMapFollow(drawing.nodes, instanceRef, rootRef, glide);
  const { placeNode, dropNode } = useMapPlacement(isMap, drawing.nodes, follow);

  const currentOpen = useCallback(
    () => useMapViewStore.getState().openByWorkflow[workflowId] ?? CLOSED,
    [workflowId],
  );

  useMapKeepSelectionVisible(isMap, nodes, openIds, selectedNodeRef, setNodes);

  const setOpen = useCallback(
    (next: ReadonlySet<string>) => {
      glide();
      useMapViewStore.getState().setOpen(workflowId, next);
    },
    [glide, workflowId],
  );

  const toggle = useCallback(
    (frameId: string) => {
      const next = new Set(currentOpen());
      if (!next.delete(frameId)) next.add(frameId);
      follow(frameId, true);
      setOpen(next);
    },
    [currentOpen, follow, setOpen],
  );

  const closeAll = useCallback(() => setOpen(CLOSED), [setOpen]);

  /**
   * Open the chapter holding a step. True when it had to: the step is not on
   * the canvas yet, and the view goes to it once it is.
   */
  const reveal = useCallback(
    (nodeId: string): boolean => {
      if (!isMapRef.current) return false;
      const frameId = nodesRef.current.find((node) => node.id === nodeId)?.parentId;
      const open = currentOpen();
      if (frameId === undefined || open.has(frameId)) return false;
      follow(nodeId, false);
      setOpen(new Set([...open, frameId]));
      return true;
    },
    [currentOpen, follow, nodesRef, setOpen],
  );

  const changes = useMapChanges({ isMap, nodesRef, currentOpen, onNodesChange, onEdgesChange, setEdges });

  useMapEnterKey(isMap, nodesRef, selectedNodeRef, toggle);

  return {
    ...drawing,
    ...changes,
    toggle,
    closeAll,
    reveal,
    placeNode,
    dropNode,
  };
}
