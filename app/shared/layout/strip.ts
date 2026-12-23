import dagre from "@dagrejs/dagre"

// dagre's Sugiyama layered layout is the "logical flow + minimal edge crossings"
// engine. Every layout starts from the one left-to-right line it draws.

export const NODE_GAP = 60
export const RANK_GAP = 90
/** dagre recurses along a chain, and overflows the stack at about 2,000 steps. */
const MAX_DAGRE_BOXES = 800
/** A layout taller than this is checked for drifting downwards. */
const TALL = 1000
/** More edges than this into one End are not given to dagre. */
const MAX_END_EDGES = 6

export interface StripBox {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly type?: string | undefined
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
  /** How many steps a cut after each rank would part from one leading to them. */
  readonly crossing: readonly number[]
}

/**
 * For items in a row, how many distinct targets the edges passing each gap lead
 * to: a check's pass and fail are one way on. Targets in `ignored` do not count.
 */
export function crossingsOf(
  count: number,
  edges: readonly StripEdge[],
  at: (id: string) => number | undefined,
  ignored: ReadonlySet<string> = new Set(),
): number[] {
  // All edges into one target end there, so together they pass one unbroken span.
  const spans = new Map<string, [number, number]>()
  for (const { source, target } of edges) {
    const a = at(source)
    const b = at(target)
    if (a === undefined || b === undefined || ignored.has(target)) continue
    const [from, to] = spans.get(target) ?? [b, b]
    spans.set(target, [Math.min(from, a), Math.max(to, a)])
  }
  const opened = new Array<number>(count).fill(0)
  for (const [from, to] of spans.values()) {
    opened[from]!++
    opened[to]!--
  }
  let open = 0
  return opened.map((change) => (open += change))
}

type Centers = Map<string, { readonly x: number; readonly y: number }>

/** The edges with both ends among `boxes`. */
function edgesWithin(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripEdge[] {
  const ids = new Set(boxes.map((box) => box.id))
  return edges.filter((e) => ids.has(e.source) && ids.has(e.target))
}

/** The edges that neither go back nor only cut a longer way short: those would bend a straight line of steps. */
function forwardSteps(edges: readonly StripEdge[], column: ReadonlyMap<string, number>): StripEdge[] {
  const next = new Map<string, string[]>()
  for (const { source, target } of edges) {
    const list = next.get(source)
    if (list) list.push(target)
    else next.set(source, [target])
  }
  return edges.filter(({ source, target }) => {
    const [first, last] = [column.get(source)!, column.get(target)!]
    if (last <= first + 1) return last > first
    const seen = new Set([source])
    const waiting = next.get(source)!.filter((id) => id !== target)
    while (waiting.length > 0) {
      const id = waiting.pop()!
      if (id === target) return false
      if (seen.has(id) || column.get(id)! >= last) continue
      seen.add(id)
      waiting.push(...(next.get(id) ?? []))
    }
    return true
  })
}

/**
 * The edges dagre places by. Of many into one End only the one from furthest
 * along is kept: dagre lines each of the others up as a lane of its own, and
 * pushes every later step below them.
 */
function placingEdges(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripEdge[] {
  const all = edgesWithin(boxes, edges)
  const column = new Map(columnsOf(boxes, all).flatMap((own, i) => own.map((box): [string, number] => [box.id, i])))
  const inside = forwardSteps(all, column)
  const into = new Map<string, StripEdge[]>(boxes.filter((box) => box.type === "end").map((box) => [box.id, []]))
  for (const edge of inside) into.get(edge.target)?.push(edge)
  const crowded = [...into.values()].filter((list) => list.length > MAX_END_EDGES)
  if (crowded.length === 0) return inside
  const furthest = crowded.map((list) => list.reduce((a, b) => (column.get(b.source)! > column.get(a.source)! ? b : a)))
  const dropped = new Set(crowded.flat().filter((edge) => !furthest.includes(edge)))
  return inside.filter((edge) => !dropped.has(edge))
}

function dagreCenters(boxes: readonly StripBox[], edges: readonly StripEdge[]): Centers {
  const inside = placingEdges(boxes, edges)
  const [out, into] = [new Map<string, Set<string>>(), new Map<string, Set<string>>()]
  for (const { source, target } of inside) {
    out.set(source, (out.get(source) ?? new Set()).add(target))
    into.set(target, (into.get(target) ?? new Set()).add(source))
  }
  const weightOf = ({ source, target }: StripEdge): number =>
    out.get(source)!.size > 1 ? 3 : into.get(target)!.size > 1 ? 1 : 2
  const place = (align?: "UL"): { centers: Centers; height: number } => {
    const g = new dagre.graphlib.Graph()
    g.setDefaultEdgeLabel(() => ({}))
    // No room kept for edges that skip ranks: the router draws them in the gaps.
    g.setGraph({ rankdir: "LR", nodesep: NODE_GAP, edgesep: 0, ranksep: RANK_GAP, ...(align && { align }) })
    for (const box of boxes) g.setNode(box.id, { width: box.width, height: box.height })
    // Heavier near a fork, so a short branch starts there and waits at the join.
    for (const e of inside) g.setEdge(e.source, e.target, { weight: weightOf(e) })
    dagre.layout(g)
    const centers: Centers = new Map(boxes.map((box) => [box.id, { x: g.node(box.id).x, y: g.node(box.id).y }]))
    const ys = [...centers.values()].map((c) => c.y)
    return { centers, height: Math.max(...ys) - Math.min(...ys) }
  }
  const balanced = place()
  if (balanced.height <= TALL) return balanced.centers
  // dagre's balanced alignment steps ever lower along a line of steps that each
  // have a side branch; aligned to the top, such a line stays level.
  const level = place("UL")
  return level.height * 2 < balanced.height ? level.centers : balanced.centers
}

/** The boxes in columns, each after every box that leads into it. A loop is entered at any of its boxes. */
export function columnsOf(boxes: readonly StripBox[], edges: readonly StripEdge[]): StripBox[][] {
  const unplaced = new Map(boxes.map((box) => [box.id, box]))
  const waitingFor = new Map(boxes.map((box) => [box.id, 0]))
  const targets = new Map<string, string[]>(boxes.map((box) => [box.id, []]))
  for (const { source, target } of edgesWithin(boxes, edges)) {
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

/** Whether most neighbours in a column stand in the reverse of the order given. dagre has no preference. */
function isUpsideDown(boxes: readonly StripBox[], rankOf: ReadonlyMap<string, number>, centerOf: Centers): boolean {
  const last = new Map<number, number>()
  let downward = 0
  for (const { id } of boxes) {
    const rank = rankOf.get(id)!
    const { y } = centerOf.get(id)!
    const above = last.get(rank)
    if (above !== undefined) downward += Math.sign(y - above)
    last.set(rank, y)
  }
  return downward < 0
}

/** One line of the boxes, given in the order they are read. */
export function dagreStrip(boxes: readonly StripBox[], edges: readonly StripEdge[]): Strip {
  const inside = edgesWithin(boxes, edges)
  const centerOf = centersOf(boxes, inside)

  // Boxes of one dagre rank share a centre, whatever their widths.
  const center = (id: string): number => Math.round(centerOf.get(id)!.x)
  const centers = [...new Set(boxes.map((box) => center(box.id)))].sort((a, b) => a - b)
  const rankAt = new Map(centers.map((x, rank) => [x, rank]))
  const rankOf = new Map(boxes.map((box) => [box.id, rankAt.get(center(box.id))!]))
  const side = isUpsideDown(boxes, rankOf, centerOf) ? -1 : 1
  const items = boxes.map((box) => {
    const { x, y } = centerOf.get(box.id)!
    return { ...box, x: x - box.width / 2, y: side * y - box.height / 2, rank: rankOf.get(box.id)! }
  })
  const ranks = centers.map(() => ({ from: Infinity, to: -Infinity }))
  for (const item of items) {
    const rank = ranks[item.rank]!
    rank.from = Math.min(rank.from, item.x)
    rank.to = Math.max(rank.to, item.x + item.width)
  }
  const crossing = crossingsOf(centers.length, inside, (id) => rankOf.get(id))
  return { items, ranks, crossing }
}

/** Strips one after another in a single line, their middles level. */
export function joinStrips(strips: readonly Strip[]): Strip {
  if (strips.length === 1) return strips[0]!
  const items: StripItem[] = []
  const ranks: { from: number; to: number }[] = []
  const crossing: number[] = []
  let right = -RANK_GAP
  for (const strip of strips) {
    const dx = right + RANK_GAP - Math.min(...strip.ranks.map((r) => r.from))
    const top = Math.min(...strip.items.map((i) => i.y))
    const dy = -(top + Math.max(...strip.items.map((i) => i.y + i.height))) / 2
    // The cut between two strips costs nothing, like one through a single edge.
    if (ranks.length > 0) crossing[ranks.length - 1] = 1
    for (const item of strip.items) items.push({ ...item, x: item.x + dx, y: item.y + dy, rank: item.rank + ranks.length })
    for (const { from, to } of strip.ranks) ranks.push({ from: from + dx, to: to + dx })
    for (const cut of strip.crossing) crossing.push(cut)
    right = ranks.at(-1)!.to
  }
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
