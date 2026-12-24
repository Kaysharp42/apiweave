import type { Node } from "@xyflow/react";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";

/**
 * How a node is painted on the minimap.
 *
 * State only: the map answers "what is happening", never "what kind of node is
 * this". Per-type hues at overview scale put method colours (GET green, DELETE
 * red) on a canvas that has not been run — the same defect the node slabs were
 * cleared of — so kind is left to shape and position here. Frames and notes are
 * the one exception, and they are still neutral: a frame is painted in the
 * theme's own tint at a low alpha so it reads as a box around what is inside
 * it, and a note a little stronger because its mark is small.
 */

const IDLE_FILL = "var(--aw-text-muted)";
const FRAME_FILL = "rgb(var(--aw-tint-rgb) / 0.14)";
const NOTE_FILL = "rgb(var(--aw-tint-rgb) / 0.3)";

export function minimapNodeColor(node: Node<WorkflowCanvasNodeData>): string {
  switch (node.data?.executionStatus) {
    case "running":
      return "var(--aw-status-running)";
    case "success":
      return "var(--aw-status-success)";
    case "error":
      return "var(--aw-status-error)";
    case "warning":
      return "var(--aw-status-warning)";
  }

  // A folded chapter is what the map shows, so it is painted like a step.
  if (node.type === "group" && !node.data?.folded) return FRAME_FILL;
  if (node.type === "note") return NOTE_FILL;
  return IDLE_FILL;
}

/** A failed node keeps its error edge at overview scale; everything else has
 * no outline, so the fill alone carries the state. */
export function minimapNodeStroke(node: Node<WorkflowCanvasNodeData>): string {
  return node.data?.executionStatus === "error"
    ? "var(--aw-status-error)"
    : "transparent";
}
