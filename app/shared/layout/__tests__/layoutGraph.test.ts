import { describe, expect, it } from "vitest"
import { layoutGraph } from "../layoutGraph"

const W = 280
const H = 96

interface Node {
  id: string
  type: string
  parentId?: string
  position: { x: number; y: number }
  width: number
  height: number
}

function step(id: string, type = "http-request"): Node {
  return { id, type, position: { x: 0, y: 0 }, width: W, height: H }
}

/** A spine with branches that skip ahead and rejoin. */
function branching(count: number, prefix = "n") {
  const nodes = Array.from({ length: count }, (_, i) => step(`${prefix}${i}`))
  const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i]!.id, target: n.id }))
  for (let i = 0; i + 3 < count; i += 4) edges.push({ source: nodes[i]!.id, target: nodes[i + 3]!.id })
  return { nodes, edges }
}

/** The root boxes where the layout put them. */
function rects(nodes: readonly Node[], placed: ReturnType<typeof layoutGraph>) {
  return nodes
    .filter((n) => n.parentId === undefined)
    .map((n) => ({ width: n.width, height: n.height, ...n.position, ...placed.get(n.id), id: n.id }))
}

function overlapping(list: ReturnType<typeof rects>): string[] {
  return list.flatMap((a, i) =>
    list
      .slice(i + 1)
      .filter((b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y)
      .map((b) => `${a.id}/${b.id}`),
  )
}

describe("layoutGraph", () => {
  it("wraps 94 branching steps so they are readable on one screen", () => {
    const { nodes, edges } = branching(94)
    const list = rects(nodes, layoutGraph(nodes, edges, "rows"))
    const width = Math.max(...list.map((r) => r.x + r.width))
    const height = Math.max(...list.map((r) => r.y + r.height))

    expect(Math.min(1600 / width, 848 / height)).toBeGreaterThanOrEqual(0.3)
    expect(overlapping(list)).toEqual([])
    expect(overlapping(rects(nodes, layoutGraph(nodes, edges, "line")))).toEqual([])
  })

  it("lays out more steps than dagre can take in one go, loops included", () => {
    const { nodes, edges } = branching(3000)
    edges.push({ source: "n2500", target: "n1200" })
    const row = rects(nodes, layoutGraph(nodes, edges, "line"))

    expect(row).toHaveLength(3000)
    const along = [...row].sort((a, b) => a.x - b.x)
    expect(along.every((box, i) => i === 0 || box.x >= along[i - 1]!.x + W || box.y !== along[i - 1]!.y)).toBe(true)
    // Read left to right from one piece to the next.
    expect(row[0]!.x).toBeLessThan(row[1000]!.x)
    expect(row[2600]!.x).toBeLessThan(row[2999]!.x)
    expect(layoutGraph(nodes, edges, "rows").size).toBe(3000)
  })

  it("keeps a line of unconnected steps side by side", () => {
    const nodes = Array.from({ length: 4 }, (_, i) => step(`n${i}`))
    const placed = [...layoutGraph(nodes, [], "line").values()]

    expect(new Set(placed.map((p) => p.y))).toEqual(new Set([0]))
    expect(new Set(placed.map((p) => p.x)).size).toBe(4)
  })

  it("keeps unconnected steps on the line when others are connected, in a frame too", () => {
    const nodes = Array.from({ length: 6 }, (_, i) => step(`n${i}`))
    const members = Array.from({ length: 3 }, (_, i) => ({ ...step(`m${i}`), parentId: "frame" }))
    const placed = layoutGraph(
      [...nodes, step("frame", "group"), ...members],
      [{ source: "n0", target: "n1" }],
      "line",
    )

    expect(nodes.map((n) => placed.get(n.id)!.x)).toEqual([0, 370, 740, 1110, 1480, 1850])
    expect(new Set(nodes.map((n) => placed.get(n.id)!.y)).size).toBe(1)
    expect(members.map((n) => placed.get(n.id))).toEqual([28, 398, 768].map((x) => ({ x, y: 28 })))
  })

  it("keeps a chain of six steps on one row", () => {
    const nodes = Array.from({ length: 6 }, (_, i) => step(`n${i}`))
    const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i]!.id, target: n.id }))
    const placed = layoutGraph(nodes, edges, "rows")

    expect(new Set([...placed.values()].map((p) => p.y))).toEqual(new Set([0]))
  })

  it("refits a frame around its members, laid out inside it", () => {
    const { nodes, edges } = branching(20)
    for (const node of nodes.slice(2, 16)) node.parentId = "frame"
    const frame = { ...step("frame", "group"), width: 300, height: 200 }
    const placed = layoutGraph([frame, ...nodes], edges, "rows")
    const size = placed.get("frame")!
    const members = nodes.slice(2, 16).map((n) => ({ ...n, ...placed.get(n.id)! }))

    for (const m of members) {
      expect(m.x).toBeGreaterThan(0)
      expect(m.y).toBeGreaterThan(0)
      expect(m.x + W).toBeLessThan(size.width!)
      expect(m.y + H).toBeLessThan(size.height!)
    }
    expect(overlapping(members.map((m) => ({ ...m, id: m.id })))).toEqual([])
    // Fourteen steps are longer than a row, so the frame wraps them too.
    expect(size.width!).toBeLessThan(14 * W)
  })

  it("starts a second, unconnected chain below the first", () => {
    const main = branching(4)
    main.nodes[0]!.type = "start"
    const other = branching(5, "x")
    const placed = layoutGraph([...other.nodes, ...main.nodes], [...other.edges, ...main.edges], "rows")
    const bottom = Math.max(...main.nodes.map((n) => placed.get(n.id)!.y + H))

    expect(Math.min(...other.nodes.map((n) => placed.get(n.id)!.y))).toBeGreaterThan(bottom)
  })

  it("moves a covered note above the workflow", () => {
    const { nodes, edges } = branching(3)
    const note = { ...step("note", "note"), position: { x: 50, y: 10 } }
    const placed = layoutGraph([...nodes, note], edges, "rows")

    expect(placed.get("note")).toEqual({ x: 0, y: -84 - H })
  })

  it("sets many parallel steps in a few columns", () => {
    const nodes = Array.from({ length: 42 }, (_, i) => step(`n${i}`))
    const edges = nodes.slice(1, -1).flatMap((n) => [
      { source: "n0", target: n.id },
      { source: n.id, target: "n41" },
    ])
    const list = rects(nodes, layoutGraph(nodes, edges, "rows"))
    const width = Math.max(...list.map((r) => r.x + r.width))
    const height = Math.max(...list.map((r) => r.y + r.height))

    expect(overlapping(list)).toEqual([])
    expect(Math.min(1248 / width, 702 / height)).toBeGreaterThanOrEqual(0.25)
  })

  it("gives branches too long for one row rows of their own", () => {
    const branches = ["a", "b"].map((name) => Array.from({ length: 20 }, (_, i) => step(`${name}${i}`)))
    const nodes = [step("fork"), ...branches.flat(), step("join")]
    const edges = branches.flatMap((branch) => {
      const path = ["fork", ...branch.map((n) => n.id), "join"]
      return path.slice(1).map((target, i) => ({ source: path[i]!, target }))
    })
    const placed = layoutGraph(nodes, edges, "rows")
    const [a, b] = branches.map((branch) => new Set(branch.map((n) => placed.get(n.id)!.y)))

    expect([...a!].filter((y) => b!.has(y))).toEqual([])
    expect(overlapping(rects(nodes, placed))).toEqual([])
  })

  it("keeps a comb of checks into one End level", () => {
    const teeth = Array.from({ length: 80 }, (_, i) => i)
    const nodes = [...teeth.flatMap((i) => [step(`r${i}`), step(`a${i}`, "assertion")]), step("end", "end")]
    const edges = teeth.flatMap((i) => [
      { source: `r${i}`, target: `a${i}` },
      { source: `a${i}`, target: "end" },
      ...(i < 79 ? [{ source: `r${i}`, target: `r${i + 1}` }] : []),
    ])
    const list = rects(nodes, layoutGraph(nodes, edges, "line"))

    expect(Math.max(...list.map((r) => r.y + r.height))).toBeLessThan(4 * H)
    expect(overlapping(list)).toEqual([])
  })
})
