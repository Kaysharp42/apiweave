import { z } from "zod"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import {
  McpWorkflowWriteToolResultSchema,
  WorkflowDebugContextSchema,
  WorkflowDiagnosisSchema,
  WorkflowNodeTypeSchema,
  WorkflowOutlineViewSchema,
  WorkflowSchema,
} from "@shared/zod-schemas"
import type { IpcRouter } from "../ipc/router"
import { MCP_OVERVIEW_RUNS_PER_WORKFLOW, RUN_WAIT_DEFAULT_MS } from "../services/read_budgets"
import { RunArtifactSchema } from "@shared/zod-schemas/RunArtifactSchema"
import { guardedCall, type McpAgentSession } from "./guarded_call"
import { projectRunToolResult, type RunToolReadOptions } from "./run-projection"
import { MCP_TOOLS, toolAnnotations, toolName, type McpToolSpec } from "./tools"
import { encodeMcpResult } from "./result-encoding"
import {
  McpRunHistoryPageSchema,
  McpWorkflowSearchPageSchema,
  projectRunHistoryPage,
  projectWorkflowSearchPage,
} from "./projections/list-rows"
import { McpWorkflowNodesViewSchema, projectWorkflowGet } from "./projections/workflow-read"
import { projectMcpError } from "./error-projection"
import {
  compactWorkflowDiagnosis,
  projectWorkflowWrite,
  unavailableWorkflowDiagnosis,
  workflowIdentity,
} from "./projections/workflow-write"

/** Largest `workflows_get` full view an agent is handed: 64 KiB of encoded JSON. */
const WORKFLOW_FULL_VIEW_MAX_BYTES = 64 * 1024

/**
 * A stored node object, advertised without the ~22 KB `WorkflowNodeSchema`
 * discriminated union.
 *
 * MCP output schemas are optional (spec 2025-11-25), and a looser advertisement
 * is always satisfied by the stricter data — the router still validates every
 * response against the real `WorkflowGetViewSchema` / `WorkflowDebugContextSchema`
 * on the shared IPC path, so nothing about validation strength or the bytes an
 * agent receives changes.
 */
const AdvertisedNodeSchema = z.record(z.string(), z.unknown())

/**
 * The node items the write tools advertise on their *input* side: identity,
 * type and placement typed, `config` an open record. Inlining the union here
 * cost ~10k tokens per write tool on every catalogue load; an agent instead
 * asks `workflows_nodeSchema` for the one type it is authoring and learns the
 * rest from validation errors, which name the list, index and nodeId.
 *
 * Advertisement only — never the gate. The SDK parses arguments with the
 * advertised schema before the handler runs, so every object here is loose:
 * unknown keys must reach `router.dispatch`, whose real input schema
 * (`WorkflowNodeSchema`, strict per member) rejects them with a precise path.
 * A stripping schema here would silently weaken that validation.
 */
const advertisedNodeFields = {
  nodeId: z.string().min(1),
  label: z.string().nullable().optional(),
  parentId: z.string().min(1).nullable().optional().describe("Group node this node sits inside; null takes it out (patch only)."),
  config: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Per-type config. Call workflows_nodeSchema with the type for its fields."),
}
const AdvertisedNewNodeSchema = z.looseObject({ ...advertisedNodeFields, type: WorkflowNodeTypeSchema })
const AdvertisedNodePatchSchema = z.looseObject({ ...advertisedNodeFields, type: WorkflowNodeTypeSchema.optional() })

/** Which input field of which write tool carries node items, keyed by public tool name. */
const ADVERTISED_NODE_INPUT: ReadonlyMap<string, { readonly field: string; readonly node: z.ZodObject }> = new Map([
  ["workflows_create", { field: "nodes", node: AdvertisedNewNodeSchema }],
  ["workflows_patch", { field: "upsertNodes", node: AdvertisedNodePatchSchema }],
])

/**
 * Input keys an agent must not send even though the renderer does, keyed by
 * public tool name. `advertisedInput` omits them from the *advertised* schema,
 * and the strict object then rejects the key at the SDK layer before dispatch —
 * a tightening, never a weakening: the router's own schema still governs the
 * renderer path unchanged.
 *
 * `workflows.importOpenapi`'s `dryRun` selects the import dialog's preview
 * shape (http nodes plus availableServers/availableTags, no start/end/edges);
 * the MCP tool is single-purpose — the node-template bundle its output schema
 * advertises, ready to pass to workflows_create/workflows_patch.
 */
const ADVERTISED_INPUT_OMITTED: ReadonlyMap<string, readonly string[]> = new Map([
  // `keep` is the person's tick in the dialog, so an agent takes over none.
  ["workflows_importOpenapi", ["dryRun", "keep"]],
  ["workflows_importWsdl", ["keep"]],
  // `workflows_layout` is the only way an agent arranges a canvas.
  ["workflows_create", ["canvasLayout"]],
])

/** What an agent is told when a graph write still carries a layout setting. */
const LAYOUT_KEYS = new Set(["layout", "canvasLayout"])
const LAYOUT_KEY_ERROR = "workflows_create and workflows_patch do not arrange the canvas and take no layout setting. Remove it. If you change steps or edges, call workflows_layout once after your last edit."

/** `_meta` key Claude Code reads to load a tool up front instead of behind tool search. */
const ALWAYS_LOAD_META = { "anthropic/alwaysLoad": true } as const

/**
 * MCP-only output advertisements for the two reads whose schemas re-embedded
 * the node union a second and third time. Keyed by public tool name.
 */
const ADVERTISED_OUTPUT: ReadonlyMap<string, z.ZodTypeAny> = new Map<string, z.ZodTypeAny>([
  // `full` is the whole stored graph — everything but node internals stays
  // typed. `outline` keeps its exact schema and `nodes` everything but its
  // position-less nodes (see projections/workflow-read), so the partial-read
  // markers (`view`, `partial: true`) stay advertised and enforced.
  [
    "workflows_get",
    z.union([
      WorkflowOutlineViewSchema,
      McpWorkflowNodesViewSchema,
      WorkflowSchema.extend({ nodes: z.array(AdvertisedNodeSchema) }),
    ]),
  ],
  ["workflows_debugContext", WorkflowDebugContextSchema.extend({ nodes: z.array(AdvertisedNodeSchema) })],
  ["workflows_search", McpWorkflowSearchPageSchema],
  ["runs_history", McpRunHistoryPageSchema],
])

/**
 * Register every whitelisted IPC handler as an MCP tool on `server`. Each tool
 * dispatches through `router.dispatch` — the *same* validate → scope check → service
 * → validate path the renderer uses — so MCP is a second transport over the one
 * registry, not a parallel hand-ported stack. Parity and no-secret-leak hold by
 * construction (identical code path), not by a fixture-matched test.
 */
export function registerBridgeTools(server: McpServer, router: IpcRouter, session?: McpAgentSession): void {
  for (const spec of MCP_TOOLS) {
    const reg = router.getRegistration(spec.domain, spec.action)
    if (reg === undefined) {
      // A whitelist entry with no handler is a wiring bug — fail loud at startup,
      // never silently drop a tool the operator expected to be there.
      throw new Error(`MCP whitelist references unknown handler: ${spec.domain}.${spec.action}`)
    }

    // Pass the complete object: rebuilding from `.shape` loses strictness and
    // lets the SDK strip unknown keys before the router can reject them.
    // NoInput is an optional empty object; MCP supplies an argument object.
    const inputSchema = reg.input instanceof z.ZodObject
      ? advertisedInput(toolName(spec), reg.input)
      : z.object({}).strict()
    const outputValueSchema = spec.resultProjection === "run"
      ? z.unknown()
      : ADVERTISED_OUTPUT.get(toolName(spec)) ?? reg.output
    const outputSchema = spec.resultProjection === "workflowWrite"
      ? McpWorkflowWriteToolResultSchema
      : z.object({ result: outputValueSchema })

    server.registerTool(
      toolName(spec),
      {
        description: spec.description,
        inputSchema,
        outputSchema,
        annotations: toolAnnotations(spec),
        ...(spec.alwaysLoad === true ? { _meta: ALWAYS_LOAD_META } : {}),
      },
      (args: Record<string, unknown>, extra?: { readonly signal?: AbortSignal }) =>
        // The client's name from `initialize`; a sessionless one-shot never sent one.
        dispatchAsTool(router, spec, args, server.server.getClientVersion()?.name ?? "An unnamed MCP client", session, extra?.signal),
    )
  }
}

/**
 * The input schema a tool advertises: the router's own, except that node items
 * on the graph-write tools are swapped for the loose shape above, and keys in
 * ADVERTISED_INPUT_OMITTED are dropped so an agent cannot send them. Extending
 * the complete object keeps its strictness and every other field verbatim.
 */
function advertisedInput(name: string, input: z.ZodObject): z.ZodObject {
  const omitted = ADVERTISED_INPUT_OMITTED.get(name)
  let base = input
  if (omitted !== undefined) {
    const mask: Record<string, true> = {}
    for (const key of omitted) mask[key] = true
    base = input.omit(mask)
  }
  const loose = ADVERTISED_NODE_INPUT.get(name)
  if (loose === undefined) return base
  const description = base.shape[loose.field]?.description
  const list = z.array(loose.node).optional()
  const { shape } = base.extend({ [loose.field]: description === undefined ? list : list.describe(description) })
  // Still strict; only the message for a layout setting differs.
  return z.strictObject(shape, {
    error: (issue) => (issue.code === "unrecognized_keys" && issue.keys.some((key) => LAYOUT_KEYS.has(key)) ? LAYOUT_KEY_ERROR : undefined),
  })
}

// fallow-ignore-next-line complexity
async function dispatchAsTool(
  router: IpcRouter,
  spec: McpToolSpec,
  args: Record<string, unknown>,
  agent: string,
  session?: McpAgentSession,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  // Copy: the SDK owns `args`, and the defaults below must not write into it.
  const payload = { ...args }
  // MCP default: `runs_create` waits up to 10s so an agent gets the outcome in
  // one call. The service (and therefore the
  // renderer, which observes runs over the per-run progress topic) defaults to
  // returning the queued snapshot immediately, so this agent-facing policy
  // lives on the MCP transport, never on the shared IPC handler.
  if (spec.domain === "runs" && spec.action === "create" && payload["waitMs"] === undefined) {
    payload["waitMs"] = RUN_WAIT_DEFAULT_MS
  }
  // MCP default: `runs_overview` returns a few marks per workflow, not the
  // renderer's 30: every mark carries a failure message, so a large workspace
  // would otherwise push megabytes into an agent's context. Pace (flaky,
  // flips, failingSince) is computed on the full history either way.
  if (spec.domain === "runs" && spec.action === "overview" && payload["runsPerWorkflow"] === undefined) {
    payload["runsPerWorkflow"] = MCP_OVERVIEW_RUNS_PER_WORKFLOW
  }
  // MCP default: `workflows_get` returns the bounded outline. The handler (and
  // therefore the renderer) defaults to the whole graph, which on a large
  // workflow is past an agent client's output limit. `nodeIds` alone still
  // implies the nodes view, so it is left for the handler to resolve.
  if (spec.domain === "workflows" && spec.action === "get" && payload["view"] === undefined && payload["nodeIds"] === undefined) {
    payload["view"] = "outline"
  }

  let layoutPending = false
  let result
  try {
    result = await guardedCall(session, router, spec, payload, agent, (agentBranch) =>
      router.dispatch(
        { domain: spec.domain, action: spec.action, payload },
        {
          redactSecrets: true,
          agent,
          ...(agentBranch !== undefined ? { agentBranch } : {}),
          layoutPending: () => {
            layoutPending = true
          },
          ...(signal !== undefined ? { signal } : {}),
        },
      ),
      signal,
    )
  } catch (error) {
    // A cancelled wait is client-side cancellation (disconnect, explicit cancel,
    // host teardown): the run keeps going, only the observation stops. Re-throw
    // so the SDK drops the response instead of sending an error for a gone client.
    // Never confuse this with runs_cancel, which stops the run itself.
    if (error instanceof Error && error.name === "AbortError") throw error
    // dispatch re-throws genuine internal bugs (HTTP-500 equivalent). Surface a
    // generic error to the client rather than leaking internals over the wire.
    return { content: [{ type: "text", text: "internal error" }], isError: true }
  }

  if (result.ok) {
    // The write landed, so tell the renderer something in this domain moved.
    // Only `WorkflowRepository` broadcasts its own changes, and only the tool
    // whitelist knows an action is a write — so this is the one place that can
    // announce an agent's write to any other repository. See
    // `AGENT_WRITE_CHANNEL`. Emitted before the response is shaped: a
    // projection or diagnosis failure must not swallow a change that is
    // already durable.
    if (spec.intent === "write") {
      const workspaceId = writtenWorkspaceId(spec, payload, result.data)
      router.notifyAgentWrite({
        domain: spec.domain,
        action: spec.action,
        ...(typeof workspaceId === "string" ? { workspaceId } : {}),
      })
    }
    if (spec.resultProjection === "workflowWrite") {
      const projected = projectWorkflowWrite(spec, payload, result.data, layoutPending)
      if (projected === undefined) {
        return { content: [{ type: "text", text: "internal error" }], isError: true }
      }
      const response = {
        result: projected,
        diagnosis: await diagnoseWritten(router, result.data, payload),
      }
      return {
        content: [{ type: "text", text: encodeMcpResult(response) }],
        structuredContent: response,
      }
    }
    const { data, image } = withoutImage(spec, projectResult(spec, result.data, payload))
    const text = encodeMcpResult(data)
    if (spec.domain === "workflows" && spec.action === "get" && payload["view"] === "full" && Buffer.byteLength(text) > WORKFLOW_FULL_VIEW_MAX_BYTES) {
      const error = projectMcpError(
        "validation",
        `The full view of this workflow is ${Buffer.byteLength(text)} bytes, over the ${WORKFLOW_FULL_VIEW_MAX_BYTES}-byte limit. `
          + 'Use view: "outline" for node ids, types and edges, then view: "nodes" with nodeIds for the configs you need.',
        undefined,
      )
      return { content: [{ type: "text", text: encodeMcpResult({ error }) }], isError: true }
    }
    return {
      content: [{ type: "text", text }, ...(image !== undefined ? [{ type: "image" as const, data: image.base64, mimeType: image.mime }] : [])],
      structuredContent: { result: data },
    }
  }
  const error = projectMcpError(result.error.code, result.error.message, result.error.details)
  return {
    content: [{ type: "text", text: encodeMcpResult({ error }) }],
    isError: true,
  }
}

/**
 * The workspace a write touched: the one the call named, or, for a new
 * workspace, the one it created — which the renderer needs to offer that
 * workspace a repository, since an agent cannot create one itself.
 */
function writtenWorkspaceId(spec: McpToolSpec, payload: Record<string, unknown>, data: unknown): string | undefined {
  const named = payload["workspaceId"]
  if (typeof named === "string") return named
  if (spec.domain !== "workspaces" || spec.action !== "create" || typeof data !== "object" || data === null) return undefined
  const created = (data as { workspaceId?: unknown }).workspaceId
  return typeof created === "string" ? created : undefined
}

/**
 * A tool that returns a picture (`imageResult`) carries it as a `screenshot`
 * field; an agent gets it as MCP image content, which a model sees as an image,
 * rather than as a base64 string it would read as text.
 */
function withoutImage(spec: McpToolSpec, data: unknown): { data: unknown; image?: { mime: string; base64: string } } {
  if (spec.imageResult !== true || typeof data !== "object" || data === null || !("screenshot" in data)) return { data }
  const { screenshot, ...rest } = data
  const image = RunArtifactSchema.safeParse(screenshot)
  return image.success ? { data: rest, image: image.data } : { data: rest }
}

function projectResult(spec: McpToolSpec, data: unknown, payload: Record<string, unknown>): unknown {
  switch (spec.resultProjection) {
    case "run":
      return projectRunToolResult(data, runToolReadOptions(spec, payload))
    case "workflowSearch":
      return projectWorkflowSearchPage(data)
    case "workflowGet":
      return projectWorkflowGet(data)
    case "runHistory":
      return projectRunHistoryPage(data)
    default:
      return data
  }
}

/**
 * The MCP-only options a run projection honours. `runs_get`'s `variables`
 * opt-in is one: the flag changes what the projection carries, not what the
 * shared handler returns, so it is read here from the tool payload — the one
 * place that knows a call came from an agent.
 */
function runToolReadOptions(spec: McpToolSpec, payload: Record<string, unknown>): RunToolReadOptions {
  return spec.domain === "runs" && spec.action === "get" && payload["variables"] === true
    ? { variables: true }
    : {}
}

/**
 * Diagnose the persisted graph once, after a graph write. A failed analysis does
 * not turn a durable write into an error, but it is explicitly unavailable — it
 * must never look like a clean graph.
 */
async function diagnoseWritten(
  router: IpcRouter,
  written: unknown,
  payload: Record<string, unknown>,
) {
  const identity = workflowIdentity(written, payload)
  if (identity === undefined) return unavailableWorkflowDiagnosis()
  try {
    const result = await router.dispatch(
      { domain: "workflows", action: "diagnose", payload: identity },
      { redactSecrets: true },
    )
    if (!result.ok) return unavailableWorkflowDiagnosis()
    const diagnosis = WorkflowDiagnosisSchema.safeParse(result.data)
    return diagnosis.success ? compactWorkflowDiagnosis(diagnosis.data) : unavailableWorkflowDiagnosis()
  } catch {
    return unavailableWorkflowDiagnosis()
  }
}
