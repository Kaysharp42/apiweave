import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";
import { minimapNodeColor, minimapNodeStroke } from "./minimapPaint";

function node(
  overrides: Partial<Node<WorkflowCanvasNodeData>> = {},
): Node<WorkflowCanvasNodeData> {
  return { id: "n", position: { x: 0, y: 0 }, data: {}, ...overrides };
}

describe("minimapNodeColor", () => {
  it("paints each run state from its own status token", () => {
    expect(
      minimapNodeColor(node({ data: { executionStatus: "running" } })),
    ).toBe("var(--aw-status-running)");
    expect(
      minimapNodeColor(node({ data: { executionStatus: "success" } })),
    ).toBe("var(--aw-status-success)");
    expect(
      minimapNodeColor(node({ data: { executionStatus: "error" } })),
    ).toBe("var(--aw-status-error)");
    expect(
      minimapNodeColor(node({ data: { executionStatus: "warning" } })),
    ).toBe("var(--aw-status-warning)");
  });

  it("leaves every other node neutral, whatever its kind", () => {
    // Idle, skipped and a finished-but-unmapped status all settle to muted ink:
    // kind is not a colour on the map any more.
    for (const type of ["http-request", "assertion", "delay", "start", "end"]) {
      expect(minimapNodeColor(node({ type }))).toBe("var(--aw-text-muted)");
    }
    expect(
      minimapNodeColor(node({ data: { executionStatus: "skipped" } })),
    ).toBe("var(--aw-text-muted)");
  });

  it("marks a frame as a faint tint and a note a little stronger", () => {
    expect(minimapNodeColor(node({ type: "group" }))).toBe(
      "rgb(var(--aw-tint-rgb) / 0.14)",
    );
    expect(minimapNodeColor(node({ type: "note" }))).toBe(
      "rgb(var(--aw-tint-rgb) / 0.3)",
    );
  });
});

describe("minimapNodeStroke", () => {
  it("outlines a failed node in the error token", () => {
    expect(
      minimapNodeStroke(node({ data: { executionStatus: "error" } })),
    ).toBe("var(--aw-status-error)");
  });

  it("leaves every other node without an outline", () => {
    for (const status of ["running", "success", "warning", "skipped", "idle"]) {
      expect(minimapNodeStroke(node({ data: { executionStatus: status } }))).toBe(
        "transparent",
      );
    }
    expect(minimapNodeStroke(node({ type: "group" }))).toBe("transparent");
  });
});
