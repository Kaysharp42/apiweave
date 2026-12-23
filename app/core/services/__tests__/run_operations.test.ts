import { describe, expect, it } from "vitest"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import type { OperationNodeTimingRow } from "../../repositories"
import {
  aggregateOperations,
  normalizeOperationPath,
  operationIdentity,
  RUN_OPERATIONS_SLOT_MS,
  RUN_OPERATIONS_WINDOW_MS,
} from "../run_operations"

const NOW = new Date(Date.UTC(2026, 11, 15, 14, 30))
const minutesAgo = (n: number): string => new Date(NOW.getTime() - n * 60_000).toISOString()

function httpNode(nodeId: string, config: Record<string, unknown>): WorkflowNode {
  return { nodeId, type: "http-request", position: { x: 0, y: 0 }, config } as WorkflowNode
}

function workflow(workflowId: string, name: string, nodes: readonly WorkflowNode[]): Workflow {
  return {
    workflowId,
    workspaceId: "ws",
    name,
    description: null,
    nodes: [...nodes],
    edges: [],
    variables: {},
    tags: [],
    collectionId: null,
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  }
}

function timing(
  workflowId: string,
  nodeId: string,
  at: string,
  durationMs: number,
  options: { readonly status?: OperationNodeTimingRow["status"]; readonly environmentId?: string | null } = {},
): OperationNodeTimingRow {
  return {
    runId: `run-${at}-${nodeId}`,
    workflowId,
    nodeId,
    status: options.status ?? "passed",
    durationMs,
    environmentId: options.environmentId ?? "env-staging",
    at,
  }
}

describe("operationIdentity — normalisation", () => {
  it("prefers openapiMeta method and path, normalising case and trailing slash", () => {
    const node = httpNode("order", {
      method: "POST",
      url: "https://api.shop.test/anything/else",
      openapiMeta: { source: "openapi", method: "get", path: "pets/{petId}/", operationId: null, fingerprint: "f" },
    })
    expect(operationIdentity(node)).toEqual({
      method: "GET",
      path: "/pets/{petId}",
      key: "GET /pets/{petId}",
      label: "GET /pets/{petId}",
    })
  })

  it("falls back to method and URL template with variables kept as {name} and base prefixes stripped", () => {
    expect(operationIdentity(httpNode("a", { url: "https://api.shop.test/users/{{variables.userId}}?expand=true#x" }))).toMatchObject({
      method: "GET",
      path: "/users/{userId}",
    })
    expect(operationIdentity(httpNode("a", { method: "DELETE", url: "{{env.BASE_URL}}/users/{{id}}" }))).toMatchObject({
      method: "DELETE",
      path: "/users/{id}",
    })
    expect(operationIdentity(httpNode("a", { method: "post", url: "HTTP://host:8080/v1/orders/" }))).toMatchObject({
      method: "POST",
      path: "/v1/orders",
    })
    expect(operationIdentity(httpNode("a", { url: "{{env.BASE_URL}}" }))).toMatchObject({ method: "GET", path: "/" })
    expect(operationIdentity(httpNode("a", { url: "{{env.BASE}}/api//v1/{{ prev.response.body.id }}" }))).toMatchObject({
      method: "GET",
      path: "/api/v1/{id}",
    })
  })

  it("returns no identity for non-HTTP nodes or an HTTP node with neither spec metadata nor URL", () => {
    expect(operationIdentity({ nodeId: "n", type: "delay", position: { x: 0, y: 0 }, config: {} } as WorkflowNode)).toBeNull()
    expect(operationIdentity(httpNode("n", { method: "GET" }))).toBeNull()
    expect(operationIdentity(httpNode("n", { url: "   " }))).toBeNull()
  })

  it("normalises path templates deterministically", () => {
    expect(normalizeOperationPath("/Users/{{variables.id}}/?q=1#frag")).toBe("/Users/{id}")
    expect(normalizeOperationPath("users/{{ variables.id }}")).toBe("/users/{id}")
    expect(normalizeOperationPath("///")).toBe("/")
    expect(normalizeOperationPath("/pets/{petId}")).toBe("/pets/{petId}")
  })
})

describe("aggregateOperations — grouping, series and pace", () => {
  it("groups the same operation across workflows and URL shapes, listing callers and node ids", () => {
    const orders = workflow("wf-orders", "Orders", [
      httpNode("login", { method: "GET", url: "{{env.BASE_URL}}/users/{{variables.id}}?x=1" }),
      httpNode("order", { method: "POST", url: "https://api.shop.test/orders" }),
    ])
    const admin = workflow("wf-admin", "Admin", [
      httpNode("user-check", { method: "GET", url: "https://other.test/users/{{id}}" }),
      httpNode("place", {
        method: "POST",
        url: "https://other.test/orders",
        openapiMeta: { source: "openapi", method: "post", path: "/orders/", operationId: null, fingerprint: "f" },
      }),
    ])
    const timings = [
      timing("wf-orders", "login", minutesAgo(30), 100),
      timing("wf-admin", "user-check", minutesAgo(20), 120),
      timing("wf-orders", "order", minutesAgo(10), 200),
      timing("wf-admin", "place", minutesAgo(5), 220),
    ]

    const operations = aggregateOperations({
      workflows: [orders, admin],
      timings,
      environmentId: "env-staging",
      now: NOW,
    })

    expect(operations.map((operation) => operation.label)).toEqual(["POST /orders", "GET /users/{id}"])
    const users = operations.find((operation) => operation.label === "GET /users/{id}")!
    expect(users.workflows).toEqual([
      { workflowId: "wf-admin", name: "Admin", nodeIds: ["user-check"] },
      { workflowId: "wf-orders", name: "Orders", nodeIds: ["login"] },
    ])
    expect(users.calls).toBe(2)
    expect(users.failures).toBe(0)
  })

  it("takes the median passing duration per 3-hour UTC slot over the last 7 days and excludes failed samples", () => {
    expect(RUN_OPERATIONS_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000)
    expect(RUN_OPERATIONS_SLOT_MS).toBe(3 * 60 * 60 * 1000)
    const wf = workflow("wf", "wf", [httpNode("login", { url: "{{env.BASE}}/users" })])
    const slot9 = new Date(Date.UTC(2026, 11, 15, 9, 0)).toISOString()
    const slot12 = new Date(Date.UTC(2026, 11, 15, 12, 0)).toISOString()
    const timings = [
      timing("wf", "login", new Date(Date.UTC(2026, 11, 15, 9, 10)).toISOString(), 100),
      timing("wf", "login", new Date(Date.UTC(2026, 11, 15, 9, 50)).toISOString(), 300),
      timing("wf", "login", new Date(Date.UTC(2026, 11, 15, 9, 55)).toISOString(), 999, { status: "failed" }),
      timing("wf", "login", new Date(Date.UTC(2026, 11, 15, 12, 5)).toISOString(), 200),
      timing("wf", "login", minutesAgo(8 * 24 * 60), 50),
    ]

    const operation = aggregateOperations({ workflows: [wf], timings, environmentId: "env-staging", now: NOW })[0]!

    expect(operation.latency).toEqual([
      { at: slot9, medianMs: 200, count: 2 },
      { at: slot12, medianMs: 200, count: 1 },
    ])
    expect(operation.calls).toBe(5)
    expect(operation.failures).toBe(1)
    expect(operation.pace.usualMs).toBe(200)
  })

  it("applies the workflow slower rule (1.3× and at least 50 ms) and reports slowerSince", () => {
    const wf = workflow("wf", "wf", [httpNode("login", { url: "https://api.test/users" })])
    const baseline = Array.from({ length: 9 }, (_, index) => timing("wf", "login", minutesAgo(100 - index), 200))
    const slowTimes = [5, 4, 3, 2, 1].map(minutesAgo)
    const slow = slowTimes.map((at) => timing("wf", "login", at, 300))

    const slower = aggregateOperations({ workflows: [wf], timings: [...baseline, ...slow], environmentId: "env-staging", now: NOW })[0]!
    expect(slower.pace).toEqual({ usualMs: 200, recentMs: 300, slower: true, slowerSince: slowTimes[0] })

    const tooSmallDelta = Array.from({ length: 9 }, (_, index) => timing("wf", "login", minutesAgo(100 - index), 100))
    const only130 = [5, 4, 3, 2, 1].map((minute) => timing("wf", "login", minutesAgo(minute), 130))
    const notSlower = aggregateOperations({
      workflows: [wf],
      timings: [...tooSmallDelta, ...only130],
      environmentId: "env-staging",
      now: NOW,
    })[0]!
    expect(notSlower.pace).toEqual({ usualMs: 100, recentMs: 130, slower: false, slowerSince: null })
  })

  it("separates environments, and with no environment filter constrains series and pace to the latest sample's environment", () => {
    const wf = workflow("wf", "wf", [httpNode("login", { url: "https://api.test/users" })])
    const timings = [
      ...Array.from({ length: 3 }, (_, index) => timing("wf", "login", minutesAgo(30 - index), 100, { environmentId: "env-staging" })),
      timing("wf", "login", minutesAgo(30), 900, { environmentId: "env-dev" }),
      timing("wf", "login", minutesAgo(20), 900, { environmentId: "env-dev" }),
      timing("wf", "login", minutesAgo(10), 900, { environmentId: "env-dev" }),
    ]

    const staging = aggregateOperations({ workflows: [wf], timings, environmentId: "env-staging", now: NOW })[0]!
    expect(staging.calls).toBe(3)
    expect(staging.pace).toMatchObject({ usualMs: 100, recentMs: 100 })
    expect(staging.latency.every((slot) => slot.medianMs === 100)).toBe(true)

    const all = aggregateOperations({ workflows: [wf], timings, environmentId: null, now: NOW })[0]!
    // Latest sample is in dev: its series/pace use dev only, while calls cover scope.
    expect(all.calls).toBe(6)
    expect(all.pace).toMatchObject({ usualMs: 900, recentMs: 900 })
    expect(all.latency.every((slot) => slot.medianMs === 900)).toBe(true)
  })

  it("counts only nodes that ran as calls, and names the environment the times come from", () => {
    const wf = workflow("wf", "wf", [httpNode("login", { url: "https://api.test/users" })])
    const timings = [
      timing("wf", "login", minutesAgo(30), 100, { environmentId: "env-staging" }),
      timing("wf", "login", minutesAgo(20), 0, { status: "skipped", environmentId: "env-dev" }),
      timing("wf", "login", minutesAgo(10), 0, { status: "pending", environmentId: "env-dev" }),
    ]
    const all = aggregateOperations({ workflows: [wf], timings, environmentId: null, now: NOW })[0]!
    expect(all.calls).toBe(1)
    expect(all.environmentId).toBe("env-staging")
    expect(all.pace.recentMs).toBe(100)
    expect(aggregateOperations({ workflows: [wf], timings: timings.slice(1), environmentId: null, now: NOW })).toEqual([])
  })

  it("ignores node timings whose node is absent or not an HTTP request node", () => {
    const wf = workflow("wf", "wf", [
      httpNode("login", { url: "https://api.test/users" }),
      { nodeId: "check", type: "assertion", position: { x: 0, y: 0 }, config: {} } as WorkflowNode,
    ])
    const timings = [timing("wf", "login", minutesAgo(1), 100), timing("wf", "check", minutesAgo(1), 5), timing("wf", "gone", minutesAgo(1), 5)]
    const operations = aggregateOperations({ workflows: [wf], timings, environmentId: "env-staging", now: NOW })
    expect(operations).toHaveLength(1)
    expect(operations[0]?.label).toBe("GET /users")
    expect(operations[0]?.calls).toBe(1)
  })
})
