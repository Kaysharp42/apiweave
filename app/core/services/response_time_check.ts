import { randomUUID } from "node:crypto"
import { placeNodes } from "@shared/layout/placeNodes"
import type { AssertionItem } from "@shared/types/AssertionItem"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { findPlaceholders, isPrevReference } from "../runner/placeholders"

export type ResponseTimeCheckPlan =
  | { readonly outcome: "added" | "already"; readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] }
  | { readonly outcome: "blocked"; readonly reason: "merge" | "previous" }

type Graph = { readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] }
type AssertionNode = Extract<WorkflowNode, { type: "assertion" }>

const durationRule = (maxMs: number): AssertionItem => ({
  source: "prev",
  path: "response.duration",
  operator: "lte",
  expectedValue: maxMs,
})

const isDurationRule = (rule: AssertionItem): boolean =>
  rule.source === "prev" &&
  (rule.path === "response.duration" || rule.path === "duration") &&
  (rule.operator === "lte" || rule.operator === "lt")

function rulesOf(node: WorkflowNode): readonly AssertionItem[] {
  if (node.type !== "assertion" || !Array.isArray(node.config?.assertions)) return []
  return node.config.assertions
}

function holdsPlaceholder(value: unknown, matches: (path: string) => boolean): boolean {
  if (typeof value === "string") {
    return findPlaceholders(value).some((found) => matches((found[1] ?? "").trim()))
  }
  if (Array.isArray(value)) return value.some((item) => holdsPlaceholder(item, matches))
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some((item) => holdsPlaceholder(item, matches))
  }
  return false
}

function alreadyChecksDuration(
  byId: ReadonlyMap<string, WorkflowNode>,
  edges: readonly WorkflowEdge[],
  directNexts: readonly WorkflowNode[],
): boolean {
  const queue = directNexts.filter((node): node is AssertionNode => node.type === "assertion")
  const visited = new Set<string>()
  while (queue.length > 0) {
    const node = queue.shift()!
    if (visited.has(node.nodeId)) continue
    visited.add(node.nodeId)
    if (rulesOf(node).some(isDurationRule)) return true
    for (const edge of edges) {
      if (edge.source !== node.nodeId) continue
      const next = byId.get(edge.target)
      if (next?.type === "assertion") queue.push(next)
    }
  }
  return false
}

function appendTarget(
  edges: readonly WorkflowEdge[],
  byId: ReadonlyMap<string, WorkflowNode>,
  outgoing: readonly WorkflowEdge[],
): AssertionNode | undefined {
  if (outgoing.length !== 1) return undefined
  const target = byId.get(outgoing[0]!.target)
  if (target?.type !== "assertion") return undefined
  const incoming = edges.filter((edge) => edge.target === target.nodeId)
  if (incoming.length !== 1) return undefined
  if (edges.some((edge) => edge.source === target.nodeId && edge.sourceHandle === "fail")) return undefined
  return rulesOf(target).length > 0 ? target : undefined
}

function appendRule(graph: Graph, target: AssertionNode, maxMs: number): Graph {
  const assertions = [...rulesOf(target), durationRule(maxMs)]
  const nodes = graph.nodes.map((node) =>
    node.nodeId === target.nodeId ? { ...target, config: { ...target.config, assertions } } : node,
  )
  return { nodes, edges: graph.edges }
}

function blockedReason(directNexts: readonly WorkflowNode[], nodes: readonly WorkflowNode[]): "merge" | "previous" | undefined {
  if (directNexts.some((node) => node.type === "merge")) return "merge"
  const nextReadsPrevious = directNexts.some((node) => holdsPlaceholder(node.config, isPrevReference))
  const anyListPrevious = nodes.some((node) => holdsPlaceholder(node.config, (path) => path.startsWith("prev[")))
  return nextReadsPrevious || anyListPrevious ? "previous" : undefined
}

function checkNode(request: WorkflowNode, newId: string, maxMs: number): WorkflowNode {
  return {
    nodeId: newId,
    type: "assertion",
    label: `Responds within ${maxMs} ms`,
    ...(request.parentId !== undefined ? { parentId: request.parentId } : {}),
    position: { x: 0, y: 0 },
    config: { assertions: [durationRule(maxMs)] },
  }
}

function checkBetween(graph: Graph, request: WorkflowNode, maxMs: number): Graph {
  const newId = randomUUID()
  const nodes = [...graph.nodes, checkNode(request, newId, maxMs)]
  const edges = graph.edges.map((edge) =>
    edge.source === request.nodeId ? { ...edge, source: newId, sourceHandle: "pass" } : edge,
  )
  edges.push({ edgeId: randomUUID(), source: request.nodeId, target: newId })
  return { nodes: placeNodes(nodes, edges, new Set([newId])), edges }
}

/**
 * Plan where a response-time assertion for a request goes: append it to the
 * request's own assertion when that is safe, otherwise place a new assertion
 * between the request and its next steps. It never changes its input.
 */
export function planResponseTimeCheck(graph: Graph, nodeId: string, maxMs: number): ResponseTimeCheckPlan {
  const request = graph.nodes.find((node) => node.nodeId === nodeId)
  if (request === undefined) throw new Error(`node ${nodeId} not found`)
  const byId = new Map(graph.nodes.map((node) => [node.nodeId, node]))
  const outgoing = graph.edges.filter((edge) => edge.source === nodeId)
  const directNexts = outgoing
    .map((edge) => byId.get(edge.target))
    .filter((node): node is WorkflowNode => node !== undefined)

  if (alreadyChecksDuration(byId, graph.edges, directNexts)) {
    return { outcome: "already", nodes: graph.nodes, edges: graph.edges }
  }
  const target = appendTarget(graph.edges, byId, outgoing)
  if (target !== undefined) return { outcome: "added", ...appendRule(graph, target, maxMs) }
  const reason = blockedReason(directNexts, graph.nodes)
  if (reason !== undefined) return { outcome: "blocked", reason }
  return { outcome: "added", ...checkBetween(graph, request, maxMs) }
}
