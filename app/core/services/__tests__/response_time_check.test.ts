import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it } from "vitest"
import type { AssertionItem } from "@shared/types/AssertionItem"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { WorkflowExecutor, type WorkflowGraph } from "../../runner/executor"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { planResponseTimeCheck, type ResponseTimeCheckPlan } from "../response_time_check"

const rule = (
  path: string,
  operator: AssertionItem["operator"],
  expectedValue: AssertionItem["expectedValue"],
  source: AssertionItem["source"] = "prev",
): AssertionItem => ({ source, path, operator, expectedValue })

const node = (nodeId: string, type: WorkflowNode["type"], over: Record<string, unknown> = {}): WorkflowNode =>
  ({ nodeId, type, position: { x: 0, y: 0 }, ...over }) as WorkflowNode

const requestNode = (nodeId = "request", over: Record<string, unknown> = {}): WorkflowNode =>
  node(nodeId, "http-request", { position: { x: 100, y: 0 }, config: { method: "GET", url: "http://api.test/orders" }, ...over })

const assertionNode = (nodeId: string, rules: readonly AssertionItem[], over: Record<string, unknown> = {}): WorkflowNode =>
  node(nodeId, "assertion", { config: { assertions: [...rules] }, ...over })

const edge = (edgeId: string, source: string, target: string, over: Partial<WorkflowEdge> = {}): WorkflowEdge => ({
  edgeId,
  source,
  target,
  ...over,
})

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value)
    for (const item of Object.values(value as Record<string, unknown>)) deepFreeze(item)
  }
  return value
}

type Case = {
  readonly name: string
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
  readonly maxMs?: number
  readonly verify: (result: ResponseTimeCheckPlan, workflow: { readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] }) => void
}

const unchanged = (
  result: ResponseTimeCheckPlan,
  workflow: { readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] },
) => {
  expect(result.outcome).toBe("already")
  if (result.outcome === "blocked") throw new Error("unexpected blocked")
  expect(result.nodes).toEqual(workflow.nodes)
  expect(result.edges).toEqual(workflow.edges)
}

const newAssertionOf = (result: ResponseTimeCheckPlan) => {
  expect(result.outcome).toBe("added")
  if (result.outcome === "blocked") throw new Error("unexpected blocked")
  const assertion = result.nodes.find((node) => node.type === "assertion" && node.label === "Responds within 550 ms")
  expect(assertion).toBeDefined()
  return assertion!
}

const cases: readonly Case[] = [
  {
    name: "row 1: a direct assertion checks response.duration with lte, whatever its number",
    nodes: [
      requestNode(),
      assertionNode("check", [rule("response.duration", "lte", 999)]),
      node("end", "end"),
    ],
    edges: [edge("e1", "request", "check"), edge("e2", "check", "end", { sourceHandle: "pass" })],
    verify: unchanged,
  },
  {
    name: "row 1: a later assertion checks duration with lt",
    nodes: [
      requestNode(),
      assertionNode("first", [rule("", "equals", 200, "status")]),
      assertionNode("second", [rule("duration", "lt", 50)]),
      node("end", "end"),
    ],
    edges: [
      edge("e1", "request", "first"),
      edge("e2", "first", "second", { sourceHandle: "pass" }),
      edge("e3", "second", "end", { sourceHandle: "pass" }),
    ],
    verify: unchanged,
  },
  {
    name: "row 2: appends to an assertion with no fail way and one incoming edge",
    nodes: [requestNode(), assertionNode("check", [rule("", "equals", 200, "status")]), node("end", "end")],
    edges: [edge("e1", "request", "check"), edge("e2", "check", "end", { sourceHandle: "pass" })],
    verify: (result, workflow) => {
      expect(result.outcome).toBe("added")
      if (result.outcome === "blocked") throw new Error("unexpected blocked")
      expect(result.nodes.find((node) => node.nodeId === "check")?.config?.assertions).toEqual([
        rule("", "equals", 200, "status"),
        rule("response.duration", "lte", 550),
      ])
      expect(result.nodes.find((node) => node.nodeId === "end")).toEqual(workflow.nodes.find((node) => node.nodeId === "end"))
      expect(result.edges).toEqual(workflow.edges)
    },
  },
  {
    name: "row 2: a gte rule is not already a duration check",
    nodes: [requestNode(), assertionNode("check", [rule("response.duration", "gte", 500)]), node("end", "end")],
    edges: [edge("e1", "request", "check"), edge("e2", "check", "end", { sourceHandle: "pass" })],
    verify: (result) => {
      expect(result.outcome).toBe("added")
      if (result.outcome === "blocked") throw new Error("unexpected blocked")
      expect(result.nodes.find((node) => node.nodeId === "check")?.config?.assertions).toEqual([
        rule("response.duration", "gte", 500),
        rule("response.duration", "lte", 550),
      ])
    },
  },
  {
    name: "row 2: a fail way means a new assertion, not an append",
    nodes: [
      requestNode(),
      assertionNode("check", [rule("", "equals", 200, "status")]),
      node("failure", "end"),
      node("end", "end"),
    ],
    edges: [
      edge("e1", "request", "check"),
      edge("e2", "check", "end", { sourceHandle: "pass" }),
      edge("e3", "check", "failure", { sourceHandle: "fail" }),
    ],
    verify: (result) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(result.nodes.find((node) => node.nodeId === "check")?.config?.assertions).toEqual([
        rule("", "equals", 200, "status"),
      ])
      expect(result.edges.find((edge) => edge.edgeId === "e1")).toMatchObject({
        source: added.nodeId,
        sourceHandle: "pass",
      })
      expect(result.edges.find((edge) => edge.edgeId === "e3")?.source).toBe("check")
    },
  },
  {
    name: "row 2: two incoming edges mean a new assertion",
    nodes: [
      requestNode(),
      node("other", "http-request", { config: { method: "GET", url: "http://api.test/other" } }),
      assertionNode("check", [rule("", "equals", 200, "status")]),
      node("end", "end"),
    ],
    edges: [
      edge("e1", "request", "check"),
      edge("e2", "other", "check"),
      edge("e3", "check", "end", { sourceHandle: "pass" }),
    ],
    verify: (result) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(result.edges.find((edge) => edge.edgeId === "e1")).toMatchObject({
        source: added.nodeId,
        sourceHandle: "pass",
      })
    },
  },
  {
    name: "row 2: an assertion without rules gets a new assertion before it",
    nodes: [requestNode(), assertionNode("check", []), node("end", "end")],
    edges: [edge("e1", "request", "check"), edge("e2", "check", "end", { sourceHandle: "pass" })],
    verify: (result) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(result.nodes.find((node) => node.nodeId === "check")?.config?.assertions).toEqual([])
      expect(result.edges.find((edge) => edge.edgeId === "e1")).toMatchObject({
        source: added.nodeId,
        sourceHandle: "pass",
      })
    },
  },
  {
    name: "row 3: a direct merge blocks",
    nodes: [requestNode(), node("merge", "merge", { config: { strategy: "all" } }), node("end", "end")],
    edges: [edge("e1", "request", "merge"), edge("e2", "merge", "end")],
    verify: (result) => {
      expect(result).toEqual({ outcome: "blocked", reason: "merge" })
    },
  },
  {
    name: "row 3: two nexts of which one is a merge blocks",
    nodes: [
      requestNode(),
      assertionNode("check", [rule("", "equals", 200, "status")]),
      node("merge", "merge", { config: { strategy: "all" } }),
      node("end", "end"),
    ],
    edges: [
      edge("e1", "request", "check"),
      edge("e2", "request", "merge"),
      edge("e3", "check", "end", { sourceHandle: "pass" }),
      edge("e4", "merge", "end"),
    ],
    verify: (result) => {
      expect(result).toEqual({ outcome: "blocked", reason: "merge" })
    },
  },
  {
    name: "row 4: the direct next reads prev",
    nodes: [
      requestNode(),
      node("next", "http-request", {
        config: { method: "GET", url: "http://api.test/next", headers: [{ key: "X-Id", value: "{{prev.response.body.id}}" }] },
      }),
    ],
    edges: [edge("e1", "request", "next")],
    verify: (result) => {
      expect(result).toEqual({ outcome: "blocked", reason: "previous" })
    },
  },
  {
    name: "row 4: a spaced prev reference nested in a header list blocks",
    nodes: [
      requestNode(),
      node("next", "http-request", {
        config: { method: "GET", url: "http://api.test/next", headers: [{ key: "X-Id", value: "{{ prev.response.body.id }}" }] },
      }),
    ],
    edges: [edge("e1", "request", "next")],
    verify: (result) => {
      expect(result).toEqual({ outcome: "blocked", reason: "previous" })
    },
  },
  {
    name: "row 4: a far node with a prev array reference blocks",
    nodes: [
      requestNode(),
      node("next", "delay", { config: { duration: 1 } }),
      node("far", "http-request", {
        config: { method: "GET", url: "http://api.test/far", headers: [{ key: "X-Id", value: "{{prev[0].x}}" }] },
      }),
    ],
    edges: [edge("e1", "request", "next")],
    verify: (result) => {
      expect(result).toEqual({ outcome: "blocked", reason: "previous" })
    },
  },
  {
    name: "row 4: previous is not a prev reference",
    nodes: [requestNode(), node("next", "delay", { config: { duration: 1, note: "{{previous}}" } })],
    edges: [edge("e1", "request", "next")],
    verify: (result) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(result.nodes.find((node) => node.nodeId === "next")?.config).toEqual({ duration: 1, note: "{{previous}}" })
      expect(result.edges.find((edge) => edge.edgeId === "e1")).toMatchObject({ source: added.nodeId, sourceHandle: "pass" })
    },
  },
  {
    name: "row 5: a request without a next step gets a new assertion",
    nodes: [requestNode()],
    edges: [],
    verify: (result) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(added).toMatchObject({
        type: "assertion",
        label: "Responds within 550 ms",
        position: { x: 470, y: 0 },
        config: { assertions: [rule("response.duration", "lte", 550)] },
      })
      expect("parentId" in added).toBe(false)
      expect(result.edges).toHaveLength(1)
      expect(result.edges[0]).toMatchObject({ source: "request", target: added.nodeId })
      expect(result.edges[0]?.edgeId).toEqual(expect.any(String))
    },
  },
  {
    name: "row 5: a new assertion sits between the request and all its next steps",
    nodes: [
      requestNode(),
      node("next-1", "http-request", { position: { x: 1000, y: 0 }, config: { method: "GET", url: "http://api.test/one" } }),
      node("next-2", "delay", { position: { x: 1000, y: 200 }, config: { duration: 1 } }),
    ],
    edges: [
      edge("e1", "request", "next-1", { targetHandle: "in", label: "first" }),
      edge("e2", "request", "next-2", { targetHandle: "branch", label: "second" }),
    ],
    verify: (result, workflow) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(added.position).toEqual({ x: 470, y: 0 })
      expect(result.edges).toHaveLength(3)
      expect(result.edges.find((edge) => edge.edgeId === "e1")).toEqual({
        ...workflow.edges.find((edge) => edge.edgeId === "e1"),
        source: added.nodeId,
        sourceHandle: "pass",
      })
      expect(result.edges.find((edge) => edge.edgeId === "e2")).toEqual({
        ...workflow.edges.find((edge) => edge.edgeId === "e2"),
        source: added.nodeId,
        sourceHandle: "pass",
      })
      const newEdge = result.edges.find((edge) => !workflow.edges.some((old) => old.edgeId === edge.edgeId))
      expect(newEdge).toMatchObject({ source: "request", target: added.nodeId })
      for (const original of workflow.nodes) {
        expect(result.nodes.find((node) => node.nodeId === original.nodeId)?.position).toEqual(original.position)
      }
    },
  },
  {
    name: "row 5: a request in a group gets a new assertion in the same group",
    nodes: [
      node("frame", "group", { config: { width: 400, height: 200 } }),
      requestNode("request", { parentId: "frame", position: { x: 28, y: 28 } }),
      node("next", "http-request", {
        position: { x: 1000, y: 0 },
        config: { method: "GET", url: "http://api.test/next" },
      }),
    ],
    edges: [edge("e1", "request", "next")],
    verify: (result, workflow) => {
      const added = newAssertionOf(result)
      if (result.outcome !== "added") throw new Error("unexpected outcome")
      expect(added.parentId).toBe("frame")
      expect(added.position).toEqual({ x: 398, y: 28 })
      const frame = result.nodes.find((node) => node.nodeId === "frame")
      expect(frame?.config).toMatchObject({ width: 706, height: 200 })
      expect(result.nodes.find((node) => node.nodeId === "request")?.position).toEqual(
        workflow.nodes.find((node) => node.nodeId === "request")?.position,
      )
      expect(result.nodes.find((node) => node.nodeId === "next")?.position).toEqual(
        workflow.nodes.find((node) => node.nodeId === "next")?.position,
      )
    },
  },
]

describe("planResponseTimeCheck", () => {
  it.each(cases)("$name", ({ nodes, edges, maxMs = 550, verify }) => {
    const workflow = deepFreeze({ nodes, edges })
    const before = JSON.stringify(workflow)
    const result = planResponseTimeCheck(workflow, "request", maxMs)
    expect(JSON.stringify(workflow)).toBe(before)
    verify(result, workflow)
  })
})

describe("a response-time check in a run", () => {
  it("fails a slow request at the check, and passes when the limit allows it", async () => {
    const seen: string[] = []
    const server = createServer((request, response) => {
      seen.push(request.url ?? "")
      setTimeout(() => {
        response.writeHead(200, { "content-type": "application/json" })
        response.end("{}")
      }, 25)
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const nodes: readonly WorkflowNode[] = [
      node("start", "start"),
      node("first", "http-request", { config: { method: "GET", url: `${base}/orders` } }),
      node("second", "http-request", { config: { method: "GET", url: `${base}/next` } }),
      node("end", "end"),
    ]
    const edges: readonly WorkflowEdge[] = [
      edge("e1", "start", "first"),
      edge("e2", "first", "second"),
      edge("e3", "second", "end"),
    ]
    const graphFor = (maxMs: number): WorkflowGraph => {
      const plan = planResponseTimeCheck({ nodes, edges }, "first", maxMs)
      expect(plan.outcome).toBe("added")
      if (plan.outcome === "blocked") throw new Error("unexpected blocked")
      return { nodes: plan.nodes, edges: plan.edges } as unknown as WorkflowGraph
    }
    const executor = () => {
      const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
      const rng = new SeededRandomProvider("0xDEADBEEF")
      return new WorkflowExecutor({ clock, rng, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng) })
    }
    try {
      const failedGraph = graphFor(1)
      const checkId = failedGraph.nodes.find((node) => node.type === "assertion")!.nodeId
      const failed = await executor().executeWorkflow(failedGraph)
      expect(failed.status).toBe("failed")
      expect(failed.nodeStatuses[checkId]).toBe("failed")
      expect(seen).toEqual(["/orders"])

      seen.length = 0
      const passedGraph = graphFor(60000)
      const passedCheckId = passedGraph.nodes.find((node) => node.type === "assertion")!.nodeId
      const passed = await executor().executeWorkflow(passedGraph)
      expect(passed.status).toBe("passed")
      expect(passed.nodeStatuses[passedCheckId]).toBe("passed")
      expect(seen).toEqual(["/orders", "/next"])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
