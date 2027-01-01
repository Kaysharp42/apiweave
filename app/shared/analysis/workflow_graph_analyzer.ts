import { EXTRACTOR_MISS_PREFIX } from "../extractors/extractorWarnings"
import type { JsonValue } from "../types/JsonValue"
import type { Run } from "../types/Run"
import type { RunResult } from "../types/RunResult"
import type { VariableProvenance } from "../types/VariableProvenance"
import type { VariableProvenanceMap } from "../types/VariableProvenanceMap"
import type { VariableProvenanceNode } from "../types/VariableProvenanceNode"
import type { WorkflowDiagnostic } from "../types/WorkflowDiagnostic"
import type { WorkflowGraphInput } from "../types/WorkflowGraphInput"
import type { WorkflowDiagnosis } from "../types/WorkflowDiagnosis"
import type { WorkflowEdge } from "../types/WorkflowEdge"
import type { WorkflowNode } from "../types/WorkflowNode"
import { withoutCanvasOnlyNodes } from "../graph/frames"
import { duplicateConnections } from "../graph/edgeConnection"
import { AssertionOperatorSchema } from "../zod-schemas/AssertionOperatorSchema"
import { BrowserNeedsReviewReasonSchema } from "../zod-schemas/BrowserNodeDataSchema"
import { assertionExpectedProblem, operatorTakesNoExpectedValue } from "./assertion_expected"
import { AssertionSourceSchema } from "../zod-schemas/AssertionSourceSchema"
import { DYNAMIC_FUNCTION_NAMES } from "../constants/dynamicFunctions"
import { isQueryPath, isXPath, isValidJsonPath, isValidXPath } from "../extractors/extractorPath"
import { placeholderReferences, scriptReferences, variableWrites } from "./variable_references"
import { browserLocale, browserTimeZone } from "../browser/browser_locale"
import { resolveWorkflowBrowser } from "../browser/resolve_workflow_browser"
import type { BrowserSettingsSource } from "../types/BrowserSettingsSource"

const SECRET_REF_RE = /\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g
const FUNCTION_CALL_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
const SEVERITY_ORDER: Readonly<Record<WorkflowDiagnostic["severity"], number>> = {
  error: 0,
  warning: 1,
  notice: 2,
}

/**
 * Child run ids a `workflow_call_failed` diagnostic carries. A for-each call
 * that fails every iteration would otherwise turn the evidence into a
 * directory listing; the remainder is counted in `childRunIdOmittedCount` and
 * every child run is listed in the called workflow's run history.
 */
const CALL_FAILURE_RUN_ID_LIMIT = 10

/** Whether a node produces the response an assertion, merge or extractor reads. */
function isResponseNode(
  node: WorkflowNode | undefined,
): node is Extract<WorkflowNode, { type: "http-request" | "sse" | "websocket" | "grpc" }> {
  return node?.type === "http-request" || node?.type === "sse" || node?.type === "websocket" || node?.type === "grpc"
}

function streamLabel(type: string, sse: string, websocket: string, other = sse, grpc = other): string {
  return type === "sse" ? sse : type === "websocket" ? websocket : type === "grpc" ? grpc : other
}

function nodeLabel(node: VariableProvenanceNode): string {
  return typeof node.label === "string" && node.label.trim() ? node.label : node.nodeId
}

function forEachConfigString(
  config: Readonly<Record<string, unknown>> | undefined,
  callback: (rootKey: string, value: string) => void,
): void {
  if (config === undefined) return
  const visit = (rootKey: string, value: unknown): void => {
    if (typeof value === "string") {
      callback(rootKey, value)
    } else if (Array.isArray(value)) {
      for (const item of value) visit(rootKey, item)
    } else if (value !== null && typeof value === "object") {
      for (const child of Object.values(value as Readonly<Record<string, unknown>>)) visit(rootKey, child)
    }
  }
  for (const [key, value] of Object.entries(config)) visit(key, value)
}

/** Producer/consumer facts over canonical persisted nodes, with no ReactFlow dependency. */
export function analyzeVariableProvenance(nodes: readonly VariableProvenanceNode[]): VariableProvenanceMap {
  const map: Record<string, VariableProvenance> = {}
  const ensure = (name: string): VariableProvenance => {
    const existing = map[name]
    if (existing !== undefined) return existing
    const fresh: VariableProvenance = { producers: [], consumers: [] }
    map[name] = fresh
    return fresh
  }
  const addProducer = (node: VariableProvenanceNode, variableName: string, path: string): void => {
    const entry = ensure(variableName)
    map[variableName] = {
      producers: [...entry.producers, { nodeId: node.nodeId, nodeLabel: nodeLabel(node), path }],
      consumers: entry.consumers,
    }
  }

  for (const node of nodes) {
    const config = node.config as Readonly<Record<string, unknown>> | undefined
    for (const write of variableWrites(node)) addProducer(node, write.name, write.path)

    const references = new Map<string, Set<string>>()
    // A placeholder reads its root variable: `{{variables.case.items[0]}}` reads `case`.
    forEachConfigString(config, (rootKey, value) => {
      for (const ref of placeholderReferences(value)) {
        if (ref.scope !== "variables") continue
        const fields = references.get(ref.name) ?? new Set<string>()
        fields.add(rootKey)
        references.set(ref.name, fields)
      }
    })
    for (const [variableName, fields] of references) {
      const entry = ensure(variableName)
      map[variableName] = {
        producers: entry.producers,
        consumers: [
          ...entry.consumers,
          { nodeId: node.nodeId, nodeLabel: nodeLabel(node), fields: [...fields].sort() },
        ],
      }
    }
  }

  return map
}

export function buildGraph(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]) {
  const nodesById = new Map<string, WorkflowNode>()
  for (const node of nodes) if (!nodesById.has(node.nodeId)) nodesById.set(node.nodeId, node)
  const predecessors = new Map<string, Set<string>>()
  const successors = new Map<string, Set<string>>()
  for (const nodeId of nodesById.keys()) {
    predecessors.set(nodeId, new Set())
    successors.set(nodeId, new Set())
  }
  for (const edge of edges) {
    if (!nodesById.has(edge.source) || !nodesById.has(edge.target)) continue
    predecessors.get(edge.target)!.add(edge.source)
    successors.get(edge.source)!.add(edge.target)
  }
  return { nodesById, predecessors, successors }
}

export function traverse(startIds: readonly string[], adjacency: ReadonlyMap<string, ReadonlySet<string>>): Set<string> {
  const visited = new Set<string>()
  const queue = [...startIds]
  let queueIndex = 0
  while (queueIndex < queue.length) {
    const nodeId = queue[queueIndex++]!
    if (visited.has(nodeId)) continue
    visited.add(nodeId)
    for (const next of adjacency.get(nodeId) ?? []) queue.push(next)
  }
  return visited
}

/** Successor sets keyed by source node id, for `traverse`, `findCycles` and `cycleNodeIds`. */
export function successorMap(edges: readonly { readonly source: string; readonly target: string }[]): Map<string, Set<string>> {
  const successors = new Map<string, Set<string>>()
  for (const edge of edges) {
    const targets = successors.get(edge.source) ?? new Set<string>()
    targets.add(edge.target)
    successors.set(edge.source, targets)
  }
  return successors
}

/** Whether adding `source → target` to `edges` would close a cycle, a self-loop included. */
export function wouldCreateCycle(
  edges: readonly { readonly source: string; readonly target: string }[],
  source: string,
  target: string,
): boolean {
  return traverse([target], successorMap(edges)).has(source)
}

/**
 * Every node that lies on a cycle, self-loops included, in `successors` key
 * order: a node is on one exactly when it is reachable from its own successors.
 */
// ponytail: one reachability search per node, O(V·(V+E)); switch to Tarjan's SCC if workflows reach thousands of nodes.
export function cycleNodeIds(successors: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  return [...successors.keys()].filter((nodeId) => traverse([...(successors.get(nodeId) ?? [])], successors).has(nodeId))
}

/**
 * The cycles a depth-first search closes, each as the node ids around it in
 * edge order (`["a", "b"]` for `a → b → a`). Not every node on a cycle need
 * appear in one; `cycleNodeIds` gives them all.
 */
export function findCycles(successors: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const cycles: string[][] = []
  const states = new Map<string, "active" | "complete">()
  const stack: string[] = []
  for (const rootNodeId of successors.keys()) {
    if (states.has(rootNodeId)) continue
    const frames: Array<{ readonly nodeId: string; readonly targets: readonly string[]; index: number }> = [{
      nodeId: rootNodeId,
      targets: [...(successors.get(rootNodeId) ?? [])],
      index: 0,
    }]
    states.set(rootNodeId, "active")
    stack.push(rootNodeId)
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!
      const target = frame.targets[frame.index]
      if (target !== undefined) {
        frame.index += 1
        if (states.get(target) === "active") {
          cycles.push(stack.slice(stack.lastIndexOf(target)))
        } else if (!states.has(target)) {
          states.set(target, "active")
          stack.push(target)
          frames.push({ nodeId: target, targets: [...(successors.get(target) ?? [])], index: 0 })
        }
      } else {
        frames.pop()
        stack.pop()
        states.set(frame.nodeId, "complete")
      }
    }
  }
  return cycles
}

// fallow-ignore-next-line complexity -- this traversal deliberately stops at response-producing nodes while retaining every non-response predecessor for diagnostics.
function upstreamResponseSources(
  nodeId: string,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  predecessors: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const sources = new Set<string>()
  const visited = new Set<string>()
  const queue = [...(predecessors.get(nodeId) ?? [])]
  let queueIndex = 0
  while (queueIndex < queue.length) {
    const candidateId = queue[queueIndex++]!
    if (visited.has(candidateId)) continue
    visited.add(candidateId)
    const candidate = nodesById.get(candidateId)
    if (isResponseNode(candidate)) {
      sources.add(candidateId)
      continue
    }
    for (const predecessor of predecessors.get(candidateId) ?? []) queue.push(predecessor)
  }
  return [...sources].sort()
}

function isRecord(value: unknown): value is Readonly<Record<string, JsonValue>> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function responseMetadata(result: RunResult): Readonly<Record<string, JsonValue>> {
  return isRecord(result.response) ? result.response : {}
}

function collectSecretReferenceNames(nodes: readonly WorkflowNode[]): string[] {
  const names = new Set<string>()
  for (const node of nodes) {
    forEachConfigString(node.config as Readonly<Record<string, unknown>> | undefined, (_rootKey, value) => {
      SECRET_REF_RE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = SECRET_REF_RE.exec(value)) !== null) names.add(match[1]!)
    })
  }
  return [...names].sort()
}

function statusCodeOf(result: RunResult): number | undefined {
  const statusCode = responseMetadata(result)["statusCode"]
  return typeof statusCode === "number" ? statusCode : undefined
}

function pathTargetsResponseBody(path: string): boolean {
  // Persisted graphs are read without re-validation, so a path may be non-string.
  if (typeof path !== "string") return false
  // A JSONPath extractor addresses the body when its first property after the
  // root is `body` (directly or via `response.body`), in dot or bracket form.
  if (path.startsWith("$")) return jsonPathTargetsResponseBody(path)
  // An XPath expression reads the XML body, so it always addresses it.
  if (isXPath(path)) return true
  const normalized = path.startsWith("response.") ? path.slice("response.".length) : path
  return normalized === "body" || normalized.startsWith("body.") || normalized.startsWith("body[")
}

/**
 * A cheap, conservative read of whether a JSONPath expression's first property
 * selector names `body` (or `response` immediately followed by `body`). It only
 * needs to drive a "was the body captured" diagnostic, so it recognises the
 * common dot and bracket spellings and lets a false negative merely skip a
 * warning.
 */
function jsonPathTargetsResponseBody(path: string): boolean {
  const rest = path.slice(1) // drop the leading `$`
  const first = rest.match(/^(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\])/)
  const firstProperty = first?.[1] ?? first?.[2]
  if (firstProperty === undefined) return false
  if (firstProperty === "body") return true
  if (firstProperty !== "response") return false
  const afterResponse = rest.slice(first![0].length)
  const second = afterResponse.match(/^(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\])/)
  return (second?.[1] ?? second?.[2]) === "body"
}

/**
 * The one predicate deciding whether a runtime path can address a value in an
 * HTTP node's stored result. Exported because the analyzer (`workflow_diagnose`)
 * and the authoring service (`assertion_validate`/`assertion_apply`) must agree:
 * a path one accepts and the other rejects is a trap an agent can only discover
 * by running the workflow.
 *
 * Mirrors `WorkflowExecutor.evaluateAssertion`, which reads a `response.`-prefixed
 * dot path off the node result's `response` object first and falls back to the
 * top-level result, while an unprefixed one reads the result directly — so
 * `body.id`, `response.body.id`, `response.headers.content-type`,
 * `response.fault.code` (a parsed SOAP fault, which only the response object
 * carries), `statusCode` and `duration` all address something real, and
 * anything else does not. A `$` prefixed path is an RFC 9535 JSONPath
 * expression rooted at the node result and is valid whenever the parser
 * accepts it; an XPath path — `xpath:<expression>` or
 * `xpath[prefix=uri;…]:<expression>` — is XPath 1.0 over the XML body and is
 * valid when its namespace block and expression parse.
 */
export function isValidRuntimePath(path: string, includeDuration: boolean): boolean {
  if (typeof path !== "string") return false
  if (path.startsWith("$")) return isValidJsonPath(path)
  if (isXPath(path)) return isValidXPath(path)
  const responsePrefixed = path.startsWith("response.")
  const normalized = responsePrefixed ? path.slice("response.".length) : path
  const parts = normalized.split(".")
  if (parts.length === 0 || parts.some((part) => part.length === 0)) return false
  for (const part of parts) {
    if ((part.includes("[") || part.includes("]")) && !/^[A-Za-z_][A-Za-z0-9_]*\[\d+\]$/.test(part)) {
      return false
    }
  }
  const root = parts[0]!.replace(/\[\d+\]$/, "")
  if (root === "statusCode" || root === "duration") {
    return parts.length === 1 && !parts[0]!.includes("[") && (root !== "duration" || includeDuration)
  }
  if (root === "status" || root === "statusMessage") return parts.length === 1 && !parts[0]!.includes("[")
  // The parsed SOAP fault lives on the response object only — `response.fault.code`,
  // `response.fault.reason`. An unprefixed `fault.…` reads the top-level result,
  // which has no fault, so it is not a path that can resolve.
  if (root === "fault") return responsePrefixed
  return root === "body" || root === "headers" || root === "trailers"
}

/**
 * Every diagnostic code `analyzeWorkflowGraph` can emit, and nothing else: the
 * `diagnostic()` helper below is typed with this list, so an emit site cannot
 * use a code it does not declare. The diagnostics guide
 * (`apiweave://guide/diagnostics`) promises a row per code, and
 * `core/mcp/__tests__/diagnostic-codes.test.ts` pins the two together — add the
 * row there in the same change as the code, or the test fails.
 */
export const WORKFLOW_DIAGNOSTIC_CODES = [
  // Topology
  "missing_start_node",
  "duplicate_start_node",
  "missing_end_node",
  "duplicate_node_id",
  "duplicate_edge_id",
  "duplicate_edge",
  "dangling_edge",
  "edge_source_handle_ignored",
  "stream_edge_handle_invalid",
  "unreachable_nodes",
  "cycle_detected",
  "browser_parallel_branches",
  // Assertions and branching
  "assertion_rules_missing",
  "assertion_source_missing",
  "assertion_source_ambiguous",
  "assertion_source_unknown",
  "assertion_operator_unknown",
  "assertion_source_path_invalid",
  "assertion_expected_missing",
  "assertion_expected_invalid",
  "assertion_branch_handle_invalid",
  "assertion_branch_duplicate",
  "assertion_fail_wired_on_all",
  "continue_on_fail_status_check_migratable",
  // Dataflow
  "extractor_path_invalid",
  "extractor_path_missing",
  "extractor_type_mismatch",
  "variable_source_missing",
  "variable_producer_duplicate",
  "variable_producer_not_upstream",
  "extractor_producer_not_executed",
  "unknown_function",
  // Browser steps
  "browser_chain_starts_without_navigate",
  "browser_selector_fallback",
  "browser_chain_without_check",
  "browser_fill_file_path",
  "browser_needs_review",
  "browser_settings_unsupported",
  "browser_settings_conflict",
  "browser_settings_overridden",
  // Run-correlated
  "run_result_unknown_node",
  "http_request_failed",
  "contract_violation",
  "sse_stream_failed",
  "websocket_stream_failed",
  "grpc_call_failed",
  "workflow_call_failed",
  "response_body_truncated",
  "response_body_unavailable",
  "assertion_source_mismatch",
  "assertion_source_missing_at_run",
  "assertion_source_ambiguous_at_run",
  "assertion_failed",
  "secret_resolution_metadata_missing",
  "secret_reference_unresolved",
  "nodes_not_executed",
] as const

type WorkflowDiagnosticCode = (typeof WORKFLOW_DIAGNOSTIC_CODES)[number]

function diagnostic(
  code: WorkflowDiagnosticCode,
  severity: WorkflowDiagnostic["severity"],
  category: WorkflowDiagnostic["category"],
  nodeIds: readonly string[],
  message: string,
  evidence: Readonly<Record<string, JsonValue>> = {},
  remediation: WorkflowDiagnostic["remediation"] = null,
  confidence: WorkflowDiagnostic["confidence"] = "high",
): WorkflowDiagnostic {
  return {
    code,
    severity,
    category,
    nodeIds: [...nodeIds].sort(),
    message,
    evidence: { ...evidence },
    remediation,
    confidence,
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * The named outputs a node type has, or null when it has one unnamed output.
 * Assertion nodes are handled by their own check; SSE, WebSocket and a
 * server-streaming gRPC call have `ready` and `complete`, and the runner
 * follows an edge from them only when it names one of the two.
 */
export function namedOutputs(node: NodeShape): readonly string[] | null {
  if (node.type === "sse" || node.type === "websocket") return ["ready", "complete"]
  if (node.type === "grpc" && node.config?.["callType"] === "server-streaming") return ["ready", "complete"]
  return null
}

/** The output a run carries on from, for the steps that have more than one. */
export function continuingOutput(node: NodeShape): string | undefined {
  if (node.type === "assertion") return "pass"
  return namedOutputs(node) ? "complete" : undefined
}

/** As much of a saved node, or of one on the canvas, as its outputs depend on. */
type NodeShape = {
  readonly type?: string | undefined
  readonly config?: Readonly<Record<string, unknown>> | null | undefined
}

/** How many times each id appears, in first-seen order. */
function countIds<T>(items: readonly T[], idOf: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const id = idOf(item)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** Pushes one error per node id that appears more than once. */
function addDuplicateNodeIdDiagnostics(nodes: readonly WorkflowNode[], diagnostics: WorkflowDiagnostic[]): void {
  for (const [nodeId, count] of countIds(nodes, (node) => node.nodeId)) {
    if (count > 1) {
      diagnostics.push(diagnostic(
        "duplicate_node_id",
        "error",
        "topology",
        [nodeId],
        "The workflow contains duplicate node IDs.",
        { nodeId, count },
        { kind: "assign_unique_node_id", nodeId },
      ))
    }
  }
}

/** Pushes one error per edge id that appears more than once. */
function addDuplicateEdgeIdDiagnostics(edges: readonly WorkflowEdge[], diagnostics: WorkflowDiagnostic[]): void {
  for (const [edgeId, count] of countIds(edges, (edge) => edge.edgeId)) {
    if (count > 1) {
      diagnostics.push(diagnostic(
        "duplicate_edge_id",
        "error",
        "topology",
        [],
        "The workflow contains duplicate edge IDs.",
        { edgeId, count },
        { kind: "assign_unique_edge_id", edgeId },
      ))
    }
  }
}

/**
 * Pushes the missing-start, duplicate-start and missing-end diagnostics, and
 * returns the start node ids for the reachability check.
 */
function addStartAndEndNodeDiagnostics(nodes: readonly WorkflowNode[], diagnostics: WorkflowDiagnostic[]): readonly string[] {
  const starts = nodes.filter((node) => node.type === "start").map((node) => node.nodeId)
  const ends = nodes.filter((node) => node.type === "end").map((node) => node.nodeId)
  if (starts.length === 0) {
    diagnostics.push(diagnostic("missing_start_node", "error", "topology", [], "The workflow has no start node.", {}, { kind: "add_start_node" }))
  } else if (starts.length > 1) {
    diagnostics.push(diagnostic("duplicate_start_node", "error", "topology", starts, "The workflow has more than one start node.", { count: starts.length }, { kind: "keep_single_start_node" }))
  }
  if (ends.length === 0) {
    diagnostics.push(diagnostic("missing_end_node", "error", "topology", [], "The workflow has no end node.", {}, { kind: "add_end_node" }))
  }
  return starts
}

/** Pushes one error per edge whose source or target node id does not exist. */
function addDanglingEdgeDiagnostics(
  edges: readonly WorkflowEdge[],
  nodesById: ReadonlyMap<string, WorkflowNode>,
  diagnostics: WorkflowDiagnostic[],
): void {
  for (const edge of edges) {
    const missing = [!nodesById.has(edge.source) ? edge.source : null, !nodesById.has(edge.target) ? edge.target : null]
      .filter((nodeId): nodeId is string => nodeId !== null)
    if (missing.length > 0) {
      diagnostics.push(diagnostic(
        "dangling_edge",
        "error",
        "topology",
        missing,
        "An edge references a node that does not exist.",
        { edgeId: edge.edgeId, source: edge.source, target: edge.target },
        { kind: "remove_or_reconnect_edge", edgeId: edge.edgeId },
      ))
    }
  }
}

/**
 * Pushes the handle diagnostics for edges leaving a node that does not have the
 * handle the edge names.
 *
 * A handle the source node does not have is invisible. On a stream node the
 * run also skips the edge, so the branch never runs; on any other node the
 * canvas drops it while the run still follows it, which reads as a missing
 * branch. Assertion handles have their own diagnostic above.
 */
function addEdgeSourceHandleDiagnostics(
  edges: readonly WorkflowEdge[],
  nodesById: ReadonlyMap<string, WorkflowNode>,
  diagnostics: WorkflowDiagnostic[],
): void {
  for (const edge of edges) {
    const source = nodesById.get(edge.source)
    if (source === undefined || source.type === "assertion") continue
    const handle = edge.sourceHandle ?? ""
    const outputs = namedOutputs(source)
    if (outputs === null) {
      if (handle === "") continue
      diagnostics.push(diagnostic(
        "edge_source_handle_ignored",
        "warning",
        "topology",
        [edge.source, edge.target],
        `An edge from a ${source.type} node sets sourceHandle "${handle}", but that node has one unnamed output. The canvas does not draw the edge; a run still follows it. Clear the source handle.`,
        { edgeId: edge.edgeId, sourceType: source.type, sourceHandle: handle },
        { kind: "set_edge_source_handle", edgeId: edge.edgeId },
      ))
      continue
    }
    if (outputs.includes(handle)) continue
    const expected = outputs.map((output) => `"${output}"`).join(" or ")
    diagnostics.push(diagnostic(
      "stream_edge_handle_invalid",
      "error",
      "branch",
      [edge.source, edge.target],
      `An edge from a ${source.type} stream node ${handle === "" ? "sets no sourceHandle" : `sets sourceHandle "${handle}"`}; a stream node has two outputs, ${expected}. The run never follows this edge.`,
      { edgeId: edge.edgeId, sourceType: source.type, sourceHandle: handle, expectedHandles: [...outputs] },
      { kind: "set_edge_source_handle", edgeId: edge.edgeId },
    ))
  }
}

/**
 * Pushes one error per edge that joins the same two nodes through the same
 * handles as an earlier edge. The two edges are one branch drawn twice, and the
 * runner follows both edges, concurrently — the target runs once per duplicate,
 * so any side effect it has happens more than once.
 *
 * A different `sourceHandle` (an assertion's `pass` and `fail`) or a different
 * `targetHandle` (two inputs of one merge node) is a different connection, never
 * a duplicate. A graph with repeated `edgeId`s is a separate problem, reported
 * by `duplicate_edge_id`.
 */
function addDuplicateEdgeDiagnostics(edges: readonly WorkflowEdge[], diagnostics: WorkflowDiagnostic[]): void {
  for (const [first, edge] of duplicateConnections(edges)) {
    diagnostics.push(diagnostic(
      "duplicate_edge",
      "error",
      "topology",
      [edge.source, edge.target],
      `Edges "${first.edgeId}" and "${edge.edgeId}" join the same nodes through the same handles; the run follows both, so ${edge.target} runs once per duplicate.`,
      {
        edgeId: edge.edgeId,
        duplicateOfEdgeId: first.edgeId,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? null,
        targetHandle: edge.targetHandle ?? null,
      },
      { kind: "remove_duplicate_edge", edgeId: edge.edgeId },
    ))
  }
}

/** Pushes one warning listing every node that cannot be reached from a start node. */
function addUnreachableNodeDiagnostics(
  starts: readonly string[],
  nodesById: ReadonlyMap<string, WorkflowNode>,
  successors: ReadonlyMap<string, ReadonlySet<string>>,
  diagnostics: WorkflowDiagnostic[],
): void {
  if (starts.length === 0) return
  const reachable = traverse(starts, successors)
  const unreachable = [...nodesById.keys()].filter((nodeId) => !reachable.has(nodeId)).sort()
  if (unreachable.length > 0) {
    diagnostics.push(diagnostic(
      "unreachable_nodes",
      "warning",
      "topology",
      unreachable,
      "Some nodes cannot be reached from a start node.",
      { count: unreachable.length },
      { kind: "connect_or_remove_nodes" },
    ))
  }
}

/** Pushes one error listing every node that lies on a cycle. */
function addCycleDiagnostics(successors: ReadonlyMap<string, ReadonlySet<string>>, diagnostics: WorkflowDiagnostic[]): void {
  const cycleNodes = cycleNodeIds(successors).sort()
  if (cycleNodes.length > 0) {
    diagnostics.push(diagnostic(
      "cycle_detected",
      "error",
      "topology",
      cycleNodes,
      "The workflow graph contains a cycle.",
      { count: cycleNodes.length },
      { kind: "remove_cycle_edge" },
    ))
  }
}

function addTopologyDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  addDuplicateNodeIdDiagnostics(workflow.nodes, diagnostics)
  addDuplicateEdgeIdDiagnostics(workflow.edges, diagnostics)
  addDuplicateEdgeDiagnostics(workflow.edges, diagnostics)
  const starts = addStartAndEndNodeDiagnostics(workflow.nodes, diagnostics)

  const { nodesById, successors } = buildGraph(workflow.nodes, workflow.edges)
  addDanglingEdgeDiagnostics(workflow.edges, nodesById, diagnostics)
  addEdgeSourceHandleDiagnostics(workflow.edges, nodesById, diagnostics)
  addUnreachableNodeDiagnostics(starts, nodesById, successors, diagnostics)
  addCycleDiagnostics(successors, diagnostics)
}

function addAssertionAndBranchDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  const { nodesById, predecessors } = buildGraph(workflow.nodes, workflow.edges)
  for (const node of workflow.nodes) {
    if (node.type !== "assertion") continue
    const assertions = node.config?.assertions ?? []
    if (assertions.length === 0) {
      diagnostics.push(diagnostic(
        "assertion_rules_missing",
        "warning",
        "assertion",
        [node.nodeId],
        "The assertion node has no configured rules.",
        {},
        { kind: "add_assertion_rule", nodeId: node.nodeId },
      ))
    }
    const sources = upstreamResponseSources(node.nodeId, nodesById, predecessors)
    if (sources.length === 0) {
      diagnostics.push(diagnostic(
        "assertion_source_missing",
        "error",
        "assertion",
        [node.nodeId],
        "The assertion node has no upstream response source.",
        {},
        { kind: "connect_http_source", nodeId: node.nodeId },
      ))
    } else if (sources.length > 1) {
      diagnostics.push(diagnostic(
        "assertion_source_ambiguous",
        "error",
        "assertion",
        [node.nodeId, ...sources],
        "The assertion node has multiple upstream response sources.",
        { sourceNodeIds: sources },
        { kind: "connect_single_http_source", nodeId: node.nodeId },
      ))
    }

    assertions.forEach((assertion, ruleIndex) => {
      const path = typeof assertion.path === "string" ? assertion.path.trim() : ""
      const sourceValid = AssertionSourceSchema.safeParse(assertion.source).success
      const operatorValid = AssertionOperatorSchema.safeParse(assertion.operator).success
      if (!sourceValid) {
        diagnostics.push(diagnostic(
          "assertion_source_unknown",
          "error",
          "assertion",
          [node.nodeId],
          "An assertion uses an unknown source.",
          { ruleIndex, source: String(assertion.source) },
          { kind: "select_assertion_source", nodeId: node.nodeId },
        ))
      }
      if (!operatorValid) {
        diagnostics.push(diagnostic(
          "assertion_operator_unknown",
          "error",
          "assertion",
          [node.nodeId],
          "An assertion uses an unknown operator.",
          { ruleIndex, operator: String(assertion.operator) },
          { kind: "select_assertion_operator", nodeId: node.nodeId },
        ))
      }
      const pathValid = !sourceValid
        ? true
        : assertion.source === "status"
          ? path === ""
          : assertion.source === "prev"
            ? isValidRuntimePath(path, true)
            : path.length > 0
      if (!pathValid) {
        diagnostics.push(diagnostic(
          "assertion_source_path_invalid",
          "error",
          "assertion",
          [node.nodeId],
          "An assertion path is incompatible with its selected source.",
          { ruleIndex, source: assertion.source, path },
          { kind: "update_assertion_path", nodeId: node.nodeId, path },
        ))
      }
      if (operatorValid && !operatorTakesNoExpectedValue(assertion.operator) && assertion.expectedValue === undefined) {
        diagnostics.push(diagnostic(
          "assertion_expected_missing",
          "error",
          "assertion",
          [node.nodeId],
          "An assertion operator requires an expected value.",
          { ruleIndex, operator: assertion.operator },
          { kind: "set_assertion_expected", nodeId: node.nodeId },
        ))
      }
      const expectedProblem = operatorValid ? assertionExpectedProblem(assertion.operator, assertion.expectedValue) : null
      if (expectedProblem !== null) {
        diagnostics.push(diagnostic(
          "assertion_expected_invalid",
          "error",
          "assertion",
          [node.nodeId],
          expectedProblem,
          { ruleIndex, operator: assertion.operator },
          { kind: "set_assertion_expected", nodeId: node.nodeId },
        ))
      }
    })

    const outgoing = workflow.edges.filter((edge) => edge.source === node.nodeId)
    const handleCounts = new Map<string, number>()
    for (const edge of outgoing) {
      const handle = edge.sourceHandle ?? ""
      if (handle !== "pass" && handle !== "fail") {
        diagnostics.push(diagnostic(
          "assertion_branch_handle_invalid",
          "error",
          "branch",
          [node.nodeId, edge.target],
          "An assertion edge must use the pass or fail source handle.",
          { edgeId: edge.edgeId, sourceHandle: handle },
          { kind: "set_assertion_edge_handle", edgeId: edge.edgeId },
        ))
      } else {
        handleCounts.set(handle, (handleCounts.get(handle) ?? 0) + 1)
      }
    }

    // Every `fail` edge that lands directly on an `end` node does exactly what
    // leaving `fail` unconnected already does — the run records the failure
    // and the branch stops there — just with extra edges to maintain. Only
    // flag it when ALL wired fail handles stop at an end node; if any fail
    // handle routes to a real action, the wiring is meaningful. Notice, not
    // warning: it is verbose, not wrong.
    const failEdges = outgoing.filter((edge) => (edge.sourceHandle ?? "") === "fail")
    if (failEdges.length > 0 && failEdges.every((edge) => nodesById.get(edge.target)?.type === "end")) {
      diagnostics.push(diagnostic(
        "assertion_fail_wired_on_all",
        "notice",
        "branch",
        [node.nodeId, ...failEdges.map((edge) => edge.target)],
        "The fail handle is wired straight to an end node, which is the same as leaving it unconnected.",
        { edgeIds: failEdges.map((edge) => edge.edgeId), endNodeIds: failEdges.map((edge) => edge.target) },
        { kind: "remove_redundant_fail_edge", edgeId: failEdges[0]!.edgeId },
        "high",
      ))
    }
    for (const [handle, count] of handleCounts) {
      if (count > 1) {
        diagnostics.push(diagnostic(
          "assertion_branch_duplicate",
          "notice",
          "branch",
          [node.nodeId],
          "An assertion outcome fans out to more than one edge. The runtime supports this — the branches run in parallel after the gate. Wire them this way deliberately; introduce a merge node only if a downstream node needs all branches settled before it runs.",
          { sourceHandle: handle, count },
          { kind: "keep_single_assertion_branch", nodeId: node.nodeId },
          "high",
        ))
      }
    }
  }
}

/** True when an assertion rule reads the upstream response's status code. */
function targetsStatusCode(rule: { readonly source: string; readonly path: string }): boolean {
  if (rule.source === "status") return true
  return rule.source === "prev" && (rule.path === "statusCode" || rule.path === "response.statusCode")
}

/**
 * Migration hint for item 9: an `http-request` using `continueOnFail` purely to
 * survive an expected non-2xx, paired with a downstream assertion pinning that
 * exact status, is exactly the graph shape `expectedStatus` replaces — same
 * negative test, but the node (and the run) goes green on a match instead of
 * staying permanently red.
 */
function isUnmigratedContinueOnFailRequest(node: WorkflowNode): boolean {
  return node.type === "http-request" && node.config?.continueOnFail === true && node.config?.expectedStatus === undefined
}

/** True for a schema-valid, non-2xx HTTP status code — the range `expectedStatus` migration targets. */
function isMigratableStatusCode(value: number): boolean {
  if (!Number.isInteger(value) || value < 100 || value > 599) return false
  return value < 200 || value >= 300
}

/** Pushes a migration diagnostic for each downstream assertion rule that pins a non-2xx status from `node`. */
function addMigrationDiagnosticsForPair(
  node: WorkflowNode,
  assertion: Extract<WorkflowNode, { type: "assertion" }>,
  diagnostics: WorkflowDiagnostic[],
): void {
  for (const rule of assertion.config?.assertions ?? []) {
    if (rule.operator !== "equals" || !targetsStatusCode(rule)) continue
    const expectedStatusCode = Number(rule.expectedValue)
    if (!isMigratableStatusCode(expectedStatusCode)) continue
    diagnostics.push(diagnostic(
      "continue_on_fail_status_check_migratable",
      "notice",
      "assertion",
      [node.nodeId, assertion.nodeId],
      "This http-request uses continueOnFail with a downstream assertion pinning a specific non-2xx status — expectedStatus expresses the same negative test directly and lets the run go green on a match.",
      { httpNodeId: node.nodeId, assertionNodeId: assertion.nodeId, expectedStatusCode },
      { kind: "use_expected_status", nodeId: node.nodeId },
      "medium",
    ))
    break
  }
}

function addExpectedStatusMigrationDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  const { nodesById, predecessors } = buildGraph(workflow.nodes, workflow.edges)
  const candidateRequests = workflow.nodes.filter(isUnmigratedContinueOnFailRequest)
  const assertions = workflow.nodes.filter(
    (node): node is Extract<WorkflowNode, { type: "assertion" }> => node.type === "assertion",
  )

  for (const node of candidateRequests) {
    for (const assertion of assertions) {
      if (!upstreamResponseSources(assertion.nodeId, nodesById, predecessors).includes(node.nodeId)) continue
      addMigrationDiagnosticsForPair(node, assertion, diagnostics)
    }
  }
}

/**
 * The `nodeId`/variable pairs whose post-response script write refreshes a
 * value the same node already reads. Placeholders resolve before the request,
 * so writing the refetched value back is not a second producer; a pre-request
 * write is a producer, because the node's own placeholders already read the old
 * value.
 */
function refreshProducerKeys(nodes: readonly VariableProvenanceNode[]): Set<string> {
  const keys = new Set<string>()
  for (const node of nodes) {
    const config = node.config as Readonly<Record<string, unknown>> | undefined
    if (config === undefined) continue
    const reads = new Set<string>()
    forEachConfigString(config, (_rootKey, value) => {
      for (const ref of placeholderReferences(value)) if (ref.scope === "variables") reads.add(ref.name)
      for (const ref of scriptReferences(value)) if (ref.scope === "variables" && !ref.write) reads.add(ref.name)
    })
    for (const write of variableWrites(node)) {
      if (write.field === "scripts" && write.path === "scripts.postResponse" && reads.has(write.name)) {
        keys.add(`${node.nodeId}\u0000${write.name}`)
      }
    }
  }
  return keys
}

function addDataflowDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  const { successors } = buildGraph(workflow.nodes, workflow.edges)
  const provenance = analyzeVariableProvenance(workflow.nodes)
  const refreshes = refreshProducerKeys(workflow.nodes)
  const isRefresh = (producer: { readonly nodeId: string; readonly path: string }, variableName: string): boolean =>
    producer.path === "scripts.postResponse" && refreshes.has(`${producer.nodeId}\u0000${variableName}`)
  const variables = workflow.variables ?? {}
  const callerVariables = new Set(workflow.callerVariableNames ?? [])
  for (const node of workflow.nodes) {
    if (!isResponseNode(node)) continue
    for (const [variableName, path] of Object.entries(node.config?.extractors ?? {})) {
      // Persisted graphs are read without re-validation, so a drifted/imported
      // config can carry a non-string extractor value — treat it as invalid
      // rather than letting `path.startsWith` throw. Dot paths must be rooted
      // at `response.`; a `$`-prefixed path is an RFC 9535 JSONPath expression,
      // and an `xpath:`-prefixed one an XPath expression over the XML body.
      const dotPath = typeof path === "string" && path.startsWith("response.")
      const queryPath = typeof path === "string" && isQueryPath(path)
      if (typeof path !== "string" || (!dotPath && !queryPath) || !isValidRuntimePath(path, false)) {
        diagnostics.push(diagnostic(
          "extractor_path_invalid",
          "error",
          "dataflow",
          [node.nodeId],
          "An extractor path does not use the canonical response shape.",
          { variableName, path },
          { kind: "update_extractor_path", nodeId: node.nodeId, path, variableName },
        ))
      }
    }
  }

  for (const [variableName, entry] of Object.entries(provenance)) {
    // A value passed in by a calling workflow is set before any node runs, as a manual one is.
    const hasManualValue = Object.prototype.hasOwnProperty.call(variables, variableName) || callerVariables.has(variableName)
    // A refresh re-reads a value the node already had; it is not a source, so
    // it neither hides a missing one nor counts as a second producer.
    const producers = entry.producers.filter((producer) => !isRefresh(producer, variableName))
    if (!hasManualValue && producers.length === 0 && entry.consumers.length > 0) {
      diagnostics.push(diagnostic(
        "variable_source_missing",
        "warning",
        "dataflow",
        entry.consumers.map((consumer) => consumer.nodeId),
        "A referenced variable has no manual value, caller input or producer (extractor, browser extract, Call workflow output or script).",
        { variableName },
        { kind: "define_variable_or_extractor", variableName },
      ))
    }
    if (producers.length > 1) {
      diagnostics.push(diagnostic(
        "variable_producer_duplicate",
        "warning",
        "dataflow",
        producers.map((producer) => producer.nodeId),
        "More than one node produces the same variable.",
        { variableName, count: producers.length },
        { kind: "keep_single_variable_producer", variableName },
      ))
    }
    for (const producer of entry.producers) {
      const refresh = isRefresh(producer, variableName)
      const downstream = traverse([producer.nodeId], successors)
      const invalidConsumers = entry.consumers
        .filter((consumer) =>
          (consumer.nodeId === producer.nodeId && !hasManualValue && !refresh)
            || (consumer.nodeId !== producer.nodeId && !downstream.has(consumer.nodeId)),
        )
        .map((consumer) => consumer.nodeId)
      if (invalidConsumers.length > 0) {
        diagnostics.push(diagnostic(
          "variable_producer_not_upstream",
          "warning",
          "dataflow",
          [producer.nodeId, ...invalidConsumers],
          "A variable producer is not upstream of every consumer.",
          { variableName, producerNodeId: producer.nodeId, consumerNodeIds: invalidConsumers },
          { kind: "reconnect_variable_dataflow", nodeId: producer.nodeId, variableName },
        ))
      }
    }
  }
}

/** Chromium and Firefox file input values start with this path after a recorder types into them. */
const BROWSER_FILE_INPUT_PREFIX = "C:\\fakepath\\"

/**
 * Whether a locator, or a parent it is searched within, is a raw recorder
 * selector or picks its element by position (`nth` of 0 or more): both find a
 * different element, or none, after a small change to the page. `nth: -1` (the
 * last match) is left alone: it is the usual choice for stacked overlays.
 */
function usesSelectorFallback(locator: unknown): boolean {
  if (locator === null || typeof locator !== "object") return false
  const record = locator as Readonly<Record<string, unknown>>
  const nth = record["nth"]
  return record["kind"] === "selector" || (typeof nth === "number" && nth >= 0) || usesSelectorFallback(record["within"])
}

/**
 * The ids of the nodes that drive the run's page and lie on parallel branches,
 * sorted; empty when they form one ordered chain.
 *
 * Two page drivers are on parallel branches when neither reaches the other and
 * one run can take both. Steps on the pass and fail sides of one assertion
 * cannot, because a run takes one side, so they count as ordered. `drivesBrowser`
 * says which nodes act on the page: a `browser` step, and a Call Workflow node
 * whose target has browser steps. The analyzer and the runner pass their own
 * equivalent predicates so the graph check and the run agree.
 */
export function browserParallelNodeIds<N extends { readonly nodeId: string; readonly type: string }>(
  nodes: readonly N[],
  edges: readonly { readonly source: string; readonly target: string; readonly sourceHandle?: string | null | undefined }[],
  drivesBrowser: (node: N) => boolean,
): string[] {
  const drivers = [...new Set(nodes.filter(drivesBrowser).map((node) => node.nodeId))]
  if (drivers.length < 2) return []
  const successors = successorMap(edges)
  const downstream = new Map(drivers.map((nodeId) => [nodeId, traverse([nodeId], successors)]))
  // What only an assertion's pass edges reach, and what only its fail edges
  // reach: one run takes one side, so nodes on opposite sides never overlap.
  const exclusiveSides = nodes
    .filter((node) => node.type === "assertion")
    .map((assertion) => {
      const side = (handle: string): Set<string> =>
        traverse(edges.filter((edge) => edge.source === assertion.nodeId && edge.sourceHandle === handle).map((edge) => edge.target), successors)
      const pass = side("pass")
      const fail = side("fail")
      return {
        pass: new Set([...pass].filter((id) => !fail.has(id))),
        fail: new Set([...fail].filter((id) => !pass.has(id))),
      }
    })
  const exclusive = (left: string, right: string): boolean =>
    exclusiveSides.some(({ pass, fail }) => (pass.has(left) && fail.has(right)) || (fail.has(left) && pass.has(right)))
  const ordered = (left: string, right: string): boolean =>
    downstream.get(left)!.has(right) || downstream.get(right)!.has(left) || exclusive(left, right)

  const parallel = new Set<string>()
  for (const [index, left] of drivers.entries()) {
    for (const right of drivers.slice(index + 1)) {
      if (!ordered(left, right)) {
        parallel.add(left)
        parallel.add(right)
      }
    }
  }
  return [...parallel].sort()
}

type BrowserStepNode = Extract<WorkflowNode, { type: "browser" }>

/** Shapes the browser steps that sit at one end of the chain, not reaching or reached by another step. */
function chainBoundarySteps(
  steps: readonly BrowserStepNode[],
  reaches: (step: BrowserStepNode, other: BrowserStepNode) => boolean,
): BrowserStepNode[] {
  return steps.filter((step) => !steps.some((other) => other !== step && reaches(step, other)))
}

/** Runs one per-step browser finding, collecting those the rule reports. */
function addBrowserStepDiagnostics(
  steps: readonly BrowserStepNode[],
  diagnostics: WorkflowDiagnostic[],
  rule: (step: BrowserStepNode) => WorkflowDiagnostic | null,
): void {
  for (const step of steps) {
    const found = rule(step)
    if (found !== null) diagnostics.push(found)
  }
}

/** A browser step diagnostic: every one is an execution finding about one step. */
function browserStepDiagnostic(
  nodeId: string,
  code: WorkflowDiagnosticCode,
  severity: WorkflowDiagnostic["severity"],
  message: string,
  evidence: Readonly<Record<string, JsonValue>>,
  remediation: WorkflowDiagnostic["remediation"],
): WorkflowDiagnostic {
  return diagnostic(code, severity, "execution", [nodeId], message, evidence, remediation)
}

/**
 * Browser steps share one page, so they must run one after another:
 *  - two nodes that drive the page neither of which reaches the other would act
 *    on it at the same time (an error: the run's outcome would depend on timing);
 *  - the first step of the chain should open a page, unless a Call Workflow
 *    node before it may have (a login sub-workflow);
 *  - a raw recorder selector works but breaks easily, and is worth replacing;
 *  - a chain that ends on an action proves nothing: the run passes as long as
 *    the action does not error;
 *  - a fill whose value is the browser's recorded file-input placeholder path
 *    cannot upload a file and is flagged for deletion;
 *  - a recorded step whose interaction could not be captured is stored as
 *    `needs-review` and is an error: a run refuses while it exists, so repair
 *    or delete it.
 *
 * A Call Workflow node into a workflow with browser steps drives the same page,
 * so it is part of the chain: `browserStepWorkflowIds` names those targets,
 * which only a caller that can read other workflows knows.
 */
function addBrowserDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  const steps = workflow.nodes.filter((node): node is BrowserStepNode => node.type === "browser")
  if (steps.length === 0 && !workflow.nodes.some((node) => node.type === "workflow")) return
  const browserStepWorkflowIds = new Set(workflow.browserStepWorkflowIds ?? [])
  const drivesBrowser = (node: WorkflowNode): boolean => {
    if (node.type === "browser") return true
    if (node.type !== "workflow") return false
    const targetId = node.config?.["targetWorkflowId"]
    return typeof targetId === "string" && browserStepWorkflowIds.has(targetId)
  }

  if (workflow.nodes.some(drivesBrowser)) addBrowserSettingsDiagnostics(workflow, diagnostics)

  const parallel = browserParallelNodeIds(workflow.nodes, workflow.edges, drivesBrowser)
  if (parallel.length > 0) {
    diagnostics.push(diagnostic(
      "browser_parallel_branches",
      "error",
      "topology",
      parallel,
      "Browser steps share one page, so they must form a single chain; these nodes are on parallel branches.",
      { count: parallel.length },
      { kind: "chain_browser_steps", nodeId: parallel[0]! },
    ))
  }

  if (steps.length === 0) return
  const { nodesById, predecessors, successors } = buildGraph(workflow.nodes, workflow.edges)
  const downstream = new Map(steps.map((step) => [step.nodeId, traverse([step.nodeId], successors)]))

  addBrowserChainStartDiagnostics(steps, downstream, nodesById, predecessors, diagnostics)
  addBrowserStepDiagnostics(steps, diagnostics, browserSelectorFallbackDiagnostic)
  addBrowserStepDiagnostics(steps, diagnostics, browserFillFilePathDiagnostic)
  addBrowserStepDiagnostics(steps, diagnostics, browserNeedsReviewDiagnostic)
  addUncheckedChainEndDiagnostics(steps, downstream, nodesById, drivesBrowser, diagnostics)
}

/** Browser settings the run cannot use, or a called workflow recorded in other settings than runs from here use. */
function addBrowserSettingsDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  const root: BrowserSettingsSource = {
    name: workflow.name ?? "this workflow",
    ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}),
  }
  const called = workflow.calledBrowserSettings ?? []
  const resolution = resolveWorkflowBrowser(root, called)
  if (resolution.kind === "refused") {
    diagnostics.push(diagnostic(resolution.code, "error", "execution", [], resolution.message))
    return
  }
  for (const calledWorkflow of called) addBrowserOverrideDiagnostics(calledWorkflow, root, diagnostics)
}

function addBrowserOverrideDiagnostics(
  calledWorkflow: BrowserSettingsSource,
  root: BrowserSettingsSource,
  diagnostics: WorkflowDiagnostic[],
): void {
  const browser = calledWorkflow.browser
  if (browser === undefined) return
  const fields = [
    { recorded: browser.locale, rootValue: root.browser?.locale, canonical: browserLocale },
    { recorded: browser.timezoneId, rootValue: root.browser?.timezoneId, canonical: browserTimeZone },
  ]
  for (const { recorded, rootValue, canonical } of fields) {
    if (recorded === undefined || rootValue === undefined) continue
    if ((canonical(recorded) ?? recorded) === (canonical(rootValue) ?? rootValue)) continue
    diagnostics.push(diagnostic(
      "browser_settings_overridden",
      "warning",
      "execution",
      [],
      `"${calledWorkflow.name}" was recorded in ${recorded}, but runs called from here use ${rootValue}; its text checks may fail.`,
    ))
  }
}

/** First browser steps that do not open a page, unless a Call Workflow before them may have. */
function addBrowserChainStartDiagnostics(
  steps: readonly BrowserStepNode[],
  downstream: ReadonlyMap<string, ReadonlySet<string>>,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  predecessors: ReadonlyMap<string, ReadonlySet<string>>,
  diagnostics: WorkflowDiagnostic[],
): void {
  // The chain's first steps: those no other browser step reaches.
  for (const first of chainBoundarySteps(steps, (step, other) => downstream.get(other.nodeId)!.has(step.nodeId))) {
    if (first.config?.action === "navigate" || first.config === undefined) continue
    const upstream = traverse([first.nodeId], predecessors)
    const calledBefore = [...upstream].some((id) => id !== first.nodeId && nodesById.get(id)?.type === "workflow")
    if (calledBefore) continue
    diagnostics.push(browserStepDiagnostic(first.nodeId, "browser_chain_starts_without_navigate", "warning",
      "The first browser step is not a navigate, so it runs on an empty page.",
      { action: first.config.action }, { kind: "add_navigate_step", nodeId: first.nodeId }))
  }
}

/** A browser step that locates an element with a raw or nth selector. */
function browserSelectorFallbackDiagnostic(step: BrowserStepNode): WorkflowDiagnostic | null {
  const config = step.config
  if (config === undefined || !("locator" in config) || !usesSelectorFallback(config.locator)) return null
  // A positioned click keeps its recorded selector by design: its point is
  // element-relative, and the target changes only by re-recording. A step that
  // needs review is a recorder gap, not a locator to improve.
  if ((config.action === "click" && config.position !== undefined) || config.action === "needs-review") return null
  return browserStepDiagnostic(step.nodeId, "browser_selector_fallback", "notice",
    "This step finds its element with a raw recorded selector or by its position (nth), so a change to the page can make it act on another element; name the element, or the row or section it is in.",
    { action: config.action }, { kind: "replace_locator", nodeId: step.nodeId })
}

/** A fill that holds the browser's recording placeholder path instead of a file upload. */
function browserFillFilePathDiagnostic(step: BrowserStepNode): WorkflowDiagnostic | null {
  const config = step.config
  if (config?.action !== "fill" || !config.value.startsWith(BROWSER_FILE_INPUT_PREFIX)) return null
  return browserStepDiagnostic(step.nodeId, "browser_fill_file_path", "warning",
    "The recorder captured a file name from a file input; browser steps cannot upload files, so delete this step.",
    { action: "fill" }, { kind: "remove_step", nodeId: step.nodeId })
}

/** A recorded browser step the recorder could not capture, which replay refuses to guess. */
function browserNeedsReviewDiagnostic(step: BrowserStepNode): WorkflowDiagnostic | null {
  const config = step.config
  if (config?.action !== "needs-review") return null
  const parsed = BrowserNeedsReviewReasonSchema.safeParse(config.reason)
  const reason = parsed.success ? parsed.data : undefined
  return browserStepDiagnostic(step.nodeId, "browser_needs_review", "error",
    `Needs review (${reason ?? "unknown"}): ${nodeLabel(step)}. Repair or delete it before running.`,
    reason === undefined ? { action: "needs-review" } : { action: "needs-review", reason },
    { kind: "repair_or_delete_step", nodeId: step.nodeId })
}

/**
 * The chain's last steps: those that reach no other browser step. One is
 * proved by a check after it — an assertion, or a called workflow that
 * carries the chain on — and an `expect-*` or `extract` is a check itself.
 */
function addUncheckedChainEndDiagnostics(
  steps: readonly BrowserStepNode[],
  downstream: ReadonlyMap<string, ReadonlySet<string>>,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  drivesBrowser: (node: WorkflowNode) => boolean,
  diagnostics: WorkflowDiagnostic[],
): void {
  const lasts = chainBoundarySteps(steps, (step, other) => downstream.get(step.nodeId)!.has(other.nodeId))
  for (const last of lasts) {
    const action = last.config?.action
    if (action === undefined || action.startsWith("expect-") || action === "extract") continue
    const checkedAfter = [...downstream.get(last.nodeId)!].some((id) => {
      const node = id === last.nodeId ? undefined : nodesById.get(id)
      return node !== undefined && (node.type === "assertion" || drivesBrowser(node))
    })
    if (checkedAfter) continue
    diagnostics.push(browserStepDiagnostic(last.nodeId, "browser_chain_without_check", "notice",
      "The browser steps end without a check, so the run passes as long as the last action does not error; add an expect step that proves the outcome.",
      { action }, { kind: "add_check_step", nodeId: last.nodeId }))
  }
}

/** Flag `{{someFunction(...)}}` placeholders that don't name a real dynamic function — they'd go out as literal text. */
function addUnknownFunctionDiagnostics(workflow: WorkflowGraphInput, diagnostics: WorkflowDiagnostic[]): void {
  for (const node of workflow.nodes) {
    forEachConfigString(node.config as Readonly<Record<string, unknown>> | undefined, (_rootKey, value) => {
      FUNCTION_CALL_RE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = FUNCTION_CALL_RE.exec(value)) !== null) {
        const functionName = match[1]!
        if (DYNAMIC_FUNCTION_NAMES.has(functionName)) continue
        diagnostics.push(diagnostic(
          "unknown_function",
          "warning",
          "dataflow",
          [node.nodeId],
          "A placeholder calls an unknown dynamic function and will be sent as literal text.",
          { functionName },
          { kind: "replace_unknown_function", nodeId: node.nodeId },
        ))
      }
    })
  }
}

/** One way a failed http-request node actually failed, as its recorded result says. */
type HttpRequestFailure = {
  readonly code: "http_request_failed" | "contract_violation"
  readonly cause:
    | "transport"
    | "contract"
    | "expected_status"
    | "rpc_error"
    | "soap_fault"
    | "status"
    | "post_response"
    | "extractor_miss"
  readonly message: string
  readonly evidence: Readonly<Record<string, JsonValue>>
  readonly remediation: WorkflowDiagnostic["remediation"]
}

/**
 * Classify a failed http-request result in the executor's own precedence: no
 * response at all, then the response-level gates (the `responseSchemas`
 * contract check, `expectedStatus`, a JSON-RPC `error` member, a SOAP Fault),
 * then the status itself, then whatever happened after a non-error response
 * arrived. "An error status" is only true for one of those, and a 2xx that
 * failed a contract check would otherwise be mislabeled by it.
 *
 * A contract violation is its own code: its evidence is structured — the
 * failed `matchesSchema` evaluation's `schemaErrors` in the result's
 * `assertions`, read with `runs_getNodeResult` `sections: ["assertions"]` —
 * so the remediation is to read the violations, not to re-inspect the request.
 * The other causes share `http_request_failed` and name themselves in
 * `evidence.cause`.
 */
function httpRequestFailure(
  node: Extract<WorkflowNode, { type: "http-request" }>,
  result: RunResult,
  statusCode: number | undefined,
  response: Readonly<Record<string, JsonValue>>,
): HttpRequestFailure {
  const remediation: WorkflowDiagnostic["remediation"] = { kind: "inspect_http_configuration", nodeId: node.nodeId }
  if (statusCode === undefined) {
    return {
      code: "http_request_failed",
      cause: "transport",
      message: "An HTTP request failed before a response status was available.",
      evidence: {},
      remediation,
    }
  }
  const statusEvidence = { statusCode }
  // Set only on a request that otherwise passed, so it goes before the status
  // rules: a matched 404 expectation is not why this one failed.
  if (result.error?.startsWith(EXTRACTOR_MISS_PREFIX)) {
    return {
      code: "http_request_failed",
      cause: "extractor_miss",
      message: "An extractor found no value and the node's extractorMiss is \"fail\".",
      evidence: statusEvidence,
      remediation,
    }
  }
  // The contract check is the only thing that puts a `matchesSchema` evaluation
  // on an http-request result, so a failed one is a contract violation — for a
  // 2xx as much as for any other status.
  if ((result.assertions ?? []).some((evaluation) => evaluation.operator === "matchesSchema" && evaluation.outcome === "fail")) {
    return {
      code: "contract_violation",
      cause: "contract",
      message: "A response failed the node's responseSchemas contract check; the violations are recorded in the run result's assertions.",
      evidence: statusEvidence,
      remediation: { kind: "read_schema_violations", nodeId: node.nodeId },
    }
  }
  const expectedStatus = result.expectedStatus
  if (expectedStatus !== undefined && !(Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus]).includes(statusCode)) {
    return {
      code: "http_request_failed",
      cause: "expected_status",
      message: `An HTTP request returned ${statusCode}, which the node's expectedStatus does not allow.`,
      evidence: { ...statusEvidence, expectedStatus },
      remediation,
    }
  }
  const body = response["body"]
  if (node.config?.bodyType === "jsonrpc" && node.config.allowRpcError !== true && isRecord(body) && "error" in body) {
    return {
      code: "http_request_failed",
      cause: "rpc_error",
      message: "A JSON-RPC response carried an error member.",
      evidence: statusEvidence,
      remediation,
    }
  }
  if (isRecord(response["fault"])) {
    return {
      code: "http_request_failed",
      cause: "soap_fault",
      message: "A SOAP response carried a Fault.",
      evidence: statusEvidence,
      remediation,
    }
  }
  if (statusCode >= 400) {
    return {
      code: "http_request_failed",
      cause: "status",
      message: "An HTTP request returned an error status.",
      evidence: statusEvidence,
      remediation,
    }
  }
  // A non-error status that still failed the node: a failed post-response
  // script, or a retry whose `until` condition never held. The response is not
  // the cause, so the message must not claim it was.
  return {
    code: "http_request_failed",
    cause: "post_response",
    message: "An HTTP request failed after a response arrived.",
    evidence: statusEvidence,
    remediation,
  }
}

function addRunDiagnostics(workflow: WorkflowGraphInput, run: Run, diagnostics: WorkflowDiagnostic[]): void {
  const { nodesById, predecessors, successors } = buildGraph(workflow.nodes, workflow.edges)
  const resultsByNode = new Map(run.results.map((result) => [result.nodeId, result]))
  for (const result of run.results) {
    const node = nodesById.get(result.nodeId)
    if (node === undefined) {
      diagnostics.push(diagnostic(
        "run_result_unknown_node",
        "notice",
        "execution",
        [result.nodeId],
        "The run contains evidence for a node no longer present in the workflow.",
        {},
        null,
        "high",
      ))
      continue
    }

    if (isResponseNode(node)) {
      const statusCode = statusCodeOf(result)
      const response = responseMetadata(result)
      if (result.status === "failed") {
        const descendants = traverse([node.nodeId], successors)
        descendants.delete(node.nodeId)
        // The executor marks `start`/`end` passed without recording a result, so their
        // absence from the run is structural — never evidence the failure starved them.
        // Canvas-only nodes are already dropped in `analyzeWorkflowGraph`.
        const blockedNodeIds = [...descendants].filter((nodeId) => {
          const downstreamType = nodesById.get(nodeId)?.type
          if (downstreamType === "start" || downstreamType === "end") return false
          const downstreamResult = resultsByNode.get(nodeId)
          return downstreamResult === undefined || downstreamResult.status === "skipped"
        }).sort()
        if (node.type === "http-request") {
          const failure = httpRequestFailure(node, result, statusCode, response)
          diagnostics.push(diagnostic(
            failure.code,
            "error",
            "execution",
            // Only the failed node: the starved branch is named once, in evidence.
            [node.nodeId],
            failure.message,
            { cause: failure.cause, ...failure.evidence, blockedNodeIds },
            failure.remediation,
          ))
        } else {
          diagnostics.push(diagnostic(
            node.type === "sse" ? "sse_stream_failed" : node.type === "websocket" ? "websocket_stream_failed" : "grpc_call_failed",
            "error",
            "execution",
            [node.nodeId],
            statusCode === undefined
              ? `A ${streamLabel(node.type, "Server-Sent Events stream", "WebSocket connection", "gRPC call")} failed before a response status was available.`
              : `${streamLabel(node.type, "A Server-Sent Events stream", "A WebSocket connection", "A gRPC call")} returned an error status.`,
            {
              ...(statusCode === undefined ? { failureKind: "transport" } : { statusCode }),
              blockedNodeIds,
            },
            { kind: "inspect_http_configuration", nodeId: node.nodeId },
          ))
        }
      }
      if (response["truncated"] === true) {
        diagnostics.push(diagnostic(
          "response_body_truncated",
          "warning",
          "execution",
          [node.nodeId],
          "The recorded response body was truncated, so body evidence is incomplete.",
          {},
          { kind: "reduce_response_or_inspect_artifact", nodeId: node.nodeId },
        ))
      }
      const extractorNeedsBody = Object.values(node.config?.extractors ?? {})
        .some(pathTargetsResponseBody)
      const assertionNeedsBody = workflow.nodes.some((candidate) =>
        candidate.type === "assertion"
          && upstreamResponseSources(candidate.nodeId, nodesById, predecessors).includes(node.nodeId)
          && (candidate.config?.assertions ?? []).some((assertion) =>
            assertion.source === "prev" && pathTargetsResponseBody(assertion.path),
          ),
      )
      if (!Object.prototype.hasOwnProperty.call(response, "body") && (extractorNeedsBody || assertionNeedsBody)) {
        diagnostics.push(diagnostic(
          "response_body_unavailable",
          "warning",
          "execution",
          [node.nodeId],
          "The selected run has no recorded response body for configured body evidence.",
          {},
          { kind: "rerun_or_review_body_dependent_rules", nodeId: node.nodeId },
          "medium",
        ))
      }
      for (const outcome of result.extractorOutcomes ?? []) {
        if (!outcome.matched) {
          const typeMismatch = outcome.failureReason === "type-mismatch"
          const invalidPath = outcome.failureReason === "invalid-path"
          diagnostics.push(diagnostic(
            invalidPath ? "extractor_path_invalid" : typeMismatch ? "extractor_type_mismatch" : "extractor_path_missing",
            // A miss is only an error when it is why the step failed.
            result.status === "failed" && result.error?.startsWith(EXTRACTOR_MISS_PREFIX) ? "error" : "warning",
            "dataflow",
            [outcome.producerNodeId],
            invalidPath
              ? "An extractor JSONPath expression is invalid."
              : typeMismatch
                ? "An extractor traversed a response value with an incompatible JSON type."
                : "An extractor matched no response field in the selected run.",
            {
              producerNodeId: outcome.producerNodeId,
              variableName: outcome.variableName,
              path: outcome.path,
              observed: invalidPath ? "invalid_path" : typeMismatch ? "type_mismatch" : "path_missing",
            },
            { kind: "update_extractor_path", nodeId: outcome.producerNodeId, path: outcome.path, variableName: outcome.variableName },
          ))
        }
      }
    }

    // A Call Workflow node's own result is a summary; the failure and its
    // evidence live in the child run, so the verdict points there. Only a
    // failed call is diagnosed — a passed call is the node doing its job.
    if (node.type === "workflow" && result.status === "failed" && result.subWorkflow !== undefined) {
      const sub = result.subWorkflow
      // A for-each call failed in at least one of its iterations; a single
      // call failed in its one child. Only the FAILED children are worth
      // opening, so their run ids travel; the cap keeps a pathological
      // for-each from turning the diagnostic into a directory listing, with
      // the remainder counted rather than silently dropped.
      const childRunIds = (sub.forEach === undefined
        ? (sub.status === "failed" && sub.runId !== undefined ? [sub.runId] : [])
        : sub.forEach.iterations
          .filter((iteration) => iteration.status === "failed" && iteration.runId !== undefined)
          .map((iteration) => iteration.runId!)
      ).slice(0, CALL_FAILURE_RUN_ID_LIMIT)
      const failedChildCount = sub.forEach?.failedCount ?? (sub.status === "failed" ? 1 : 0)
      diagnostics.push(diagnostic(
        "workflow_call_failed",
        "error",
        "execution",
        [node.nodeId],
        sub.forEach === undefined
          ? "A Call workflow node failed in the selected run; the failure happened inside the called workflow."
          : "A Call workflow node failed in the selected run; at least one iteration of the called workflow failed.",
        {
          targetWorkflowId: sub.workflowId,
          ...(sub.forEach === undefined ? {} : { failedIterationCount: sub.forEach.failedCount }),
          ...(childRunIds.length > 0 ? { childRunIds } : {}),
          childRunIdCount: failedChildCount,
          childRunIdOmittedCount: Math.max(0, failedChildCount - childRunIds.length),
        },
        { kind: "inspect_child_run", nodeId: node.nodeId },
      ))
    }

    if (node.type === "assertion") {
      const staticSources = upstreamResponseSources(node.nodeId, nodesById, predecessors)
      for (const evaluation of result.assertions ?? []) {
        if (staticSources.length === 1 && evaluation.sourceNodeId !== null && evaluation.sourceNodeId !== staticSources[0]) {
          diagnostics.push(diagnostic(
            "assertion_source_mismatch",
            "error",
            "assertion",
            [node.nodeId, evaluation.sourceNodeId, staticSources[0]!],
            "The assertion used a different response source than the current graph resolves.",
            { observedSourceNodeId: evaluation.sourceNodeId, configuredSourceNodeId: staticSources[0]! },
            { kind: "reconnect_assertion_source", nodeId: node.nodeId },
          ))
        }
        if (evaluation.outcome !== "fail") continue
        const code = evaluation.reasonCode === "source-unavailable"
          ? "assertion_source_missing_at_run"
          : evaluation.reasonCode === "ambiguous-source"
            ? "assertion_source_ambiguous_at_run"
            : "assertion_failed"
        diagnostics.push(diagnostic(
          code,
          "error",
          "assertion",
          [node.nodeId, ...(evaluation.sourceNodeId === null ? [] : [evaluation.sourceNodeId])],
          evaluation.reasonCode === "source-unavailable"
            ? "An assertion source was unavailable in the selected run."
            : evaluation.reasonCode === "ambiguous-source"
              ? "An assertion source was ambiguous in the selected run."
              : "An assertion rule failed in the selected run.",
          {
            ruleIndex: evaluation.ruleIndex,
            source: evaluation.source,
            path: evaluation.path,
            operator: evaluation.operator,
            actualState: evaluation.actualState,
            actualType: evaluation.actualType,
            expectedState: evaluation.expectedState,
            expectedType: evaluation.expectedType,
            reasonCode: evaluation.reasonCode,
          },
          { kind: "review_assertion_rule", nodeId: node.nodeId, path: evaluation.path },
        ))
      }
    }
  }

  // A producer that never ran because an upstream node failed is already
  // explained by that failure; warning about its extractors as well is noise.
  const failedNodeIds = new Set([
    ...(run.failedNodes ?? []),
    ...run.results.filter((result) => result.status === "failed").map((result) => result.nodeId),
  ])
  const blockedByFailure = traverse([...failedNodeIds], successors)
  for (const node of workflow.nodes) {
    if (!isResponseNode(node) || Object.keys(node.config?.extractors ?? {}).length === 0) continue
    if (!resultsByNode.has(node.nodeId) && !blockedByFailure.has(node.nodeId)) {
      diagnostics.push(diagnostic(
        "extractor_producer_not_executed",
        "warning",
        "dataflow",
        [node.nodeId],
        "An extractor producer did not execute in the selected run.",
        { variableNames: Object.keys(node.config?.extractors ?? {}).sort() },
        { kind: "inspect_upstream_branch", nodeId: node.nodeId },
      ))
    }
  }

  const resolvedSecretNames = new Set((run.resolvedSecrets ?? []).map((secret) => secret.name))
  for (const name of collectSecretReferenceNames(workflow.nodes)) {
    if (!resolvedSecretNames.has(name)) {
      diagnostics.push(diagnostic(
        "secret_resolution_metadata_missing",
        "notice",
        "security",
        [],
        "A configured secret reference has no resolution metadata in the selected run.",
        { name },
        { kind: "rerun_or_review_secret_reference" },
        "medium",
      ))
    }
  }
  for (const secret of run.resolvedSecrets ?? []) {
    if (!secret.resolved) {
      diagnostics.push(diagnostic(
        "secret_reference_unresolved",
        "error",
        "security",
        [],
        "A secret reference could not be resolved for the selected run.",
        { name: secret.name, scopeType: secret.scopeType, resolved: false },
        { kind: "define_secret_reference" },
      ))
    }
  }

  if (["completed", "failed", "cancelled", "interrupted"].includes(run.status)) {
    const pending = workflow.nodes
      .filter((node) => node.type !== "start")
      .filter((node) => {
        const status = run.nodeStatuses[node.nodeId]
        const result = resultsByNode.get(node.nodeId)
        if (result?.status === "skipped") return true
        if (result !== undefined) return false
        if (!isRecord(status)) return true
        return ["pending", "skipped"].includes(String(status["status"]))
      })
      .map((node) => node.nodeId)
      .sort()
    if (pending.length > 0) {
      diagnostics.push(diagnostic(
        "nodes_not_executed",
        "notice",
        "execution",
        pending,
        "Some nodes remained pending or were skipped after an upstream branch stopped.",
        { count: pending.length },
        { kind: "inspect_upstream_branch" },
        "medium",
      ))
    }
  }
}

/**
 * Deterministic, value-free diagnosis over a persisted workflow and optional stored run.
 *
 * Accepts the lightweight {@link WorkflowGraphInput} shape so the renderer canvas run
 * gate can reuse the *same* validator `workflow_diagnose`, `assertion_validate` and
 * `assertion_apply` honour — there is now one diagnosis path instead of two that can
 * disagree (a real run was blocked for `expectedValue: false` while `assertion_validate`
 * accepted it, because the gate ran a truthiness check rather than a presence check).
 */
export function analyzeWorkflowGraph(input: WorkflowGraphInput, run?: Run): WorkflowDiagnosis {
  // Group frames carry no edges and never execute, so every rule below would
  // report them: unreachable from start, missing an output, not a valid step.
  // They are dropped once, here, rather than guarded in each rule.
  const workflow: WorkflowGraphInput = { ...input, nodes: withoutCanvasOnlyNodes(input.nodes) }
  const diagnostics: WorkflowDiagnostic[] = []
  addTopologyDiagnostics(workflow, diagnostics)
  addAssertionAndBranchDiagnostics(workflow, diagnostics)
  addExpectedStatusMigrationDiagnostics(workflow, diagnostics)
  addDataflowDiagnostics(workflow, diagnostics)
  addUnknownFunctionDiagnostics(workflow, diagnostics)
  addBrowserDiagnostics(workflow, diagnostics)
  if (run !== undefined) addRunDiagnostics(workflow, run, diagnostics)

  diagnostics.sort((left, right) =>
    SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity]
      || compareText(left.code, right.code)
      || compareText(left.nodeIds.join("\u0000"), right.nodeIds.join("\u0000")),
  )
  return {
    workflowId: workflow.workflowId ?? "",
    ...(run === undefined ? {} : { runId: run.runId }),
    summary: {
      errors: diagnostics.filter((item) => item.severity === "error").length,
      warnings: diagnostics.filter((item) => item.severity === "warning").length,
      notices: diagnostics.filter((item) => item.severity === "notice").length,
    },
    diagnostics,
  }
}
