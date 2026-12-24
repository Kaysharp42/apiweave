import { describe, expect, it } from "vitest"
import type { ChapterNode } from "../../types/ChapterNode"
import { autoChapterCount, withAutoChapters, withoutAutoChapters } from "../chapters"

const step = (nodeId: string, url: string, extra: Partial<ChapterNode> = {}): ChapterNode => ({
  nodeId,
  type: "http-request",
  position: { x: 10, y: 20 },
  config: { url },
  ...extra,
})

const nodes: ChapterNode[] = [
  { nodeId: "mine", type: "group", label: "Mine", position: { x: 500, y: 500 }, config: {} },
  step("kept", "/health", { parentId: "mine" }),
  ...["/auth", "/auth", "/auth", "/carts", "/carts", "/carts"].map((url, i) => step(`s${i}`, url)),
]
const edges = nodes.slice(3).map((n, i) => ({ source: nodes[i + 2]!.nodeId, target: n.nodeId }))

let next = 0
const newId = () => `chapter-${next++}`

const shape = (all: readonly ChapterNode[]) =>
  all
    .filter((n) => n.type === "group")
    .map((f) => [f.label, all.filter((n) => n.parentId === f.nodeId).map((n) => n.nodeId)])

describe("automatic chapters", () => {
  it("are found again rather than added twice", () => {
    const once = withAutoChapters(nodes, edges, newId)
    expect(shape(once)).toEqual([
      ["Auth", ["s0", "s1", "s2"]],
      ["Carts", ["s3", "s4", "s5"]],
      ["Mine", ["kept"]],
    ])
    expect(autoChapterCount(once)).toBe(2)
    expect(once.slice(0, 3).map((n) => n.type)).toEqual(["group", "group", "group"])
    expect(shape(withAutoChapters(once, edges, newId))).toEqual(shape(once))
  })

  it("keep their frame ids when arranged again", () => {
    const ids = (all: readonly ChapterNode[]) => all.filter((n) => n.type === "group").map((n) => [n.label, n.nodeId])
    const once = withAutoChapters(nodes, edges, newId)
    expect(ids(withAutoChapters(once, edges, newId))).toEqual(ids(once))
  })

  it("free their members where they were, and leave drawn frames", () => {
    const placed = withAutoChapters(nodes, edges, newId).map((n) =>
      n.label === "Auth" ? { ...n, position: { x: 100, y: 200 } } : n,
    )
    const removed = withoutAutoChapters(placed)
    expect(shape(removed)).toEqual([["Mine", ["kept"]]])
    expect(removed.find((n) => n.nodeId === "s0")).toEqual(step("s0", "/auth", { position: { x: 110, y: 220 } }))
    expect(removed.find((n) => n.nodeId === "kept")!.position).toEqual({ x: 10, y: 20 })
  })
})
