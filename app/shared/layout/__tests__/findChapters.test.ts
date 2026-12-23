import { describe, expect, it } from "vitest"
import type { ChapterNode } from "../../types/ChapterNode"
import { findChapters } from "../findChapters"

const node = (nodeId: string, type: string, extra: Partial<ChapterNode> = {}): ChapterNode => ({
  nodeId,
  type,
  position: { x: 0, y: 0 },
  ...extra,
})

/** Start, one request per URL (a check where the entry is null), End. */
function chain(urls: readonly (string | null)[]) {
  const nodes = [
    node("start", "start"),
    ...urls.map((url, i) =>
      url === null ? node(`s${i}`, "assertion") : node(`s${i}`, "http-request", { config: { url } }),
    ),
    node("end", "end"),
  ]
  const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i]!.nodeId, target: n.nodeId }))
  return { nodes, edges }
}

describe("findChapters", () => {
  it("groups by the resource called, past placeholders, versions, ids and queries", () => {
    const { nodes, edges } = chain([
      "{{env.BASE_URL}}/api/v1/order-items?page=2",
      null,
      "https://api.example.com/v2.1/order-items/42#top",
      "api.example.com/order-items/3f2a9c1e-0b7d-4c55-9a61-2d5e8f0a1b2c",
      "{{ env.BASE }}/{{variables.tenant}}/users",
      null,
      "localhost:3000/users/507f1f77bcf86cd799439011",
      "/users",
      "/v1/order-items",
      "/order-items",
      "/order-items",
    ])
    expect(findChapters(nodes, edges)).toEqual([
      { name: "Order items", nodeIds: ["start", "s0", "s1", "s2", "s3"] },
      { name: "Users", nodeIds: ["s4", "s5", "s6", "s7"] },
      { name: "Order items (2)", nodeIds: ["s8", "s9", "s10", "end"] },
    ])
  })

  it("finds nothing in a workflow about one thing", () => {
    const { nodes, edges } = chain(["/orders", null, "/orders/1", "/orders/2/items", "/orders/3/items"])
    expect(findChapters(nodes, edges)).toEqual([])
  })

  it("looks past a prefix that different resources share", () => {
    const { nodes, edges } = chain([
      "/api/shop/eu/orders",
      "/shop/eu/orders/1",
      "/shop/eu/orders/2",
      "/shop/eu/users",
      "/shop/eu/users/1",
      "/shop/eu/users/2",
      "/shop/eu",
      "/shop/eu",
      "/shop/eu",
    ])
    expect(findChapters(nodes, edges).map((c) => c.name)).toEqual(["Orders", "Users", "Eu"])
  })

  it("leaves the steps of a frame alone, and then accepts a single chapter", () => {
    const { nodes, edges } = chain(["/auth/login", "/auth/me", "/orders", "/orders/1", "/orders/2"])
    const framed = [
      node("f", "group", { label: "Orders" }),
      node("memo", "note"),
      ...nodes.map((n) => (["s0", "s1"].includes(n.nodeId) ? { ...n, parentId: "f" } : n)),
    ]
    expect(findChapters(framed, edges)).toEqual([
      { name: "Orders (2)", nodeIds: ["start", "s2", "s3", "s4", "end"] },
    ])
  })

  it("splits a long chain into chapters of at most 25", () => {
    const { nodes, edges } = chain(Array.from({ length: 60 }, () => "/orders"))
    const chapters = findChapters(nodes, edges)
    expect(Math.max(...chapters.map((c) => c.nodeIds.length))).toBeLessThanOrEqual(25)
    expect(chapters.map((c) => c.name)).toEqual(["Orders", "Orders (2)", "Orders (3)", "Orders (4)"])
    expect(chapters.flatMap((c) => c.nodeIds)).toHaveLength(62)
    expect(chapters[0]!.nodeIds[0]).toBe("start")
    expect(chapters.at(-1)!.nodeIds.at(-1)).toBe("end")
  })
})
