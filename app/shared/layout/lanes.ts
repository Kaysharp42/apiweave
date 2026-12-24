import type { StripEdge } from "./strip"

/** Short branches off one step are laid out at most this many to a block. */
const MAX_BATCH = 6

export interface Lane {
  /** Starts as one of several long branches leaving a fork. */
  readonly branch: boolean
  readonly blocks: readonly (readonly string[])[]
}

interface Graph {
  readonly next: ReadonlyMap<string, readonly string[]>
  readonly previous: ReadonlyMap<string, readonly string[]>
}

function graphOf(ids: readonly string[], edges: readonly StripEdge[]): Graph {
  const next = new Map<string, string[]>(ids.map((id) => [id, []]))
  const previous = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const { source, target } of edges) {
    if (source === target || !next.has(source) || !next.has(target)) continue
    next.get(source)!.push(target)
    previous.get(target)!.push(source)
  }
  return { next, previous }
}

/** Depth-first from each root in turn: every step, listed as it is finished with. */
function finishOrder(roots: readonly string[], { next }: Graph): string[] {
  const seen = new Set<string>()
  const finished: string[] = []
  for (const root of roots) {
    if (seen.has(root)) continue
    seen.add(root)
    // Iterative: a chain can be thousands long.
    const path = [{ id: root, at: 0 }]
    while (path.length > 0) {
      const top = path.at(-1)!
      const target = next.get(top.id)![top.at++]
      if (target === undefined) {
        finished.push(top.id)
        path.pop()
      } else if (!seen.has(target)) {
        seen.add(target)
        path.push({ id: target, at: 0 })
      }
    }
  }
  return finished
}

/** The graph without the edges that close a loop, and its steps each after all that lead to it. */
function withoutLoops(ids: readonly string[], edges: readonly StripEdge[]): { dag: Graph; order: string[] } {
  const graph = graphOf(ids, edges)
  const entries = ids.filter((id) => graph.previous.get(id)!.length === 0)
  // The other ids enter what can only be reached around a loop.
  const finishedAt = new Map(finishOrder([...entries, ...ids], graph).map((id, i) => [id, i]))
  const forward = ids.flatMap((source) =>
    graph.next
      .get(source)!
      .filter((target) => finishedAt.get(source)! > finishedAt.get(target)!)
      .map((target) => ({ source, target })),
  )
  // Walked backwards, so that the reversed result follows the order of `ids` and `edges`.
  const dag = graphOf(ids, forward.reverse())
  const roots = [...ids].reverse().filter((id) => dag.previous.get(id)!.length === 0)
  return { dag, order: finishOrder(roots, dag).reverse() }
}

/**
 * For each step, the last one every path to it goes through ("" when there is
 * none): the fork a join belongs to, and otherwise the step before.
 */
function gatesOf({ previous }: Graph, order: readonly string[]): Map<string, string> {
  const position = new Map(order.map((id, i) => [id, i]))
  position.set("", -1)
  const gates = new Map<string, string>()
  const meet = (a: string, b: string): string => {
    while (a !== b) {
      if (position.get(a)! > position.get(b)!) a = gates.get(a)!
      else b = gates.get(b)!
    }
    return a
  }
  for (const id of order) {
    const from = previous.get(id)!
    gates.set(id, from.length === 0 ? "" : from.reduce(meet))
  }
  return gates
}

/**
 * A connected graph in the order someone would read it, cut into lanes: up to a
 * fork into long branches, then each branch, then what follows. A lane's blocks
 * keep a fork into many short branches from becoming one tall column.
 *
 * The order walks the tree of gates, so everything behind a fork stays together
 * and no edge leads back to an earlier lane or block (loops aside). `isLong` is
 * given the steps of one branch.
 */
export function lanesOf(
  ids: readonly string[],
  edges: readonly StripEdge[],
  isLong: (branch: readonly string[]) => boolean,
): Lane[] {
  const { dag, order: base } = withoutLoops(ids, edges)
  const gates = gatesOf(dag, base)
  const behind = new Map<string, string[]>([["", []], ...base.map((id): [string, string[]] => [id, []])])
  for (const id of base) behind.get(gates.get(id)!)!.push(id)
  const size = new Map<string, number>()
  for (const id of [...base].reverse()) {
    size.set(id, 1 + behind.get(id)!.reduce((sum, child) => sum + size.get(child)!, 0))
  }
  const subtree = (head: string): string[] => {
    const members = [head]
    for (let i = 0; i < members.length; i++) {
      for (const child of behind.get(members[i]!)!) members.push(child)
    }
    return members
  }

  const order: string[] = []
  /** Positions that start a lane, and whether it is a branch. */
  const laneAt = new Map<number, boolean>()
  const blockAt = new Set<number>()

  /** Note where the branches of a fork, read in the order `sorted`, start a lane or a block. */
  const cutFork = (sorted: readonly string[], short: readonly string[], long: readonly string[]): void => {
    const startOf = new Map<string, number>()
    let at = order.length
    for (const id of sorted) {
      startOf.set(id, at)
      at += size.get(id)!
    }
    const endOf = (id: string): number => startOf.get(id)! + size.get(id)!

    for (const head of long.length > 1 ? long : []) {
      laneAt.set(startOf.get(head)!, true)
      if (!laneAt.has(endOf(head))) laneAt.set(endOf(head), false)
    }
    if (short.length <= MAX_BATCH) return
    const batch = Math.ceil(short.length / Math.ceil(short.length / MAX_BATCH))
    for (let i = 0; i < short.length; i += batch) blockAt.add(startOf.get(short[i]!)!)
    blockAt.add(endOf(short.at(-1)!))
  }

  /** The steps right behind `gate` in reading order: its short branches, its long ones, then the joins. */
  const leave = (gate: string): string[] => {
    const steps = behind.get(gate)!
    const heads = new Set(steps.filter((id) => new Set(dag.previous.get(id)).size === (gate === "" ? 0 : 1)))
    const long = heads.size < 2 ? [] : [...heads].filter((head) => isLong(subtree(head)))
    const short = [...heads].filter((head) => !long.includes(head))
    // Entries stay in the order given: Start comes first.
    const sorted = gate === "" ? steps : [...short, ...long, ...steps.filter((id) => !heads.has(id))]
    if (heads.size > 1) cutFork(sorted, short, long)
    return sorted
  }

  const waiting = leave("").reverse()
  while (waiting.length > 0) {
    const id = waiting.pop()!
    order.push(id)
    const next = leave(id)
    for (let i = next.length - 1; i >= 0; i--) waiting.push(next[i]!)
  }

  const lanes: { branch: boolean; blocks: string[][] }[] = []
  order.forEach((id, at) => {
    const branch = laneAt.get(at)
    if (at === 0 || branch !== undefined) lanes.push({ branch: branch ?? false, blocks: [[id]] })
    else if (blockAt.has(at)) lanes.at(-1)!.blocks.push([id])
    else lanes.at(-1)!.blocks.at(-1)!.push(id)
  })
  return lanes
}