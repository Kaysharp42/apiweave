import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { isFrameNode } from "@shared/graph/frames";
import type { CanvasNode } from "../types/CanvasNode";

/** The steps of the chapters that are folded. */
function foldedIds(nodes: readonly CanvasNode[], openIds: ReadonlySet<string>): Set<string> {
  const closed = new Set(
    nodes.filter((node) => isFrameNode(node) && !openIds.has(node.id)).map((node) => node.id),
  );
  return new Set(
    nodes.filter((node) => node.parentId !== undefined && closed.has(node.parentId)).map((node) => node.id),
  );
}

/**
 * A folded step keeps no selection, or copy, duplicate and group would act on
 * something nobody can see. Whatever folded it: closing, a layout, an undo.
 */
export function useMapKeepSelectionVisible(
  isMap: boolean,
  nodes: readonly CanvasNode[],
  openIds: ReadonlySet<string>,
  selectedNodeRef: MutableRefObject<{ readonly id: string } | null>,
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
): void {
  useEffect(() => {
    if (!isMap) return;
    const folded = foldedIds(nodes, openIds);
    if (selectedNodeRef.current && folded.has(selectedNodeRef.current.id)) selectedNodeRef.current = null;
    if (!nodes.some((node) => node.selected && folded.has(node.id))) return;
    setNodes((current) =>
      current.map((node) => (node.selected && folded.has(node.id) ? { ...node, selected: false } : node)),
    );
  }, [isMap, nodes, openIds, selectedNodeRef, setNodes]);
}
