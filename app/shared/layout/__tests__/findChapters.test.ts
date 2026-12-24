import { describe, expect, it } from "vitest"
import type { Chapter } from "../../types/Chapter"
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

/** Start, login, a check and a fan-out to branches of these lengths, joined again. */
function fork(lengths: readonly number[]) {
  const nodes = [node("start", "start"), node("login", "delay"), node("check", "assertion"), node("fan", "delay")]
  const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i]!.nodeId, target: n.nodeId }))
  const tail = [node("merge", "merge"), node("end", "end")]
  const branches = lengths.map((length, b) => {
    const ids = Array.from({ length }, (_, i) => `b${b}-${i}`)
    nodes.push(...ids.map((id) => node(id, "delay", { label: "Wait" })))
    const path = ["fan", ...ids, "merge"]
    edges.push(...path.slice(1).map((target, i) => ({ source: path[i]!, target })))
    return ids
  })
  edges.push({ source: "merge", target: "end" })
  return { nodes: [...nodes, ...tail], edges, branches }
}

/** Whether the chapters, with every other step on its own, lead back into one another. */
function hasCycle(chapters: readonly Chapter[], edges: readonly { source: string; target: string }[]): boolean {
  const owner = new Map(chapters.flatMap((c, i) => c.nodeIds.map((id): [string, string] => [id, `chapter ${i}`])))
  let links = edges
    .map((e) => ({ source: owner.get(e.source) ?? e.source, target: owner.get(e.target) ?? e.target }))
    .filter((e) => e.source !== e.target)
  // Drop edges out of anything nothing leads into; what remains is a loop.
  for (let before = -1; links.length !== before; ) {
    before = links.length
    const entered = new Set(links.map((e) => e.target))
    links = links.filter((e) => entered.has(e.source))
  }
  return links.length > 0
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
      { name: "Orders (2)", nodeIds: ["s2", "s3", "s4", "end"] },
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

  it("never leaves End in a chapter of its own after a long run of checks", () => {
    const checks = Array.from({ length: 30 }, () => null)
    const one = chain(["/t", ...checks, ...checks])
    const three = chain(["/t0", ...checks, "/t1", ...checks, "/t2", ...checks])

    expect(findChapters(one.nodes, one.edges)).toEqual([])
    expect(findChapters(three.nodes, three.edges).map((c) => [c.name, c.nodeIds.length])).toEqual([
      ["T0", 32],
      ["T1", 31],
      ["T2", 32],
    ])
  })

  it("cuts a chain of checks with a pass and a fail edge like a plain chain", () => {
    const { nodes, edges } = chain(Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? "/orders" : null)))
    const doubled = findChapters(nodes, edges.flatMap((e) => [e, e]))

    expect(doubled).toEqual(findChapters(nodes, edges))
    expect(Math.max(...doubled.map((c) => c.nodeIds.length))).toBeLessThanOrEqual(25)
  })

  it("reads a comb of requests, each with a check into End, along its teeth", () => {
    const teeth = Array.from({ length: 80 }, (_, i) => i)
    const nodes = [
      ...teeth.flatMap((i) => [
        node(`r${i}`, "http-request", { config: { url: i < 40 ? "/orders" : "/users" } }),
        node(`a${i}`, "assertion"),
      ]),
      node("end", "end"),
    ]
    const edges = teeth.flatMap((i) => [
      { source: `r${i}`, target: `a${i}` },
      { source: `a${i}`, target: "end" },
      ...(i < 79 ? [{ source: `r${i}`, target: `r${i + 1}` }] : []),
    ])
    const chapters = findChapters(nodes, edges)

    // The End they all lead to is in no chapter.
    expect(chapters.flatMap((c) => c.nodeIds)).toEqual(nodes.slice(0, -1).map((n) => n.nodeId))
    expect(Math.max(...chapters.map((c) => c.nodeIds.length))).toBeLessThanOrEqual(25)
    expect([...new Set(chapters.map((c) => c.name.split(" ")[0]))]).toEqual(["Orders", "Users"])
  })

  it("keeps each long branch in chapters of its own, leading one way", () => {
    const { nodes, edges, branches } = fork([20, 30, 12])
    const chapters = findChapters(nodes, edges)

    for (const { nodeIds } of chapters) {
      expect(branches.filter((branch) => nodeIds.some((id) => branch.includes(id))).length).toBeLessThanOrEqual(1)
    }
    expect(hasCycle(chapters, edges)).toBe(false)
    const held = chapters.flatMap((c) => c.nodeIds)
    expect(held).not.toContain("merge")
    expect(held).not.toContain("end")
  })

  it("splits a wide fan into chapters of at most 25", () => {
    const { nodes, edges } = fork(Array.from({ length: 40 }, () => 1))
    const chapters = findChapters(nodes, edges)

    expect(chapters.length).toBeGreaterThan(1)
    expect(Math.max(...chapters.map((c) => c.nodeIds.length))).toBeLessThanOrEqual(25)
  })

  it("numbers the branches whose labels do not tell them apart", () => {
    const { nodes, edges } = fork([8, 8])
    const names = findChapters(nodes, edges).map((c) => c.name)

    expect(names).toEqual(["Steps", "Branch 1", "Branch 2"])
  })

  it("never puts a step in two chapters, or chapters in a loop", () => {
    for (let seed = 1; seed <= 200; seed++) {
      let state = seed
      const random = (below: number): number => (state = (state * 48271) % 2147483647) % below
      const count = 5 + random(60)
      const nodes = Array.from({ length: count }, (_, i) =>
        node(`n${i}`, i === 0 ? "start" : "http-request", { config: { url: `/r${random(4)}` } }),
      )
      const edges = nodes.slice(1).flatMap((n, i) =>
        // Mostly the step just before, so that branches grow long.
        Array.from({ length: random(8) === 0 ? random(3) : 1 }, () => ({
          source: `n${random(3) === 0 ? random(i + 1) : Math.max(0, i - random(3))}`,
          target: n.nodeId,
        })),
      )
      const loops = seed % 2 === 0
      if (loops) for (let i = 0; i < 4; i++) edges.push({ source: `n${random(count)}`, target: `n${random(count)}` })

      const chapters = findChapters(nodes, edges)
      const held = chapters.flatMap((c) => c.nodeIds)
      expect(new Set(held).size, `seed ${seed}`).toBe(held.length)
      if (!loops) expect(hasCycle(chapters, edges), `seed ${seed}`).toBe(false)
    }
  })
})
