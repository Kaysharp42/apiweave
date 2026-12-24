/**
 * Canvas-only nodes, from the runner's point of view: not there.
 *
 * A frame is a persisted node (`type: "group"`) rather than a structure of its
 * own, so it saves, exports and imports with the graph it annotates, and
 * canvas-only nodes have no edges to leave dangling. Every consumer that treats
 * `nodes` as "the things that run" has to drop them first, or a note shows up
 * as an unreachable node in the validator and a `skipped` row in the run
 * timeline.
 */

export const FRAME_NODE_TYPE = "group"
export const NOTE_NODE_TYPE = "note"

/** Breathing room between a frame's members and its edge. */
export const GROUP_PAD = 28

/** A frame with no size yet — a paste, or a hand-written workflow JSON. */
export const FRAME_FALLBACK_WIDTH = 320
export const FRAME_FALLBACK_HEIGHT = 220

/**
 * The smallest a frame may get. `GroupNode`'s resizer enforces it on a drag;
 * auto-layout's refit honours the same floor, so a frame holding one small
 * node does not shrink below a grabbable size.
 */
export const FRAME_MIN_WIDTH = 160
export const FRAME_MIN_HEIGHT = 120

export function isFrameNode(node: { readonly type?: string | undefined }): boolean {
  return node.type === FRAME_NODE_TYPE
}

export function isCanvasOnlyNode(node: { readonly type?: string | undefined }): boolean {
  return node.type === FRAME_NODE_TYPE || node.type === NOTE_NODE_TYPE
}

/** The executable graph: everything but the canvas furniture. */
export function withoutCanvasOnlyNodes<T extends { readonly type?: string | undefined }>(
  nodes: readonly T[],
): T[] {
  return nodes.filter((node) => !isCanvasOnlyNode(node))
}
