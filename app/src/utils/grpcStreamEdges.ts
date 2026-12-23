import type { CanvasEdge } from "../types/CanvasEdge";
import type { GrpcCallType } from "../types/GrpcCallType";
import { hasDuplicateConnection } from "./canvasConnections";

/**
 * Rewrite a gRPC node's outgoing edges when its call type changes, so the
 * canvas draws the branch the runner will actually follow.
 *
 * The handle *is* the branch: a server-streaming node's run takes `ready` after
 * the call is accepted and `complete` after the stream closes, and ignores any
 * other handle. But ReactFlow attaches an edge with no handle to the node's
 * first source socket, so an edge left on `null` looks connected while the run
 * skips it — and an edge left on `ready`/`complete` after switching back to
 * unary is not drawn at all while the run still follows it. Becoming
 * server-streaming, an unnamed edge keeps the path it described: it runs as
 * soon as the call is accepted, so it becomes `ready`. Becoming unary, both
 * named handles become unnamed again, because that node has one unnamed output.
 *
 * Edge ids are deliberately untouched: they are opaque identity (run state and
 * revisions key on them), not a second encoding of the handle.
 *
 * Rewriting can fold two edges into one connection: `ready` and `complete` to
 * the same target both become unnamed, and an unnamed edge becomes `ready`
 * beside an existing `ready` edge to that target. A graph write refuses two
 * edges with the same connection (they would run the target twice), so a
 * rewritten edge that lands on a connection the node already has is dropped.
 * An edge this rewrite did not touch is always kept, and so is the first
 * rewritten edge for a connection, so the branch survives under an id it
 * already had.
 *
 * Returns `edges` itself when nothing changed, so a save that only edited an
 * address or a header does not touch canvas state.
 */
export function reconcileGrpcStreamEdges(
  edges: CanvasEdge[],
  nodeId: string,
  callType: GrpcCallType,
): CanvasEdge[] {
  const rewritten = new Map<CanvasEdge, CanvasEdge>();
  for (const edge of edges) {
    if (edge.source !== nodeId) continue;
    const replacement = rewriteStreamHandle(edge, callType);
    if (replacement !== undefined) rewritten.set(edge, replacement);
  }
  if (rewritten.size === 0) return edges;

  const kept = edges.filter((edge) => !rewritten.has(edge));
  const next: CanvasEdge[] = [];
  for (const edge of edges) {
    const replacement = rewritten.get(edge);
    if (replacement === undefined) {
      next.push(edge);
    } else if (!hasDuplicateConnection(kept, replacement)) {
      kept.push(replacement);
      next.push(replacement);
    }
  }
  return next;
}

/**
 * The edge a node's outgoing `edge` becomes under `callType`, or `undefined`
 * when its handle already names a branch that call type follows.
 */
function rewriteStreamHandle(
  edge: CanvasEdge,
  callType: GrpcCallType,
): CanvasEdge | undefined {
  const handle = edge.sourceHandle ?? null;
  if (callType === "server-streaming") {
    // "" is how the analyzer spells "no handle"; ReactFlow's own edges use null.
    const unnamed = handle === null || handle === "";
    return unnamed ? { ...edge, sourceHandle: "ready" } : undefined;
  }
  const named = handle === "ready" || handle === "complete";
  return named ? { ...edge, sourceHandle: null } : undefined;
}

/**
 * The call type a canvas node is configured with. A missing `callType` is
 * `unary` everywhere else — the config panel's default, the node's own single
 * output and the analyzer all read it that way — so an older node whose config
 * predates the field is not treated as a third shape.
 */
export function grpcCallType(
  config: Record<string, unknown> | undefined,
): GrpcCallType {
  return config?.["callType"] === "server-streaming"
    ? "server-streaming"
    : "unary";
}
