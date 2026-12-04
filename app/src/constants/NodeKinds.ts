/**
 * How every node kind is named to the user.
 *
 * One list, read by the palette, the command palette, the node editor's title,
 * the canvas node titles and the move warnings. Sentence case throughout, with
 * a protocol keeping its own casing: SSE, gRPC, HTTP, WebSocket.
 *
 * A surface that deliberately names an *action* rather than the kind keeps its
 * own phrase: the palette's "GET request" / "POST request" rows (one per HTTP
 * method) and its browser rows ("Open a page", "Click", …) are actions, not
 * kind names.
 */
export const NODE_KIND_NAMES = {
  "http-request": "HTTP request",
  sse: "SSE stream",
  websocket: "WebSocket",
  grpc: "gRPC call",
  browser: "Browser step",
  assertion: "Assertion",
  delay: "Delay",
  merge: "Merge",
  start: "Start",
  end: "End",
  workflow: "Call workflow",
  note: "Note",
  group: "Frame",
} as const;

/** A node kind's display name, or "Node" for a type with no name. */
export function nodeKindName(type: string): string {
  return (NODE_KIND_NAMES as Readonly<Record<string, string>>)[type] ?? "Node";
}
