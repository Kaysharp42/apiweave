import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ReactFlowProvider, type Node } from "@xyflow/react";
import type { WorkflowCanvasNodeData } from "../../types/WorkflowCanvasNodeData";
import { RunMiniMap } from "../RunMiniMap";
import {
  minimapNodeColor,
  minimapNodeStroke,
} from "../../utils/minimapPaint";

function node(
  overrides: Partial<Node<WorkflowCanvasNodeData>> = {},
): Node<WorkflowCanvasNodeData> {
  return {
    id: "n",
    position: { x: 0, y: 0 },
    width: 180,
    height: 80,
    data: {},
    ...overrides,
  };
}

function mount(nodes: Node<WorkflowCanvasNodeData>[]) {
  return render(
    <ReactFlowProvider>
      <RunMiniMap
        nodes={nodes}
        frozen={false}
        paint={{ nodeColor: minimapNodeColor, nodeStrokeColor: minimapNodeStroke }}
        style={{ width: 160, height: 100 }}
      />
    </ReactFlowProvider>,
  );
}

describe("RunMiniMap paint", () => {
  it("paints a node through inline style, never a presentation attribute", () => {
    // ReactFlow's stylesheet sets `fill` on `.react-flow__minimap-node`, so the
    // attribute form these used to be written in never painted. The bug was
    // invisible: every minimap node computed the same grey, whatever the run
    // was doing.
    const { container } = mount([
      node({ id: "failed", data: { executionStatus: "error" } }),
    ]);

    const rect = container.querySelector(".react-flow__minimap-node");
    expect(rect).not.toBeNull();
    expect(rect?.getAttribute("fill")).toBeNull();
    expect((rect as SVGRectElement).style.fill).toBe("var(--aw-status-error)");
    expect((rect as SVGRectElement).style.stroke).toBe(
      "var(--aw-status-error)",
    );
  });

  it("leaves the mask to the stylesheet", () => {
    // The mask's colour is one rule in index.css; the component writing the
    // same value as an attribute only ever duplicated it (and lost to CSS).
    const { container } = mount([node()]);

    const mask = container.querySelector(".react-flow__minimap-mask");
    expect(mask?.getAttribute("fill")).toBeNull();
  });
});
