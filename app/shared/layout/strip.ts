import dagre from "@dagrejs/dagre"

// dagre's Sugiyama layered layout is the "logical flow + minimal edge crossings"
// engine. Every layout starts from the one left-to-right line it draws.

export const NODE_GAP = 60
export const RANK_GAP = 90

export interface StripBox {
  readonly id: string
  readonly width: number
  readonly height: number
}

export interface StripEdge {
  readonly source: string
  readonly target: string
}

export interface StripItem extends StripBox {
  readonly x: number
  readonly y: number
  /** Column in the line, counted from the left. */
  readonly rank: number
}

export interface Strip {
  readonly items: readonly StripItem[]
  readonly ranks: readonly { readonly from: number; readonly to: number }[]
  /** How many edges a cut after each rank would sever. */
  readonly crossing: readonly number[]
}

export function dagreStrip(boxes: readonly StripBox[], edges: readonly StripEdge[]): Strip {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: "LR", nodesep: NODE_GAP, ranksep: RANK_GAP })
  for (const box of boxes) g.setNode(box.id, { width: box.width, height: box.height })
  const ids = new Set(boxes.map((box) => box.id))
  const inside = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  for (const e of inside) g.setEdge(e.source, e.target)
  dagre.layout(g)

  // Boxes of one dagre rank share a centre, whatever their widths.
  const center = (id: string): number => Math.round(g.node(id).x)
  const centers = [...new Set(boxes.map((box) => center(box.id)))].sort((a, b) => a - b)
  const rankOf = new Map(boxes.map((box) => [box.id, centers.indexOf(center(box.id))]))
  const items = boxes.map((box) => {
    const { x, y } = g.node(box.id)
    return { ...box, x: x - box.width / 2, y: y - box.height / 2, rank: rankOf.get(box.id)! }
  })
  const ranks = centers.map((_, rank) => {
    const own = items.filter((item) => item.rank === rank)
    return { from: Math.min(...own.map((i) => i.x)), to: Math.max(...own.map((i) => i.x + i.width)) }
  })
  const crossing = ranks.map(
    (_, rank) =>
      inside.filter((e) => {
        const a = rankOf.get(e.source)!
        const b = rankOf.get(e.target)!
        return Math.min(a, b) <= rank && Math.max(a, b) > rank
      }).length,
  )
  return { items, ranks, crossing }
}

/** Unconnected boxes side by side: a strip that can be cut anywhere. */
export function looseStrip(boxes: readonly StripBox[]): Strip {
  let x = 0
  const items = boxes.map((box, rank) => {
    const item = { ...box, x, y: 0, rank }
    x += box.width + RANK_GAP
    return item
  })
  return {
    items,
    ranks: items.map((i) => ({ from: i.x, to: i.x + i.width })),
    // One severed edge is what a cut costs nothing for.
    crossing: items.map(() => 1),
  }
}
