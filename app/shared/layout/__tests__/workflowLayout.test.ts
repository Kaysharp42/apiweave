import { describe, expect, it } from "vitest"
import { placeNodes } from "../placeNodes"
import { layoutWorkflowNodes } from "../workflowLayout"
import type { WorkflowNode } from "../../types/WorkflowNode"
import type { WorkflowEdge } from "../../types/WorkflowEdge"

function node(nodeId: string, type: WorkflowNode["type"] = "http-request"): WorkflowNode {
  return { nodeId, type, position: { x: 0, y: 0 }, config: {} } as WorkflowNode
}

describe("layoutWorkflowNodes", () => {
  it("spreads a chain of nodes stacked at the same position into distinct left-to-right columns", () => {
    const nodes = [node("start", "start"), node("a"), node("b"), node("end", "end")]
    const edges: WorkflowEdge[] = [
      { edgeId: "e1", source: "start", target: "a" },
      { edgeId: "e2", source: "a", target: "b" },
      { edgeId: "e3", source: "b", target: "end" },
    ]

    const laidOut = layoutWorkflowNodes(nodes, edges)
    const xs = laidOut.map((n) => n.position.x)
    // Every node started at x:0 — after layout each should be at a distinct,
    // increasing x (left-to-right chain), not still stacked.
    expect(new Set(xs).size).toBe(4)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
  })

  it("is a pure function: does not mutate its inputs", () => {
    const nodes = [node("a"), node("b")]
    const edges: WorkflowEdge[] = [{ edgeId: "e1", source: "a", target: "b" }]
    layoutWorkflowNodes(nodes, edges)
    expect(nodes[0]!.position).toEqual({ x: 0, y: 0 })
  })

  it("leaves node identity (everything but position) untouched", () => {
    const nodes = [
      { nodeId: "a", type: "http-request", position: { x: 0, y: 0 }, config: { method: "GET", url: "https://x" } },
    ] as WorkflowNode[]
    const laidOut = layoutWorkflowNodes(nodes, [])
    expect(laidOut[0]).toMatchObject({ nodeId: "a", type: "http-request", config: { method: "GET", url: "https://x" } })
  })

  it("gives a framed step a position inside its frame", () => {
    const nodes = [
      node("start", "start"),
      { ...node("frame", "group"), config: { width: 100, height: 100 } } as WorkflowNode,
      { ...node("a"), parentId: "frame" },
    ]
    const [, frame, a] = layoutWorkflowNodes(nodes, [{ source: "start", target: "a" }])
    const size = frame!.config as { width: number; height: number }

    expect(a!.position).toEqual({ x: 28, y: 28 })
    expect(size).toEqual({ width: 336, height: 176 })
    expect(frame!.position.x).toBeGreaterThan(0)
  })

  it("does not treat a step as a frame because another names it as parent", () => {
    const nodes = [node("p"), { ...node("a"), parentId: "p" }, node("b")]
    const [p, a] = layoutWorkflowNodes(nodes, [{ source: "p", target: "b" }])

    expect(p!.config).toEqual({})
    expect(a!.position).not.toEqual({ x: 28, y: 28 })
  })

  it("falls back when a frame's saved size is not a finite number", () => {
    const layoutWith = (config: object) =>
      layoutWorkflowNodes([{ ...node("frame", "group"), config } as WorkflowNode, node("a")], [
        { source: "frame", target: "a" },
      ]).map((n) => n.position)

    expect(layoutWith({ width: NaN, height: "400" })).toEqual(layoutWith({}))
  })
})

describe("placeNodes", () => {
  it("grows a frame down when growing it right would cover its neighbour", () => {
    const nodes = [
      { ...node("g", "group"), config: { width: 400, height: 200 } } as WorkflowNode,
      { ...node("a"), parentId: "g", position: { x: 28, y: 28 } },
      { ...node("b"), parentId: "g" },
      { ...node("c"), position: { x: 490, y: 0 } },
    ]
    const [g, a, b, c] = placeNodes(nodes, [{ source: "a", target: "b" }], new Set(["b"]))

    expect(g!.config).toEqual({ width: 400, height: 356 })
    expect(b!.position).toEqual({ x: 28, y: 208 })
    expect([a, c]).toEqual([nodes[1], nodes[3]])
  })
})
