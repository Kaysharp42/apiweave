import { createElement } from "react";
import { render } from "@testing-library/react";
import { Position, ReactFlowProvider, getBezierPath } from "@xyflow/react";
import { describe, it, expect } from "vitest";
import CustomEdge, {
  baseEdgeStroke,
  effectiveEdgeStatus,
  presentationFor,
} from "./CustomEdge";
import type { NodeStatus } from "../types/NodeStatus";

/**
 * The edge state table (plan §5.2). An edge takes its state from the node it
 * leaves, so these are the only five appearances an edge can have.
 */
describe("edge presentation by source status", () => {
  it("draws an idle edge as a hairline with no colour on it", () => {
    const idle = presentationFor("idle");
    expect(idle.strokeWidth).toBe(1);
    expect(idle.stroke).toBe("var(--aw-edge-idle)");
    expect(idle.phase).toBe("resting");
    expect(idle.dash).toBeUndefined();
  });

  it("arms the edge while the source works, and fills it once control leaves", () => {
    // A running node has not handed anything on yet. The stub says the edge is
    // next, not that it has been taken.
    expect(presentationFor("running").phase).toBe("armed");

    // Control has passed through: the fill covers the whole path and stays.
    for (const status of ["success", "error", "warning"] as const) {
      expect(
        presentationFor(status).phase,
        `${status} is a finished traversal — the edge must end up filled`,
      ).toBe("traversed");
    }

    // Nothing ever went down these.
    for (const status of ["idle", "skipped"] as const) {
      expect(presentationFor(status).phase).toBe("resting");
    }
  });

  it("thickens every traversed edge above the idle hairline", () => {
    for (const status of ["running", "success", "error", "warning"] as const) {
      expect(presentationFor(status).strokeWidth).toBeGreaterThan(
        presentationFor("idle").strokeWidth,
      );
    }
  });

  it("dashes a skipped edge and keeps it at hairline weight", () => {
    const skipped = presentationFor("skipped");
    expect(skipped.dash).toBe("2 6");
    expect(skipped.strokeWidth).toBe(1);
  });

  it("colours each state from its own status token", () => {
    expect(presentationFor("running").stroke).toContain("--aw-status-running");
    expect(presentationFor("success").stroke).toContain("--aw-status-success");
    expect(presentationFor("error").stroke).toContain("--aw-status-error");
    expect(presentationFor("warning").stroke).toContain("--aw-status-warning");
  });

  it("softens a traversed success edge rather than leaving it at full strength", () => {
    // A finished canvas should read as calm; only failure stays loud.
    expect(presentationFor("success").stroke).toContain("color-mix");
    expect(presentationFor("error").stroke).not.toContain("color-mix");
  });

  it("takes its colour from run status alone, never from the branch it is", () => {
    // The defect this guards: a `pass` edge was painted `--aw-status-success`
    // at 35% at rest and 55% once traversed. At canvas zoom those are the same
    // green, so opening a workflow nobody had run showed every pass branch
    // already lit. The status table is now the only source of edge colour, so
    // there is no appearance a branch can have before a run reaches it.
    expect(presentationFor("idle").stroke).toBe("var(--aw-edge-idle)");
    expect(presentationFor("idle").stroke).not.toContain("--aw-status");
  });

  it("does not paint an assertion's untaken branch (N2)", () => {
    // A passed assertion follows only its Pass edges, a failed one only its
    // Fail edges; the other socket's edges carried nothing and rest dashed.
    expect(effectiveEdgeStatus("success", "fail")).toBe("skipped");
    expect(effectiveEdgeStatus("error", "pass")).toBe("skipped");
    const untaken = presentationFor(effectiveEdgeStatus("success", "fail"));
    expect(untaken.phase).toBe("resting");
    expect(untaken.dash).toBe("2 6");

    // The taken branch keeps the source's colour: a failed assertion's Fail
    // edge stays red.
    expect(effectiveEdgeStatus("success", "pass")).toBe("success");
    expect(effectiveEdgeStatus("error", "fail")).toBe("error");
    // A running assertion has not chosen yet: both sockets arm.
    expect(effectiveEdgeStatus("running", "fail")).toBe("running");
    expect(effectiveEdgeStatus("running", "pass")).toBe("running");
    // Every other socket (none, stream `ready`/`complete`) takes the source.
    for (const status of ["success", "error", "warning", "running"] as const) {
      expect(effectiveEdgeStatus(status, null)).toBe(status);
      expect(effectiveEdgeStatus(status, "ready")).toBe(status);
    }
  });

  it("marks a selected resting edge in the selection ink, never the accent", () => {
    const idle = presentationFor("idle");
    expect(baseEdgeStroke(idle, false)).toEqual({
      stroke: "var(--aw-edge-idle)",
      strokeWidth: 1,
    });
    expect(baseEdgeStroke(idle, true)).toEqual({
      stroke: "var(--aw-select)",
      strokeWidth: 1.5,
    });
    expect(baseEdgeStroke(idle, true).stroke).not.toContain("--aw-primary");

    // A skipped edge is still resting, so selection marks it too.
    expect(baseEdgeStroke(presentationFor("skipped"), true).stroke).toBe(
      "var(--aw-select)",
    );
  });

  it("leaves a live edge's base to the run, so selection cannot repaint it", () => {
    // Armed and traversed edges paint their colour on the overlay; the base
    // stays the idle hairline. Selecting one must change neither the base nor
    // the overlay, so a run colour always wins.
    for (const status of ["running", "success", "error", "warning"] as const) {
      const presentation = presentationFor(status);
      expect(baseEdgeStroke(presentation, true)).toEqual(
        baseEdgeStroke(presentation, false),
      );
      expect(baseEdgeStroke(presentation, true).stroke).toBe(
        "var(--aw-edge-idle)",
      );
    }
  });

  it("never puts a status the run reached behind an unfilled edge", () => {
    // The guard against the defect this table replaced: an edge that reports a
    // terminal status but leaves the overlay hidden would show the source's
    // colour on the node and nothing on the path leaving it.
    const terminal: NodeStatus[] = ["success", "error", "warning"];
    for (const status of terminal) {
      expect(presentationFor(status).phase).not.toBe("resting");
    }
  });
});

describe("edge path", () => {
  it("is the bezier when nothing provides a row route", () => {
    const ends = {
      sourceX: 900,
      sourceY: 40,
      sourcePosition: Position.Right,
      targetX: 0,
      targetY: 220,
      targetPosition: Position.Left,
    };
    const { container } = render(
      createElement(
        ReactFlowProvider,
        null,
        createElement(
          "svg",
          null,
          createElement(CustomEdge, {
            id: "e",
            source: "a",
            target: "b",
            ...ends,
          }),
        ),
      ),
    );
    expect(
      container.querySelector(".react-flow__edge-path")?.getAttribute("d"),
    ).toBe(getBezierPath(ends)[0]);
  });
});
