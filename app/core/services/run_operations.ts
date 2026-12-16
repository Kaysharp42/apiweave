import type { RunOperation } from "@shared/types/RunOperation"
import type { RunOperationLatencySlot } from "@shared/types/RunOperationLatencySlot"
import type { RunOperationWorkflow } from "@shared/types/RunOperationWorkflow"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import type { OperationNodeTimingRow } from "../repositories"
import { urlPathTemplate } from "./node_facts"
import { computeDurationPace, median, RUN_OVERVIEW_PACE_WINDOW_MS } from "./run_pace"

/** The operation latency series and usual baseline cover the last 7 days, like the overview pace window. */
export const RUN_OPERATIONS_WINDOW_MS = RUN_OVERVIEW_PACE_WINDOW_MS

/** One latency series bucket: 3 hours, aligned to UTC epoch boundaries. */
export const RUN_OPERATIONS_SLOT_MS = 3 * 60 * 60 * 1000

/** A call's identity: method and normalised path template. */
export interface OperationIdentity {
  readonly method: string
  readonly path: string
  /** Grouping key and display label, `METHOD /path`. */
  readonly key: string
  readonly label: string
}

export interface OperationAggregationInput {
  /** Workflows of the workspace with their current nodes, for node → operation lookup and callers. */
  readonly workflows: readonly Workflow[]
  /** Node results from recent runs, as returned by the repository query. */
  readonly timings: readonly OperationNodeTimingRow[]
  /** Selected environment; null covers all, using each operation's latest sample environment for series and pace. */
  readonly environmentId: string | null
  readonly now: Date
}

interface OperationSample {
  readonly at: string
  readonly durationMs: number
  readonly status: "passed" | "failed"
  readonly environmentId: string | null
}

interface OperationWorkflowEntry {
  readonly workflowId: string
  readonly name: string
  readonly nodeIds: Set<string>
}

/**
 * The API operation an HTTP request node calls: `openapiMeta` method and path
 * when imported from a spec, otherwise the node's method (GET when omitted)
 * and URL template path. Non-HTTP nodes and HTTP nodes without either a spec
 * identity or a URL have none.
 */
export function operationIdentity(node: WorkflowNode): OperationIdentity | null {
  if (node.type !== "http-request") return null
  const meta = openApiMetaOf(node.config?.openapiMeta)
  if (meta !== null) return makeIdentity(meta.method, normalizeOperationPath(meta.path))
  const url = node.config?.url
  if (typeof url !== "string" || url.trim() === "") return null
  const configured = node.config?.method
  const method = typeof configured === "string" && configured.trim() !== "" ? configured : "GET"
  return makeIdentity(method, normalizeOperationPath(urlPathTemplate(url)))
}

/**
 * Normalise a path template for grouping: drop query and fragment, replace
 * every `{{…}}` placeholder with `{leaf}` (the last dot segment of the
 * expression, so `{{variables.id}}` and `{{id}}` both become `{id}`), collapse
 * slashes, keep a leading slash and drop a trailing one except for `/`.
 */
export function normalizeOperationPath(raw: string): string {
  const withoutQuery = raw.trim().split(/[?#]/, 1)[0] ?? ""
  const withPlaceholders = withoutQuery.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_match, expression: string) => {
    const leaf = expression.trim().split(".").pop()?.trim() ?? ""
    return `{${leaf === "" ? "param" : leaf}}`
  })
  const withLeadingSlash = withPlaceholders.startsWith("/") ? withPlaceholders : `/${withPlaceholders}`
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, "/")
  const trimmed = collapsed.replace(/\/+$/, "")
  return trimmed === "" ? "/" : trimmed
}

/**
 * Group recent node timings by API operation: callers (workflows and node
 * ids), latency per 3-hour slot over the last 7 days, the shared usual/slower
 * verdict constrained to the operation's environment, and call/failure counts.
 * Operations are ordered by their newest sample, then label. Pure, so every
 * grouping and median rule is testable without a database.
 */
export function aggregateOperations(input: OperationAggregationInput): RunOperation[] {
  const identityByNode = new Map<string, OperationIdentity>()
  const callersByKey = new Map<string, Map<string, OperationWorkflowEntry>>()
  for (const workflow of input.workflows) {
    for (const node of workflow.nodes) {
      const identity = operationIdentity(node)
      if (identity === null) continue
      identityByNode.set(nodeKey(workflow.workflowId, node.nodeId), identity)
      let callers = callersByKey.get(identity.key)
      if (callers === undefined) {
        callers = new Map()
        callersByKey.set(identity.key, callers)
      }
      let entry = callers.get(workflow.workflowId)
      if (entry === undefined) {
        entry = { workflowId: workflow.workflowId, name: workflow.name, nodeIds: new Set() }
        callers.set(workflow.workflowId, entry)
      }
      entry.nodeIds.add(node.nodeId)
    }
  }

  const samplesByKey = new Map<string, OperationIdentity & { readonly samples: OperationSample[] }>()
  for (const row of input.timings) {
    if (input.environmentId !== null && row.environmentId !== input.environmentId) continue
    // Only a node that ran made a call: skipped, pending or unfinished nodes are not calls.
    if (row.status !== "passed" && row.status !== "failed") continue
    const identity = identityByNode.get(nodeKey(row.workflowId, row.nodeId))
    if (identity === undefined) continue
    let group = samplesByKey.get(identity.key)
    if (group === undefined) {
      group = { ...identity, samples: [] }
      samplesByKey.set(identity.key, group)
    }
    group.samples.push({
      at: row.at,
      durationMs: row.durationMs,
      status: row.status,
      environmentId: row.environmentId,
    })
  }

  const operations: { readonly operation: RunOperation; readonly latestAt: string }[] = []
  for (const { method, path, key, samples } of samplesByKey.values()) {
    const ordered = [...samples].sort((left, right) => left.at.localeCompare(right.at))
    const latest = ordered[ordered.length - 1]
    if (latest === undefined) continue
    const targetEnvironmentId = input.environmentId ?? latest.environmentId
    const passing = ordered.filter((sample) => sample.status === "passed" && sample.environmentId === targetEnvironmentId)
    operations.push({
      latestAt: latest.at,
      operation: {
        method,
        path,
        label: labelFor(method, path),
        workflows: callersFor(callersByKey.get(key)),
        environmentId: targetEnvironmentId,
        pace: computeDurationPace(passing, input.now),
        latency: latencySlots(passing, input.now),
        calls: ordered.length,
        failures: ordered.filter((sample) => sample.status === "failed").length,
      },
    })
  }
  return operations
    .sort((left, right) => right.latestAt.localeCompare(left.latestAt) || left.operation.label.localeCompare(right.operation.label))
    .map((entry) => entry.operation)
}

function makeIdentity(method: string, path: string): OperationIdentity {
  const normalizedMethod = method.trim().toUpperCase()
  const label = labelFor(normalizedMethod, path)
  return { method: normalizedMethod, path, key: label, label }
}

function labelFor(method: string, path: string): string {
  return `${method} ${path}`
}

function openApiMetaOf(value: unknown): { readonly method: string; readonly path: string } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const record = value as Readonly<Record<string, unknown>>
  const method = record["method"]
  const path = record["path"]
  if (typeof method !== "string" || method.trim() === "" || typeof path !== "string" || path.trim() === "") return null
  return { method, path }
}

function latencySlots(samples: readonly OperationSample[], now: Date): RunOperationLatencySlot[] {
  const nowMs = now.getTime()
  const sinceMs = nowMs - RUN_OPERATIONS_WINDOW_MS
  const durationsBySlot = new Map<number, number[]>()
  for (const sample of samples) {
    const at = Date.parse(sample.at)
    if (at < sinceMs || at > nowMs) continue
    const slot = Math.floor(at / RUN_OPERATIONS_SLOT_MS) * RUN_OPERATIONS_SLOT_MS
    const durations = durationsBySlot.get(slot)
    if (durations === undefined) durationsBySlot.set(slot, [sample.durationMs])
    else durations.push(sample.durationMs)
  }
  return [...durationsBySlot.entries()]
    .sort(([left], [right]) => left - right)
    .map(([slot, durations]) => ({
      at: new Date(slot).toISOString(),
      medianMs: median(durations),
      count: durations.length,
    }))
}

function callersFor(callers: ReadonlyMap<string, OperationWorkflowEntry> | undefined): RunOperationWorkflow[] {
  if (callers === undefined) return []
  return [...callers.values()]
    .map((caller) => ({
      workflowId: caller.workflowId,
      name: caller.name,
      nodeIds: [...caller.nodeIds].sort(),
    }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.workflowId.localeCompare(right.workflowId))
}

function nodeKey(workflowId: string, nodeId: string): string {
  return `${workflowId}\u0000${nodeId}`
}
