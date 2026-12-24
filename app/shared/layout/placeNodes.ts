import {
  FRAME_FALLBACK_HEIGHT,
  FRAME_FALLBACK_WIDTH,
  FRAME_MIN_HEIGHT,
  FRAME_MIN_WIDTH,
  GROUP_PAD,
  isFrameNode,
} from "../graph/frames"
import { NODE_FALLBACK_HEIGHT, NODE_FALLBACK_WIDTH } from "./layoutGraph"
import { NODE_GAP, RANK_GAP } from "./strip"
import { frameSize } from "./workflowLayout"

interface PlaceableNode {
  readonly nodeId: string
  readonly type: string
  readonly parentId?: string | undefined
  readonly position: { readonly x: number; readonly y: number }
  readonly config?: object | undefined
}

interface Edge {
  readonly source: string
  readonly target: string
}

interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface Size {
  readonly width: number
  readonly height: number
}

function sizeOf(node: PlaceableNode): Size {
  if (!isFrameNode(node)) return { width: NODE_FALLBACK_WIDTH, height: NODE_FALLBACK_HEIGHT }
  const { width, height } = frameSize(node)
  return { width: width ?? FRAME_FALLBACK_WIDTH, height: height ?? FRAME_FALLBACK_HEIGHT }
}

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** The nodes each node has an edge from, loops onto itself aside. */
function sourcesByTarget(edges: readonly Edge[]): Map<string, string[]> {
  const sourcesOf = new Map<string, string[]>()
  for (const { source, target } of edges) {
    if (source === target) continue
    const sources = sourcesOf.get(target)
    if (sources === undefined) sourcesOf.set(target, [source])
    else sources.push(source)
  }
  return sourcesOf
}

/** Predecessors first, so a chain reads left to right; a loop takes the first. */
function takeNext(
  pending: PlaceableNode[],
  sourcesOf: ReadonlyMap<string, readonly string[]>,
  waiting: ReadonlySet<string>,
): PlaceableNode {
  const ready = pending.findIndex((node) => !(sourcesOf.get(node.nodeId) ?? []).some((id) => waiting.has(id)))
  return pending.splice(Math.max(ready, 0), 1)[0]!
}

/** Where the search starts: right of `before`, else right of everything, else at `origin`. */
function startSpot(before: Rect | undefined, placed: readonly Rect[], origin: number): { x: number; y: number } {
  if (before !== undefined) return { x: before.x + before.width + RANK_GAP, y: before.y }
  if (placed.length === 0) return { x: origin, y: origin }
  return {
    x: Math.max(...placed.map((box) => box.x + box.width)) + RANK_GAP,
    y: Math.min(...placed.map((box) => box.y)),
  }
}

/** The first `y` from `rect.y` down where `rect` covers none of `placed`. */
function freeY(rect: Rect, placed: readonly Rect[]): number {
  const column = placed.filter((box) => rect.x < box.x + box.width && rect.x + rect.width > box.x)
  let y = rect.y
  for (;;) {
    const hit = column.find((box) => y < box.y + box.height && y + rect.height > box.y)
    if (hit === undefined) return y
    y = hit.y + hit.height + NODE_GAP
  }
}

/**
 * Free spots for `pending` among `boxes`: right of a predecessor, else right of
 * everything. One that would reach past `right` goes below, from the left edge.
 */
function placeAmong(
  pending: PlaceableNode[],
  boxes: Map<string, Rect>,
  sizes: ReadonlyMap<string, Size>,
  edges: readonly Edge[],
  origin: number,
  right: number,
): void {
  const waiting = new Set(pending.map((node) => node.nodeId))
  const sourcesOf = sourcesByTarget(edges)
  // Where the last search from a start ended. Boxes are only added, so a search
  // for the same size from there retraces it: a long fan-out resumes, not restarts.
  const reached = new Map<string, number>()
  while (pending.length > 0) {
    const id = takeNext(pending, sourcesOf, waiting).nodeId
    const size = sizes.get(id)!
    const before = (sourcesOf.get(id) ?? []).map((source) => boxes.get(source)).find((box) => box !== undefined)
    const placed = [...boxes.values()]
    const spot = startSpot(before, placed, origin)
    const x = spot.x + size.width > right ? origin : spot.x
    const y = spot.y
    const start = `${x},${y},${size.width},${size.height}`
    const free = freeY({ x, y: reached.get(start) ?? y, ...size }, placed)
    reached.set(start, free)
    boxes.set(id, { x, y: free, ...size })
    waiting.delete(id)
  }
}

/**
 * Give each node in `unplaced` a free spot, moving nothing else: what keeps an
 * agent's new steps from stacking until the workflow is arranged. A frame grows
 * to hold what lands inside it.
 */
export function placeNodes<N extends PlaceableNode>(
  nodes: readonly N[],
  edges: readonly Edge[],
  unplaced: ReadonlySet<string>,
): N[] {
  if (unplaced.size === 0) return [...nodes]
  const frames = new Set(nodes.filter(isFrameNode).map((frame) => frame.nodeId))
  const ownerOf = (node: PlaceableNode): string | undefined =>
    node.parentId !== undefined && frames.has(node.parentId) ? node.parentId : undefined
  const sizes = new Map(nodes.map((node) => [node.nodeId, sizeOf(node)]))
  const out = new Map(nodes.map((node) => [node.nodeId, node]))

  const place = (members: readonly N[], links: readonly Edge[], origin: number, right = Infinity): Map<string, Rect> => {
    const boxes = new Map<string, Rect>(
      members
        .filter((node) => !unplaced.has(node.nodeId))
        .map((node) => [node.nodeId, { ...node.position, ...sizes.get(node.nodeId)! }]),
    )
    const pending = members.filter((node) => unplaced.has(node.nodeId))
    placeAmong([...pending], boxes, sizes, links, origin, right)
    for (const node of pending) {
      const { x, y } = boxes.get(node.nodeId)!
      out.set(node.nodeId, { ...out.get(node.nodeId)!, position: { x, y } })
    }
    return boxes
  }

  for (const frame of nodes.filter(isFrameNode)) {
    const members = nodes.filter((node) => ownerOf(node) === frame.nodeId)
    if (!members.some((node) => unplaced.has(node.nodeId))) continue
    const current = unplaced.has(frame.nodeId) ? { width: FRAME_MIN_WIDTH, height: FRAME_MIN_HEIGHT } : sizes.get(frame.nodeId)!
    const fit = (right?: number): Size => {
      const boxes = [...place(members, edges, GROUP_PAD, right).values()]
      return {
        width: Math.max(current.width, ...boxes.map((box) => box.x + box.width + GROUP_PAD)),
        height: Math.max(current.height, ...boxes.map((box) => box.y + box.height + GROUP_PAD)),
      }
    }
    // A frame without a spot yet gets a free one below, at its new size.
    const neighbours = unplaced.has(frame.nodeId)
      ? []
      : nodes.filter((node) => node !== frame && ownerOf(node) === ownerOf(frame) && !unplaced.has(node.nodeId))
    const coversOne = (size: Size): boolean =>
      neighbours.some((node) => overlap({ ...frame.position, ...size }, { ...node.position, ...sizes.get(node.nodeId)! }))
    let size = fit()
    if (coversOne(size)) {
      // Grow down instead of right, unless that covers something too.
      size = fit(current.width - GROUP_PAD)
      if (coversOne(size)) size = fit()
    }
    sizes.set(frame.nodeId, size)
    out.set(frame.nodeId, { ...frame, config: { ...frame.config, ...size } })
  }

  // Outside its frame, an edge to a member is an edge to the frame.
  const rootOf = new Map(nodes.map((node) => [node.nodeId, ownerOf(node) ?? node.nodeId]))
  const links = edges.map((edge) => ({
    source: rootOf.get(edge.source) ?? edge.source,
    target: rootOf.get(edge.target) ?? edge.target,
  }))
  place(nodes.filter((node) => ownerOf(node) === undefined), links, 0)
  return nodes.map((node) => out.get(node.nodeId)!)
}
