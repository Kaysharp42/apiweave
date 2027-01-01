import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type Edge } from "@xyflow/react";
import MergeNode from "./MergeNode";
import useCanvasStore from "../../stores/CanvasStore";
import type { MergeNodeData } from "../../types";

function mount(data: MergeNodeData, edges: Edge[] = []) {
  if (edges.length === 0) {
    return render(
      <ReactFlowProvider>
        <MergeNode id="merge-1" data={data} />
      </ReactFlowProvider>,
    );
  }
  return render(
    <ReactFlowProvider
      initialNodes={[
        { id: "src-a", position: { x: 0, y: 0 }, data: {} },
        { id: "src-b", position: { x: 0, y: 0 }, data: {} },
        { id: "merge-1", position: { x: 0, y: 0 }, data: {} },
      ]}
      initialEdges={edges}
    >
      <MergeNode id="merge-1" data={data} />
    </ReactFlowProvider>,
  );
}

const TWO_INCOMING: Edge[] = [
  { id: "e1", source: "src-a", target: "merge-1" },
  { id: "e2", source: "src-b", target: "merge-1" },
];

function expand() {
  fireEvent.click(screen.getByTitle("Show settings here"));
}

describe("MergeNode", () => {
  beforeEach(() => {
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  it("sets the strategy sentence as prose", () => {
    mount({ config: { mergeStrategy: "all" } });

    const sentence = screen.getByText("Waits for all branches");
    expect(sentence.className).toContain("font-sans");
    expect(sentence.className).toContain("text-text-secondary");
    expect(sentence.className).not.toContain("font-mono");
  });

  it("opens the merged-branches box only when something merged", () => {
    // A failed merge has a result (its warning) but no count. The box must not
    // announce "Merged branches" over an empty outcome.
    const { rerender } = mount({
      executionStatus: "error",
      executionResult: { warning: "No branch completed" },
    });
    expand();
    expect(screen.queryByText("Merged branches")).toBeNull();
    // The reason the merge failed is still reported; only the empty outcome
    // box is gone.
    expect(screen.getByText("No branch completed")).toBeInTheDocument();

    rerender(
      <ReactFlowProvider>
        <MergeNode
          id="merge-1"
          data={{ executionStatus: "success", executionResult: { branchCount: 2 } }}
        />
      </ReactFlowProvider>,
    );

    // The node stays expanded across the rerender.
    expect(screen.getByText("Merged branches")).toBeInTheDocument();
  });

  it("reports a failed merge as failed, not as its strategy sentence", () => {
    // The runner's result carries the reason beside the merge fields.
    const result = { mergeStrategy: "first", error: "No branch completed" };
    const { rerender } = mount({
      config: { mergeStrategy: "first" },
      executionStatus: "error",
      executionResult: result,
    });

    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByText("No branch completed")).toBeInTheDocument();
    expect(screen.queryByText("Continues when the first completes")).toBeNull();

    // No reason given: it still says it failed.
    rerender(
      <ReactFlowProvider>
        <MergeNode
          id="merge-1"
          data={{ config: { mergeStrategy: "first" }, executionStatus: "error" }}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.queryByText("Continues when the first completes")).toBeNull();
  });

  it("states the incoming count once and the merged count once", () => {
    const { container } = mount(
      {
        executionStatus: "success",
        executionResult: { branchCount: 2 },
      },
      TWO_INCOMING,
    );

    // The header chip is the configuration fact: how many inputs it expects.
    expect(screen.getByTitle("Merging 2 branches")).toBeInTheDocument();
    expect(
      container.querySelector("[data-node-chips]")?.textContent,
    ).toContain("2");
    // The run strip is the outcome: what it actually merged.
    expect(screen.getByText("merged")).toBeInTheDocument();
    expect(screen.getByText("2 branches")).toBeInTheDocument();
    // The metrics row used to repeat the merged count, and its only other cell
    // was a permanent em dash. There is no metrics row left to repeat it.
    expect(
      screen.queryByRole("group", { name: "Node metrics" }),
    ).toBeNull();
  });

  it("lists both incoming branches before a run", () => {
    mount({}, TWO_INCOMING);
    expand();

    expect(screen.getByText("src-a")).toBeInTheDocument();
    expect(screen.getByText("src-b")).toBeInTheDocument();
    expect(screen.getByText("prev[0]")).toBeInTheDocument();
    expect(screen.getByText("prev[1]")).toBeInTheDocument();
  });
});
