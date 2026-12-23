import type { CanvasLayout } from "../types/CanvasLayout"
import type { ChapterNode } from "../types/ChapterNode"
import { FRAME_NODE_TYPE, isFrameNode } from "../graph/frames"
import { findChapters } from "./findChapters"
import type { StripEdge } from "./strip"

/** A frame auto-layout made, which it may also remove. */
function isAutoChapter(node: ChapterNode): boolean {
  return isFrameNode(node) && (node.config as { auto?: unknown } | undefined)?.auto === true
}

export function autoChapterCount(nodes: readonly ChapterNode[]): number {
  return nodes.filter(isAutoChapter).length
}

/** Remove the found chapters, leaving their members exactly where they are. */
export function withoutAutoChapters<N extends ChapterNode>(nodes: readonly N[]): N[] {
  const auto = new Map(nodes.filter(isAutoChapter).map((frame) => [frame.nodeId, frame.position]))
  if (auto.size === 0) return [...nodes]
  return nodes
    .filter((node) => !auto.has(node.nodeId))
    .map((node) => {
      const origin = node.parentId === undefined ? undefined : auto.get(node.parentId)
      if (origin === undefined) return node
      const freed = { ...node, position: { x: origin.x + node.position.x, y: origin.y + node.position.y } }
      delete (freed as { parentId?: string }).parentId
      return freed
    })
}

/**
 * Find the chapters again and frame them. Frames drawn or named by someone are
 * left alone. A layout always follows, so a new frame sits at the origin and its
 * members keep their coordinates.
 */
export function withAutoChapters<N extends ChapterNode>(
  nodes: readonly N[],
  edges: readonly StripEdge[],
  newId: () => string,
): N[] {
  const base = withoutAutoChapters(nodes)
  const owner = new Map<string, string>()
  const frames = findChapters(base, edges).map((chapter) => {
    const nodeId = newId()
    for (const id of chapter.nodeIds) owner.set(id, nodeId)
    const frame: ChapterNode = {
      nodeId,
      type: FRAME_NODE_TYPE,
      label: chapter.name,
      position: { x: 0, y: 0 },
      config: { auto: true },
    }
    return frame as N
  })
  const members = base.map((node) => {
    const parentId = owner.get(node.nodeId)
    return parentId === undefined ? node : { ...node, parentId }
  })
  return [...frames, ...members.filter(isFrameNode), ...members.filter((node) => !isFrameNode(node))]
}

/** The frames a layout needs: Map finds chapters again, the others drop the found ones. */
export function regroupFor<N extends ChapterNode>(
  layout: CanvasLayout,
  nodes: readonly N[],
  edges: readonly StripEdge[],
  newId: () => string,
): N[] {
  return layout === "map" ? withAutoChapters(nodes, edges, newId) : withoutAutoChapters(nodes)
}
