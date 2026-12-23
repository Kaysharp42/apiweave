import { z } from "zod"
import { WorkflowNodesViewSchema } from "@shared/zod-schemas"

/**
 * Agent-facing shapes of `workflows_get`'s two partial views. Only agents ask
 * for `outline` and `nodes` (the renderer reads `full`), but the handler keeps
 * them in their stored shape, so trimming happens here, after the router has
 * validated and redacted the result. Two kinds of weight go:
 *
 *  - Empty edge fields. Most edges have no handle, so `"sourceHandle":null,
 *    "targetHandle":null` was about a third of every edge, and edges are most
 *    of an outline. An absent handle means the same as a null one.
 *  - Node `position` in the nodes view. It is canvas layout only. Patches
 *    merge field by field and keep a stored position the patch leaves out
 *    (even when the rest of the node is sent whole, as read here), and
 *    topology changes from an agent are laid out automatically, so no write
 *    needs it. `view: "full"` still carries it.
 *
 * `full` passes through unchanged: it is the stored graph, read as such.
 */

/** Nodes travel as open records, as `full` advertises them: without position they are not the stored node union. */
export const McpWorkflowNodesViewSchema = WorkflowNodesViewSchema.extend({
  nodes: z.array(z.record(z.string(), z.unknown())),
})

const EDGE_OPTIONAL_KEYS = ["sourceHandle", "targetHandle", "label"]

type JsonRecord = Record<string, unknown>

export function projectWorkflowGet(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value["edges"])) return value
  if (value["view"] === "outline") return { ...value, edges: value["edges"].map(compactEdge) }
  if (value["view"] !== "nodes" || !Array.isArray(value["nodes"])) return value
  return {
    ...value,
    nodes: value["nodes"].map((node) => (isRecord(node) ? withoutKeys(node, ["position"]) : node)),
    edges: value["edges"].map(compactEdge),
  }
}

function compactEdge(edge: unknown): unknown {
  if (!isRecord(edge)) return edge
  return withoutKeys(edge, EDGE_OPTIONAL_KEYS.filter((key) => edge[key] === null || edge[key] === undefined))
}

function withoutKeys(record: JsonRecord, keys: readonly string[]): JsonRecord {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)))
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
