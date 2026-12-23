import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { EdgeChange, NodeChange } from "@xyflow/react";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { toRealChanges, toRealEdgeChanges } from "../utils/mapView";

interface UseMapChangesParams {
  isMap: boolean;
  nodesRef: MutableRefObject<CanvasNode[]>;
  currentOpen: () => ReadonlySet<string>;
  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void;
  setEdges: Dispatch<SetStateAction<CanvasEdge[]>>;
}

/** What React Flow reports about a map's drawing, turned into changes to the real graph. */
export function useMapChanges({
  isMap,
  nodesRef,
  currentOpen,
  onNodesChange,
  onEdgesChange,
  setEdges,
}: UseMapChangesParams) {
  const handleNodesChange = useCallback(
    (changes: NodeChange<CanvasNode>[]) => {
      const real = toRealChanges(changes, nodesRef.current, currentOpen());
      const removed = new Set(real.flatMap((change) => (change.type === "remove" ? [change.id] : [])));
      // ReactFlow only knows the drawn edges: the ones merged into a card's
      // would be left pointing at a deleted step.
      if (removed.size > 0) {
        setEdges((current) => {
          const kept = current.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target));
          return kept.length === current.length ? current : kept;
        });
      }
      onNodesChange(real);
    },
    [currentOpen, nodesRef, onNodesChange, setEdges],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<CanvasEdge>[]) => onEdgesChange(toRealEdgeChanges(changes)),
    [onEdgesChange],
  );

  // Any other layout gets its own handlers back.
  return {
    onNodesChange: isMap ? handleNodesChange : onNodesChange,
    onEdgesChange: isMap ? handleEdgesChange : onEdgesChange,
  };
}
