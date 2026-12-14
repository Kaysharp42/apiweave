/**
 * A workflow's synthetic Start and End: the boundaries every parsed graph
 * carries, and the only nodes that are never a palette request.
 *
 * This is deliberately a blacklist, not a `type === "http-request"` check: a
 * template written without a `type` is still a request the palette can drop,
 * and dropping it from the imported-template list would lose it. Only the two
 * boundaries are excluded.
 *
 * Takes `unknown` so the same predicate serves typed nodes, `ImportedNode`
 * unions and the raw JSON a stored template is.
 */
export function isWorkflowBoundaryNode(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const type = (value as { readonly type?: unknown }).type
  return type === "start" || type === "end"
}
