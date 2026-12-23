import { describe, expect, it } from "vitest";
import { NODE_KIND_NAMES, nodeKindName } from "./NodeKinds";

describe("node kind names", () => {
  it("names every kind in sentence case, keeping protocol casing", () => {
    expect(NODE_KIND_NAMES).toMatchObject({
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
    });
  });

  it("falls back to Node for a type it does not name", () => {
    expect(nodeKindName("custom-type")).toBe("Node");
  });
});
