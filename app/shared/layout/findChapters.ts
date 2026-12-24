import type { Chapter, ChapterNode } from "../types"
import { isCanvasOnlyNode, isFrameNode } from "../graph/frames"
import { lanesOf, type Lane } from "./lanes"
import { components } from "./layoutGraph"
import { crossingsOf, type StripEdge } from "./strip"

const MIN_STEPS = 3
const MAX_STEPS = 25
const NAME_LENGTH = 60
/** A branch with this many steps is told as its own story. */
const LONG_BRANCH = 6

/** One step in reading order, and how many steps a cut after it would part from one leading to them. */
interface Rank {
  readonly node: ChapterNode
  readonly crossing: number
}

/** A run of neighbouring ranks. */
type Piece = Rank[]

/** Unframed steps that are read one after another, with no frame or fork between. */
interface Run {
  readonly steps: readonly ChapterNode[]
  /** Which long branch it starts in or belongs to, counted from 1. */
  readonly branch: number | undefined
}

interface Subject {
  /** What makes two subjects the same: `order-items` and `orderItems` do not differ by case or dashes. */
  readonly key: string
  readonly name: string
}

/** One lane's unframed steps, as the runs between its frames. */
function splitAtFrames(
  lane: Lane,
  stepOf: (id: string) => ChapterNode | "frame" | undefined,
): ChapterNode[][] {
  const runs: ChapterNode[][] = [[]]
  for (const id of lane.blocks.flat()) {
    const step = stepOf(id)
    if (step === "frame") runs.push([])
    else if (step !== undefined) runs.at(-1)!.push(step)
  }
  return runs.filter((run) => run.length > 0)
}

/** Every End that several steps lead to: it belongs to no one chapter. */
function sharedEnds(steps: Iterable<ChapterNode>, links: readonly StripEdge[]): Set<string> {
  const before = new Map<string, Set<string>>()
  for (const { source, target } of links) before.set(target, (before.get(target) ?? new Set()).add(source))
  return new Set(
    [...steps].filter((n) => n.type === "end" && (before.get(n.nodeId)?.size ?? 0) > 1).map((n) => n.nodeId),
  )
}

/**
 * The runs of every connected part, the one with Start first and then by size,
 * and the steps connected to nothing. A frame counts as one step, and ends a run.
 */
function runsOf(
  steps: readonly ChapterNode[],
  frameIds: ReadonlySet<string>,
  edges: readonly StripEdge[],
): { runs: Run[]; unconnected: ChapterNode[] } {
  const frameOf = (n: ChapterNode): string | undefined =>
    n.parentId !== undefined && frameIds.has(n.parentId) ? n.parentId : undefined
  const unframed = new Map(steps.filter((n) => frameOf(n) === undefined).map((n) => [n.nodeId, n]))
  const boxOf = new Map(steps.map((n) => [n.nodeId, frameOf(n) ?? n.nodeId]))
  const boxes = [...new Set(boxOf.values())].map((id) => ({ id, type: unframed.get(id)?.type, width: 0, height: 0 }))
  const links = edges.flatMap((edge) => {
    const source = boxOf.get(edge.source)
    const target = boxOf.get(edge.target)
    return source === undefined || target === undefined || source === target ? [] : [{ source, target }]
  })

  const hasStart = (part: typeof boxes): number => (part.some((b) => b.type === "start") ? 1 : 0)
  const parts = components(boxes, links).sort((a, b) => hasStart(b) - hasStart(a) || b.length - a.length)
  const isLong = (branch: readonly string[]): boolean => branch.filter((id) => unframed.has(id)).length >= LONG_BRANCH

  const shared = sharedEnds(unframed.values(), links)
  const stepOf = (id: string): ChapterNode | "frame" | undefined =>
    shared.has(id) ? undefined : (unframed.get(id) ?? "frame")

  const runs: Run[] = []
  const unconnected: ChapterNode[] = []
  let branches = 0
  for (const part of parts) {
    if (part.length === 1) {
      const step = unframed.get(part[0]!.id)
      if (step) unconnected.push(step)
      continue
    }
    const ids = [...part].sort((a, b) => Number(b.type === "start") - Number(a.type === "start")).map((b) => b.id)
    for (const lane of lanesOf(ids, links, isLong)) {
      const branch = lane.branch ? ++branches : undefined
      for (const run of splitAtFrames(lane, stepOf)) runs.push({ steps: run, branch })
    }
  }
  return { runs, unconnected }
}

/** A run's steps, each knowing how the run's own edges pass it by. */
function ranksOf(run: readonly ChapterNode[], edges: readonly StripEdge[], ends: ReadonlySet<string>): Rank[] {
  const at = new Map(run.map((n, i) => [n.nodeId, i]))
  const crossing = crossingsOf(run.length, edges, (id) => at.get(id), ends)
  return run.map((node, i) => ({ node, crossing: crossing[i]! }))
}

/** A check belongs with the request before it, so it never opens a piece. */
function keepChecksBack(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = []
  for (const piece of pieces) {
    const previous = out.at(-1)
    let from = 0
    // A new connected part (nothing crosses into it) has no request to go back to.
    if (previous !== undefined && previous.at(-1)!.crossing > 0) {
      while (from < piece.length && piece[from]!.node.type === "assertion") {
        previous.push(piece[from]!)
        from++
      }
    }
    if (from < piece.length) out.push(piece.slice(from))
  }
  return out
}

/** Cut wherever a single step, or none, is led to. */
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

type SubjectOf = (node: ChapterNode) => Subject | null

/** The most common subject of a piece, the first seen winning a tie. */
function pieceSubject(piece: Piece, subjectOf: SubjectOf): Subject | null {
  const subjects = piece.flatMap(({ node }) => subjectOf(node) ?? [])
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
    if (previous !== undefined && (piece.length < MIN_STEPS || previous.length < MIN_STEPS)) {
      previous.push(...piece)
    } else {
      out.push([...piece])
    }
  }
  return out
}

/**
 * Where to halve a piece: the fewest steps led to across it, the middle breaking
 * ties. Within the middle half when it can be, since the branches of a wide fork
 * get fewer towards its end and would be cut off three at a time.
 */
function bestCut(piece: Piece): number | undefined {
  const total = piece.length
  const cuts = piece.slice(0, -1).map(({ crossing }, index) => ({ at: index + 1, crossing }))
  const best = (least: number): number | undefined =>
    cuts
      .filter(({ at }) => at >= least && total - at >= least)
      .sort((a, b) => a.crossing - b.crossing || Math.abs(total / 2 - a.at) - Math.abs(total / 2 - b.at))[0]?.at
  return best(total / 4) ?? best(MIN_STEPS)
}

/** Halve an oversized piece until each half is small enough. */
function split(piece: Piece): Piece[] {
  const at = piece.length > MAX_STEPS ? bestCut(piece) : undefined
  if (at === undefined) return [piece]
  const halves = keepChecksBack([piece.slice(0, at), piece.slice(at)])
  // Moving checks back can undo the cut, or leave next to nothing after it.
  if (halves.length < 2 || halves.some((half) => half.length < MIN_STEPS)) return [piece]
  return halves.flatMap(split)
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
 * Find chapters nobody drew among the steps that are in no frame: read the
 * workflow fork by fork and branch by branch, cut each run where a single step
 * is led to, name each piece after what its requests call, and join equal
 * neighbours. Chapters are stretches of one reading order, so they never lead
 * back into one another. In reading order.
 *
 * A single chapter is not a map, so without a frame already there the answer is
 * none at all.
 */
export function findChapters(nodes: readonly ChapterNode[], edges: readonly StripEdge[]): Chapter[] {
  const frames = nodes.filter(isFrameNode)
  const frameIds = new Set(frames.map((frame) => frame.nodeId))
  const steps = nodes.filter((n) => !isCanvasOnlyNode(n))
  const { runs, unconnected } = runsOf(steps, frameIds, edges)

  // Each run looks only at the edges leaving its own steps.
  const leaving = new Map<string, StripEdge[]>()
  for (const edge of edges) {
    const list = leaving.get(edge.source)
    if (list === undefined) leaving.set(edge.source, [edge])
    else list.push(edge)
  }
  const ends = new Set(steps.filter((n) => n.type === "end").map((n) => n.nodeId))
  const unframed = steps.filter((n) => n.parentId === undefined || !frameIds.has(n.parentId))
  const prefix = sharedPrefix(unframed.map(resourcesOf).filter((path) => path.length > 0))
  const about: SubjectOf = (node) => subjectOf(node, prefix)

  const found = runs
    // A step or two on their own, like a merge and End, read better as themselves.
    .filter((run) => run.steps.length >= MIN_STEPS)
    .flatMap((run) =>
      joinAlike(joinSmall(joinAlike(cut(ranksOf(run.steps, run.steps.flatMap((n) => leaving.get(n.nodeId) ?? []), ends)), about)), about)
        .flatMap(split)
        .map((piece) => {
          const members = piece.map(({ node }) => node)
          const first = members.find((n) => n.type !== "start" && n.type !== "end")
          return {
            members,
            subject: pieceSubject(piece, about)?.name,
            label: first?.label?.trim() || undefined,
            branch: run.branch,
          }
        }),
    )

  const labels = new Map<string, number>()
  for (const { subject, label } of found) {
    if (subject === undefined && label !== undefined) {
      labels.set(label.toLowerCase(), (labels.get(label.toLowerCase()) ?? 0) + 1)
    }
  }
  const chapters = found.map(({ members, subject, label, branch }) => {
    const own = label !== undefined && labels.get(label.toLowerCase()) === 1 ? label : undefined
    return { name: subject ?? own ?? (branch === undefined ? "Steps" : `Branch ${branch}`), members }
  })
  if (unconnected.length >= MIN_STEPS) {
    for (let i = 0; i < unconnected.length; i += MAX_STEPS) {
      chapters.push({ name: "Not connected", members: unconnected.slice(i, i + MAX_STEPS) })
    }
  }
  if (chapters.length < 2 && frames.length === 0) return []

  const unique = namer(frames.flatMap((frame) => (frame.label ? [frame.label] : [])))
  return chapters.map(({ name, members }) => ({ name: unique(name), nodeIds: members.map((n) => n.nodeId) }))
}
