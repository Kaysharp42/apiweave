import type { CanvasLayout } from "../types/CanvasLayout"
import {
  FRAME_FALLBACK_HEIGHT,
  FRAME_FALLBACK_WIDTH,
  FRAME_MIN_HEIGHT,
  FRAME_MIN_WIDTH,
  GROUP_PAD,
  NOTE_NODE_TYPE,
  isFrameNode,
} from "../graph/frames"
import { lanesOf } from "./lanes"
import { columnsOf, dagreStrip, joinStrips, looseStrip, RANK_GAP, type Strip, type StripBox, type StripEdge } from "./strip"
import { ROW_GAP, ROW_LIMIT, wrapRows } from "./wrapRows"

/** What a node is assumed to measure before it has a real (renderer-measured)
 * size — used for every node when there is no DOM to measure, which is always
 * true on the MCP/core side. */
export const NODE_FALLBACK_WIDTH = 280
export const NODE_FALLBACK_HEIGHT = 120

const NOTE_GAP = 24

interface LayoutNode {
  readonly id: string
  readonly type?: string | undefined
  /** A framed node's position is relative to its frame. */
  readonly parentId?: string | undefined
  readonly position: { readonly x: number; readonly y: number }
  readonly width?: number | undefined
  readonly height?: number | undefined
}

interface Placement {
  readonly x: number
  readonly y: number
  /** Set on a frame that was refitted around its members. */
  readonly width?: number
  readonly height?: number
}

interface Box extends StripBox {
  readonly type: string | undefined
}

function box(node: LayoutNode): Box {
  const frame = isFrameNode(node)
  return {
    id: node.id,
    type: node.type,
    width: node.width ?? (frame ? FRAME_FALLBACK_WIDTH : NODE_FALLBACK_WIDTH),
    height: node.height ?? (frame ? FRAME_FALLBACK_HEIGHT : NODE_FALLBACK_HEIGHT),
  }
}

/** The connected parts of the graph, each in input order. */
export function components(boxes: readonly Box[], edges: readonly StripEdge[]): Box[][] {
  const root = new Map(boxes.map((b) => [b.id, b.id]))
  // Iterative, with path halving: an imported chain can be thousands long.
  const find = (id: string): string => {
    let at = id
    while (root.get(at) !== at) {
      root.set(at, root.get(root.get(at)!)!)
      at = root.get(at)!
    }
    return at
  }
  for (const e of edges) {
    if (root.has(e.source) && root.has(e.target)) root.set(find(e.source), find(e.target))
  }
  const parts = new Map<string, Box[]>()
  for (const b of boxes) {
    const key = find(b.id)
    const part = parts.get(key)
    if (part === undefined) parts.set(key, [b])
    else part.push(b)
  }
  return [...parts.values()]
}

/**
 * One connected part as the strips its rows are made from. Branches that fit a
 * row stay side by side; ones too long for that each get rows of their own.
 */
function stripsOf(part: readonly Box[], edges: readonly StripEdge[]): Strip[] {
  const byId = new Map(part.map((b) => [b.id, b]))
  const isLong = (branch: readonly string[]): boolean => {
    const columns = columnsOf(branch.map((id) => byId.get(id)!), edges)
    return columns.reduce((sum, column) => sum + Math.max(...column.map((b) => b.width)) + RANK_GAP, 0) > ROW_LIMIT
  }
  const ids = [...part].sort((a, b) => Number(b.type === "start") - Number(a.type === "start")).map((b) => b.id)
  return lanesOf(ids, edges, isLong).map((lane) =>
    joinStrips(
      lane.blocks.map((block) => dagreStrip(block.map((id) => byId.get(id)!), edges)),
    ),
  )
}

/** Positions for one flat graph, its top-left corner at the origin. */
function arrange(
  boxes: readonly Box[],
  edges: readonly StripEdge[],
  layout: CanvasLayout,
): Map<string, { x: number; y: number }> {
  if (boxes.length === 0) return new Map()
  const parts = components(boxes, edges)
  const hasStart = (part: readonly Box[]): number => (part.some((b) => b.type === "start") ? 1 : 0)
  const ordered = [...parts].sort((a, b) => hasStart(b) - hasStart(a) || b.length - a.length)
  if (layout === "line") {
    // One part after another: given them all at once, dagre stacks them.
    const { items } = joinStrips(ordered.map((part) => dagreStrip(part, edges)))
    const left = Math.min(...items.map((i) => i.x))
    const top = Math.min(...items.map((i) => i.y))
    return new Map(items.map((i) => [i.id, { x: i.x - left, y: i.y - top }]))
  }
  const strips: Strip[] = ordered.filter((part) => part.length > 1).flatMap((part) => stripsOf(part, edges))
  // Lone nodes share rows instead of taking one each.
  const loose = parts.filter((part) => part.length === 1).flat()
  if (loose.length > 0) strips.push(looseStrip(loose))
  return wrapRows(strips)
}

/** Lay a frame's members out in its own coordinates and refit it around them. */
function arrangeFrame(
  frame: LayoutNode,
  children: readonly LayoutNode[],
  edges: readonly StripEdge[],
  layout: CanvasLayout,
  out: Map<string, Placement>,
): Box {
  const members = children.filter((child) => child.type !== NOTE_NODE_TYPE)
  const positions = arrange(members.map(box), edges, layout)
  let width = FRAME_MIN_WIDTH
  let height = FRAME_MIN_HEIGHT
  // A note keeps its place but still counts, so refitting cannot clip it.
  for (const child of children) {
    const laid = positions.get(child.id)
    const position = laid ? { x: laid.x + GROUP_PAD, y: laid.y + GROUP_PAD } : child.position
    if (laid) out.set(child.id, position)
    const size = box(child)
    width = Math.max(width, position.x + size.width + GROUP_PAD)
    height = Math.max(height, position.y + size.height + GROUP_PAD)
  }
  return { id: frame.id, type: frame.type, width, height }
}

/** A note stays put unless the workflow now covers it; covered ones move above. */
function liftCoveredNotes(
  notes: readonly LayoutNode[],
  placed: readonly (Box & { readonly x: number; readonly y: number })[],
  out: Map<string, Placement>,
): void {
  const covered = notes
    .filter((note) => {
      const { width, height } = box(note)
      const { x, y } = note.position
      return placed.some(
        (b) => x < b.x + b.width && x + width > b.x && y < b.y + b.height && y + height > b.y,
      )
    })
    .sort((a, b) => a.position.x - b.position.x)
  let x = 0
  for (const note of covered) {
    const { width, height } = box(note)
    out.set(note.id, { x, y: -ROW_GAP - height })
    x += width + NOTE_GAP
  }
}

/**
 * Arrange a workflow graph. Returns positions for the nodes that move and sizes
 * for refitted frames; anything absent stays as it is.
 *
 * A frame counts as one box, so its members are laid out first, then the root
 * boxes with every edge into a frame redirected to the frame.
 */
export function layoutGraph(
  nodes: readonly LayoutNode[],
  edges: readonly StripEdge[],
  layout: CanvasLayout,
): Map<string, Placement> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const frameIds = new Set(nodes.filter(isFrameNode).map((frame) => frame.id))
  const ownerOf = (node: LayoutNode): string | undefined =>
    node.parentId !== undefined && frameIds.has(node.parentId) ? node.parentId : undefined
  const childrenByFrame = new Map<string, LayoutNode[]>()
  for (const node of nodes) {
    const owner = ownerOf(node)
    if (owner === undefined) continue
    const siblings = childrenByFrame.get(owner)
    if (siblings === undefined) childrenByFrame.set(owner, [node])
    else siblings.push(node)
  }
  const roots = nodes.filter((node) => ownerOf(node) === undefined)

  const out = new Map<string, Placement>()
  const rootBoxes = roots
    .filter((node) => node.type !== NOTE_NODE_TYPE)
    .map((node) => {
      const children = childrenByFrame.get(node.id)
      // A frame holding only notes, or nothing, keeps the size it has.
      return children?.some((child) => child.type !== NOTE_NODE_TYPE)
        ? arrangeFrame(node, children, edges, layout, out)
        : box(node)
    })
  const refitted = new Set([...out.keys()].map((id) => byId.get(id)!.parentId))

  const rootIds = new Set(rootBoxes.map((b) => b.id))
  const boxFor = (id: string): string | undefined => {
    const node = byId.get(id)
    const owner = node === undefined ? undefined : (ownerOf(node) ?? id)
    return owner !== undefined && rootIds.has(owner) ? owner : undefined
  }
  const collapsed: StripEdge[] = []
  for (const edge of edges) {
    const source = boxFor(edge.source)
    const target = boxFor(edge.target)
    if (source !== undefined && target !== undefined && source !== target) {
      collapsed.push({ source, target })
    }
  }

  const positions = arrange(rootBoxes, collapsed, layout)
  const placed = rootBoxes.map((b) => ({ ...b, ...positions.get(b.id)! }))
  for (const b of placed) {
    out.set(
      b.id,
      refitted.has(b.id) ? { x: b.x, y: b.y, width: b.width, height: b.height } : { x: b.x, y: b.y },
    )
  }
  liftCoveredNotes(roots.filter((node) => node.type === NOTE_NODE_TYPE), placed, out)
  return out
}
