import type { CanvasLayout } from "../types/CanvasLayout"
import { isFrameNode } from "../graph/frames"
import { layoutGraph } from "./layoutGraph"

interface LayoutableNode {
  readonly nodeId: string
  readonly type: string
  readonly parentId?: string | undefined
  readonly position: { readonly x: number; readonly y: number }
  readonly config?: object | undefined
}

const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

/** A frame's saved size lives in its config, which may hold anything; no other node has one without a DOM. */
export function frameSize(node: Pick<LayoutableNode, "type" | "config">): {
  width: number | undefined
  height: number | undefined
} {
  const config = (isFrameNode(node) ? (node.config ?? {}) : {}) as { width?: unknown; height?: unknown }
  return { width: finite(config.width), height: finite(config.height) }
}

/**
 * Arrange stored workflow nodes. Every node gets a fallback size (there is no
 * DOM to measure from on this side), so this is the canvas's auto-layout, just
 * reachable without a canvas.
 */
export function layoutWorkflowNodes<N extends LayoutableNode>(
  nodes: readonly N[],
  edges: readonly { readonly source: string; readonly target: string }[],
  layout: CanvasLayout = "rows",
): N[] {
  const placements = layoutGraph(
    nodes.map((n) => {
      const { width, height } = frameSize(n)
      return { id: n.nodeId, type: n.type, parentId: n.parentId, position: n.position, width, height }
    }),
    edges,
    layout,
  )
  return nodes.map((n) => {
    const placement = placements.get(n.nodeId)
    if (placement === undefined) return n
    const { x, y, width, height } = placement
    return width === undefined
      ? { ...n, position: { x, y } }
      : { ...n, position: { x, y }, config: { ...n.config, width, height } }
  })
}
