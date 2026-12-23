import type { Chapter, ChapterNode } from "../types"
import { isCanvasOnlyNode, isFrameNode } from "../graph/frames"
import { components, NODE_FALLBACK_HEIGHT, NODE_FALLBACK_WIDTH } from "./layoutGraph"
import { dagreStrip, type StripEdge } from "./strip"

const MIN_STEPS = 3
const MAX_STEPS = 25
const NAME_LENGTH = 60
/** dagre recurses along a chain and overflows the stack on a very long one. */
const MAX_WORKFLOW_STEPS = 1500

/** One column of the dagre line, and how many edges a cut after it would sever. */
interface Rank {
  readonly nodes: ChapterNode[]
  readonly crossing: number
}

/** A run of neighbouring ranks. */
type Piece = Rank[]

interface Subject {
  /** What makes two subjects the same: `order-items` and `orderItems` do not differ by case or dashes. */
  readonly key: string
  readonly name: string
}

/**
 * Every step's column, one connected part after another, in the order the rows
 * layout reads them: the part with Start first, then by size.
 */
function ranksOf(steps: readonly ChapterNode[], edges: readonly StripEdge[]): Rank[] {
  const byId = new Map(steps.map((n) => [n.nodeId, n]))
  const boxes = steps.map((n) => ({
    id: n.nodeId,
    type: n.type,
    width: NODE_FALLBACK_WIDTH,
    height: NODE_FALLBACK_HEIGHT,
  }))
  const hasStart = (part: readonly { type?: string | undefined }[]): number => (part.some((b) => b.type === "start") ? 1 : 0)
  const parts = components(boxes, edges).sort((a, b) => hasStart(b) - hasStart(a) || b.length - a.length)

  return parts.flatMap((part) => {
    const strip = dagreStrip(part, edges)
    const ranks = strip.ranks.map((_, rank) => ({ nodes: [] as ChapterNode[], crossing: strip.crossing[rank]! }))
    for (const item of [...strip.items].sort((a, b) => a.y - b.y)) {
      ranks[item.rank]!.nodes.push(byId.get(item.id)!)
    }
    return ranks
  })
}

/** Start opens the first chapter and every End closes the last, wherever dagre put them. */
function moveTerminals(ranks: readonly Rank[]): Rank[] {
  const starts: ChapterNode[] = []
  const ends: ChapterNode[] = []
  const rest: Rank[] = []
  for (const rank of ranks) {
    const nodes = rank.nodes.filter((n) => n.type !== "start" && n.type !== "end")
    for (const node of rank.nodes) {
      if (node.type === "start") starts.push(node)
      else if (node.type === "end") ends.push(node)
    }
    if (nodes.length > 0) rest.push({ nodes, crossing: rank.crossing })
  }
  if (rest.length === 0) return []
  rest[0]!.nodes.unshift(...starts)
  rest.at(-1)!.nodes.push(...ends)
  return rest
}

/** A check belongs with the request before it, so it never opens a piece. */
function keepChecksBack(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = []
  for (const piece of pieces) {
    const previous = out.at(-1)
    let from = 0
    // A new connected part (nothing crosses into it) has no request to go back to.
    if (previous !== undefined && previous.at(-1)!.crossing > 0) {
      while (from < piece.length && piece[from]!.nodes.every((n) => n.type === "assertion")) {
        previous.push(piece[from]!)
        from++
      }
    }
    if (from < piece.length) out.push(piece.slice(from))
  }
  return out
}

/** Cut wherever a single edge, or none, leads on. */
function cut(ranks: readonly Rank[]): Piece[] {
  const pieces: Piece[] = []
  let piece: Piece = []
  for (const rank of ranks) {
    piece.push(rank)
    if (rank.crossing <= 1) {
      pieces.push(piece)
      piece = []
    }
  }
  if (piece.length > 0) pieces.push(piece)
  return keepChecksBack(pieces)
}

/** `order-items` -> `Order items`. */
function readable(word: string): string {
  const spaced = word.replace(/[-_\s]+/g, " ").trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const ID = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[a-f]*\d)[0-9a-f]{8,})$/i
const VERSION = /^v\d+(\.\d+)*$/i
/** A first segment that is a host rather than a path: `api.example.com`, `localhost:3000`. */
const HOST = /^(localhost|[^:/]+\.[a-z]{2,}|[^/]*:\d+)(:\d+)?$/i

/** A URL's host (when it names one) and path segments, placeholders marked `{}`. */
function urlParts(url: string): { host: string | undefined; path: string[] } {
  const plain = url.trim().replace(/\{\{[^}]*\}\}/g, "{}").split(/[?#]/)[0]!
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(plain)
  const segments = plain.slice(scheme?.[0].length ?? 0).split("/")
  const first = segments[0]!
  const hasHost = scheme !== null || HOST.test(first)
  return {
    host: hasHost ? first.replace(/^.*@/, "").replace(/:\d+$/, "") : undefined,
    path: segments.slice(hasHost ? 1 : 0).filter((segment) => segment !== ""),
  }
}

function named(name: string): Subject | null {
  return name === "" ? null : { key: name.toLowerCase(), name }
}

const urlOf = (config: { url?: unknown }): string => (typeof config.url === "string" ? config.url : "")

/** The path segments of a request that name something. */
function resourcesOf(node: ChapterNode): string[] {
  if (!["http-request", "sse", "websocket"].includes(node.type)) return []
  return urlParts(urlOf((node.config ?? {}) as { url?: unknown })).path.filter(
    (segment) =>
      !/^api$/i.test(segment) &&
      !VERSION.test(segment) &&
      !ID.test(segment) &&
      // Placeholders, and the `:id` and `{id}` of a path template.
      !/[{}]|^:/.test(segment),
  )
}

/**
 * How many leading segments say nothing about a step: the `/shop` of
 * `/shop/orders` and `/shop/carts`. What every path starts with is dropped when
 * at least two different segments follow it, so `/orders/items` stays about
 * orders.
 */
function sharedPrefix(paths: readonly (readonly string[])[]): number {
  const segment = (path: readonly string[], at: number): string | undefined => path[at]?.toLowerCase()
  const first = paths[0] ?? []
  let depth = 0
  while (depth < first.length && paths.every((path) => segment(path, depth) === segment(first, depth))) depth++
  const following = new Set(paths.flatMap((path) => segment(path, depth) ?? []))
  return following.size < 2 ? 0 : depth
}

type Config = { url?: unknown; service?: unknown }

function requestSubject(node: ChapterNode, prefix: number): Subject | null {
  const resources = resourcesOf(node)
  // A request for the prefix itself is still about it.
  return named(readable(resources[prefix] ?? resources.at(-1) ?? ""))
}

function hostSubject(node: ChapterNode): Subject | null {
  const host = urlParts(urlOf((node.config ?? {}) as Config)).host
  return host === undefined || host.includes("{}") ? null : named(host.replace(/^www\./i, ""))
}

function serviceSubject(node: ChapterNode): Subject | null {
  const { service } = (node.config ?? {}) as Config
  return named(typeof service === "string" ? (service.split(".").at(-1) ?? "") : "")
}

function calledSubject(node: ChapterNode): Subject | null {
  // The label the palette gives says nothing about what is called.
  const label = node.label?.trim() ?? ""
  return /^call workflow$/i.test(label) ? null : named(label)
}

const SUBJECT_BY_TYPE: Readonly<Record<string, (node: ChapterNode, prefix: number) => Subject | null>> = {
  "http-request": requestSubject,
  sse: requestSubject,
  websocket: requestSubject,
  grpc: serviceSubject,
  browser: hostSubject,
  workflow: calledSubject,
}

/** What a step is about, or null for the ones that only serve their neighbours. */
function subjectOf(node: ChapterNode, prefix: number): Subject | null {
  return SUBJECT_BY_TYPE[node.type]?.(node, prefix) ?? null
}

const stepsIn = (piece: Piece): number => piece.reduce((sum, rank) => sum + rank.nodes.length, 0)

type SubjectOf = (node: ChapterNode) => Subject | null

/** The most common subject of a piece, the first seen winning a tie. */
function pieceSubject(piece: Piece, subjectOf: SubjectOf): Subject | null {
  const subjects = piece.flatMap((rank) => rank.nodes.flatMap((node) => subjectOf(node) ?? []))
  const counts = new Map<string, number>()
  for (const { key } of subjects) counts.set(key, (counts.get(key) ?? 0) + 1)
  // A map keeps insertion order and the sort is stable, so ties keep the first.
  const [best] = [...counts].sort((a, b) => b[1] - a[1])
  return subjects.find((subject) => subject.key === best?.[0]) ?? null
}

/** Join neighbours about the same thing, or where one is about nothing. */
function joinAlike(pieces: readonly Piece[], subjectOf: SubjectOf): Piece[] {
  const out: Piece[] = []
  let last: Subject | null = null
  for (const piece of pieces) {
    const subject = pieceSubject(piece, subjectOf)
    const previous = out.at(-1)
    if (previous !== undefined && (subject === null || last === null || subject.key === last.key)) {
      previous.push(...piece)
      last = pieceSubject(previous, subjectOf)
    } else {
      out.push([...piece])
      last = subject
    }
  }
  return out
}

function joinSmall(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = []
  for (const piece of pieces) {
    const previous = out.at(-1)
    // A first piece that is too small takes the next one in.
    if (previous !== undefined && (stepsIn(piece) < MIN_STEPS || stepsIn(previous) < MIN_STEPS)) {
      previous.push(...piece)
    } else {
      out.push([...piece])
    }
  }
  return out
}

/** Where to halve a piece: the fewest edges crossing, the middle breaking ties. */
function bestCut(piece: Piece, total: number): number | undefined {
  let before = 0
  const cuts = piece.slice(0, -1).map((rank, index) => {
    before += rank.nodes.length
    return { at: index + 1, before, crossing: rank.crossing }
  })
  return cuts
    .filter((cut) => cut.before >= MIN_STEPS && total - cut.before >= MIN_STEPS)
    .sort((a, b) => a.crossing - b.crossing || Math.abs(total / 2 - a.before) - Math.abs(total / 2 - b.before))[0]?.at
}

/** Halve an oversized piece until each half is small enough. */
function split(piece: Piece): Piece[] {
  const total = stepsIn(piece)
  const at = total > MAX_STEPS ? bestCut(piece, total) : undefined
  if (at === undefined) return [piece]
  return keepChecksBack([piece.slice(0, at), piece.slice(at)]).flatMap((half) =>
    // Moving checks back can undo the cut; then nothing helps.
    stepsIn(half) < total ? split(half) : [half],
  )
}

/** Unique names, none longer than a frame may be called. */
function namer(taken: readonly string[]): (base: string) => string {
  const used = new Set(taken)
  return (base) => {
    let name = base.slice(0, NAME_LENGTH).trim()
    for (let n = 2; used.has(name); n++) {
      const suffix = ` (${n})`
      name = base.slice(0, NAME_LENGTH - suffix.length).trim() + suffix
    }
    used.add(name)
    return name
  }
}

/**
 * Find chapters nobody drew among the steps that are in no frame: cut the dagre
 * line where a single edge leads on, name each piece after what its requests
 * call, and join equal neighbours. In reading order.
 *
 * A single chapter is not a map, so without a frame already there the answer is
 * none at all.
 */
export function findChapters(nodes: readonly ChapterNode[], edges: readonly StripEdge[]): Chapter[] {
  const frames = nodes.filter(isFrameNode)
  const frameIds = new Set(frames.map((frame) => frame.nodeId))
  const steps = nodes.filter(
    (n) => !isCanvasOnlyNode(n) && (n.parentId === undefined || !frameIds.has(n.parentId)),
  )
  if (steps.length > MAX_WORKFLOW_STEPS) return []
  const ranks = moveTerminals(ranksOf(steps, edges))
  const prefix = sharedPrefix(steps.map(resourcesOf).filter((path) => path.length > 0))
  const about: SubjectOf = (node) => subjectOf(node, prefix)
  const pieces = joinAlike(joinSmall(joinAlike(cut(ranks), about)), about).flatMap(split)
  if (pieces.length < 2 && frames.length === 0) return []

  const unique = namer(frames.flatMap((frame) => (frame.label ? [frame.label] : [])))
  return pieces.map((piece) => {
    const members = piece.flatMap((rank) => rank.nodes)
    const first = members.find((n) => n.type !== "start" && n.type !== "end")
    return {
      name: unique(pieceSubject(piece, about)?.name ?? (first?.label?.trim() || "Steps")),
      nodeIds: members.map((n) => n.nodeId),
    }
  })
}
