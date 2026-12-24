import { useEffect, type MutableRefObject } from "react";
import { isFrameNode } from "@shared/graph/frames";
import type { CanvasNode } from "../types/CanvasNode";

/** The node an Enter press is aimed at: the focused one, else the selected one. */
function targetNodeId(event: KeyboardEvent, selectedId: string | undefined): string | undefined {
  const target = event.target;
  if (event.key !== "Enter" || event.defaultPrevented || !(target instanceof HTMLElement)) return undefined;
  if (target.classList.contains("react-flow__node")) return target.dataset.id;
  return target === document.body ? selectedId : undefined;
}

/** On a map, Enter opens or closes the chapter that has focus or is selected. */
export function useMapEnterKey(
  isMap: boolean,
  nodesRef: MutableRefObject<CanvasNode[]>,
  selectedNodeRef: MutableRefObject<{ readonly id: string } | null>,
  toggle: (frameId: string) => void,
): void {
  useEffect(() => {
    if (!isMap) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const id = targetNodeId(event, selectedNodeRef.current?.id);
      if (nodesRef.current.some((node) => node.id === id && isFrameNode(node))) toggle(id!);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMap, nodesRef, selectedNodeRef, toggle]);
}
