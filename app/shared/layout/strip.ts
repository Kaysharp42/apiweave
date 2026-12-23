import dagre from "@dagrejs/dagre"

// dagre's Sugiyama layered layout is the "logical flow + minimal edge crossings"
// engine. Every layout starts from the one left-to-right line it draws.

export const NODE_GAP = 60
export const RANK_GAP = 90
/** dagre recurses along a chain, and overflows the stack at about 2,000 steps. */
const MAX_DAGRE_BOXES = 800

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

type Centers = Map<string, { readonly x: number; readonly y: number }>

/** The edges with both ends among `boxes`. */
function edgesWithin(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripEdge[] {
  const ids = new Set(boxes.map((box) => box.id))
  return edges.filter((e) => ids.has(e.source) && ids.has(e.target))
}

function dagreCenters(boxes: readonly StripBox[], edges: readonly StripEdge[]): Centers {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: "LR", nodesep: NODE_GAP, ranksep: RANK_GAP })
  for (const box of boxes) g.setNode(box.id, { width: box.width, height: box.height })
  for (const e of edgesWithin(boxes, edges)) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return new Map(boxes.map((box) => [box.id, { x: g.node(box.id).x, y: g.node(box.id).y }]))
}

/** The boxes in columns, each after every box that leads into it. A loop is entered at any of its boxes. */
function columnsOf(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripBox[][] {
  const unplaced = new Map(boxes.map((box) => [box.id, box]))
  const waitingFor = new Map(boxes.map((box) => [box.id, 0]))
  const targets = new Map<string, string[]>(boxes.map((box) => [box.id, []]))
  for (const { source, target } of edges) {
    targets.get(source)!.push(target)
    waitingFor.set(target, waitingFor.get(target)! + 1)
  }

  const columns: StripBox[][] = []
  let column = boxes.filter((box) => waitingFor.get(box.id) === 0)
  while (unplaced.size > 0) {
    if (column.length === 0) column = [unplaced.values().next().value!]
    columns.push(column)
    for (const box of column) unplaced.delete(box.id)
    column = column.flatMap((box) => targets.get(box.id)!).flatMap((target) => {
      const waiting = waitingFor.get(target)! - 1
      waitingFor.set(target, waiting)
      return waiting === 0 ? (unplaced.get(target) ?? []) : []
    })
  }
  return columns
}

/**
 * Cut a graph too long for dagre into pieces it can lay out, each holding the
 * steps that come next. Prefers to cut where the flow is a single step wide.
 */
function piecesOf(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripBox[][] {
  if (boxes.length <= MAX_DAGRE_BOXES) return [[...boxes]]
  const pieces: StripBox[][] = []
  let piece: StripBox[] = []
  for (const column of columnsOf(boxes, edges)) {
    piece.push(...column)
    if (piece.length >= (column.length === 1 ? MAX_DAGRE_BOXES / 2 : MAX_DAGRE_BOXES)) {
      pieces.push(piece)
      piece = []
    }
  }
  if (piece.length > 0) pieces.push(piece)
  return pieces
}

/** Every box's centre, the pieces one after another, each level with the step that leads into it. */
function centersOf(boxes: readonly StripBox[], edges: readonly StripEdge[]): Centers {
  const placed: Centers = new Map()
  let right = -RANK_GAP
  for (const piece of piecesOf(boxes, edges)) {
    const own = dagreCenters(piece, edges)
    const lead = edges.find((e) => placed.has(e.source) && own.has(e.target))
    const dy = lead === undefined ? 0 : placed.get(lead.source)!.y - own.get(lead.target)!.y
    const dx = right + RANK_GAP - Math.min(...piece.map((box) => own.get(box.id)!.x - box.width / 2))
    for (const box of piece) {
      const { x, y } = own.get(box.id)!
      placed.set(box.id, { x: x + dx, y: y + dy })
      right = Math.max(right, x + dx + box.width / 2)
    }
  }
  return placed
}

export function dagreStrip(boxes: readonly StripBox[], edges: readonly StripEdge[]): Strip {
  const inside = edgesWithin(boxes, edges)
  const centerOf = centersOf(boxes, inside)

  // Boxes of one dagre rank share a centre, whatever their widths.
  const center = (id: string): number => Math.round(centerOf.get(id)!.x)
  const centers = [...new Set(boxes.map((box) => center(box.id)))].sort((a, b) => a - b)
  const rankAt = new Map(centers.map((x, rank) => [x, rank]))
  const rankOf = new Map(boxes.map((box) => [box.id, rankAt.get(center(box.id))!]))
  const items = boxes.map((box) => {
    const { x, y } = centerOf.get(box.id)!
    return { ...box, x: x - box.width / 2, y: y - box.height / 2, rank: rankOf.get(box.id)! }
  })
  const ranks = centers.map(() => ({ from: Infinity, to: -Infinity }))
  for (const item of items) {
    const rank = ranks[item.rank]!
    rank.from = Math.min(rank.from, item.x)
    rank.to = Math.max(rank.to, item.x + item.width)
  }
  // An edge crosses every cut from its left end's rank up to its right end's.
  const opened = new Array<number>(centers.length).fill(0)
  for (const e of inside) {
    const a = rankOf.get(e.source)!
    const b = rankOf.get(e.target)!
    opened[Math.min(a, b)]!++
    opened[Math.max(a, b)]!--
  }
  let open = 0
  const crossing = opened.map((change) => (open += change))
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
