import { regroupFor } from "@shared/layout/chapters";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { ChapterNode } from "@shared/types/ChapterNode";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { FRAME_FALLBACK_HEIGHT, FRAME_FALLBACK_WIDTH } from "./canvasGroups";

type Wrapped = ChapterNode & { readonly canvas?: CanvasNode };

export function asChapterNodes(nodes: readonly CanvasNode[]): Wrapped[] {
  return nodes.map((node) => ({
    nodeId: node.id,
    type: node.type ?? "",
    parentId: node.parentId,
    position: node.position,
    label: node.data.label,
    config: node.data.config,
    canvas: node,
  }));
}

function asCanvasNode({ canvas, nodeId, type, parentId, position, label, config }: Wrapped): CanvasNode {
  if (canvas === undefined) {
    return {
      id: nodeId,
      type,
      position: { ...position },
      width: FRAME_FALLBACK_WIDTH,
      height: FRAME_FALLBACK_HEIGHT,
      data: { label: label ?? null, config: { ...config } },
      selectable: true,
      dragHandle: ".aw-group-handle",
    };
  }
  if (parentId === canvas.parentId && position === canvas.position) return canvas;
  const node: CanvasNode = { ...canvas, position: { ...position } };
  delete node.parentId;
  delete node.extent;
  return parentId === undefined ? node : { ...node, parentId, extent: "parent" };
}

/** The frames a layout needs, on canvas nodes. A layout always follows. */
export function regroupCanvas(
  layout: CanvasLayout,
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): CanvasNode[] {
  const stamp = Date.now();
  let made = 0;
  return regroupFor(layout, asChapterNodes(nodes), edges, () => `group-${stamp}-${made++}`).map(asCanvasNode);
}
