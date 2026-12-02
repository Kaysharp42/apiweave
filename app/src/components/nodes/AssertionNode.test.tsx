import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import AssertionNode from "./AssertionNode";
import useCanvasStore from "../../stores/CanvasStore";
import type { AssertionNodeData } from "../../types";

const patch = vi.fn();
vi.mock("../../hooks/useNodeConfigPatch", () => ({
  useNodeConfigPatch: () => patch,
}));

const ASSERTIONS: NonNullable<AssertionNodeData["config"]>["assertions"] = [
  { source: "prev", path: "body.id", operator: "equals", expectedValue: "7" },
  { source: "headers", path: "X-Trace", operator: "exists", expectedValue: "" },
];

function renderNode(data: AssertionNodeData) {
  return render(
    <ReactFlowProvider>
      <AssertionNode id="assert-1" data={data} />
    </ReactFlowProvider>,
  );
}

function expand() {
  fireEvent.click(screen.getByTitle("Expand"));
}

describe("AssertionNode", () => {
  beforeEach(() => {
    patch.mockReset();
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  it("shows no outcome chip before a run and a toned ratio after one", () => {
    const { container, rerender } = renderNode({
      config: { assertions: ASSERTIONS },
    });
    expect(
      container.querySelector(".rounded-node-chip:not(.aw-socket-label)"),
    ).toBeNull();

    rerender(
      <ReactFlowProvider>
        <AssertionNode
          id="assert-1"
          data={{
            config: { assertions: ASSERTIONS },
            executionStatus: "error",
            assertionStats: {
              passedCount: 1,
              failedCount: 1,
              totalCount: 2,
              passed: [{ index: 0 }],
              failed: [{ index: 1, message: "header missing" }],
            },
          }}
        />
      </ReactFlowProvider>,
    );
    // The metrics row also prints `1/2`; the chip is the toned one.
    const chips = screen
      .getAllByText("1/2")
      .filter((el) => el.className.includes("rounded-node-chip"));
    expect(chips).toHaveLength(1);
    expect(chips[0]!.className).toContain("text-status-error");
  });

  it("names both branch sockets so they read on hover and to a screen reader", () => {
    renderNode({});
    expect(screen.getByText("Pass").className).toContain("aw-socket-label");
    expect(screen.getByText("Fail").className).toContain("aw-socket-label");
  });

  it("reports an invalid node with an error line, collapsed and expanded", () => {
    renderNode({ invalid: true, config: { assertions: ASSERTIONS } });
    expect(screen.getByText("Fix the highlighted assertion")).toBeTruthy();
    expand();
    expect(screen.getByText("Fix the highlighted assertion")).toBeTruthy();
  });

  it("shows no invalid line on a valid node", () => {
    renderNode({ config: { assertions: ASSERTIONS } });
    expect(screen.queryByText("Fix the highlighted assertion")).toBeNull();
  });

  it("names each row's edit and delete buttons by position, and deletes the right row", () => {
    renderNode({ config: { assertions: ASSERTIONS } });
    expand();
    expect(
      screen.getByRole("button", { name: "Edit assertion 1" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Edit assertion 2" }),
    ).toBeTruthy();
    const del = screen.getByRole("button", { name: "Delete assertion 2" });
    expect(del.className).toContain("nodrag");
    fireEvent.click(del);
    expect(patch).toHaveBeenCalledWith("assertions", [ASSERTIONS[0]]);
  });

  it("shows each row's outcome and the failure message after a run", () => {
    renderNode({
      config: { assertions: ASSERTIONS },
      executionStatus: "error",
      assertionStats: {
        passedCount: 1,
        failedCount: 1,
        totalCount: 2,
        passed: [{ index: 0 }],
        failed: [{ index: 1, message: "header missing" }],
      },
    });
    expand();
    expect(screen.getByText("Passed")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("header missing")).toBeTruthy();
  });

  it("labels the name field for the source it reads", () => {
    renderNode({});
    expand();
    const source = screen.getByLabelText("Assert on");
    expect(screen.getByLabelText("Path")).toBeTruthy();
    fireEvent.change(source, { target: { value: "cookies" } });
    expect(screen.getByLabelText("Cookie name")).toBeTruthy();
    fireEvent.change(source, { target: { value: "headers" } });
    expect(screen.getByLabelText("Header name")).toBeTruthy();
    fireEvent.change(source, { target: { value: "variables" } });
    expect(screen.getByLabelText("Variable name")).toBeTruthy();
    fireEvent.change(source, { target: { value: "status" } });
    expect(screen.queryByLabelText("Path")).toBeNull();
  });

  it("validates the add form and appends a valid assertion", () => {
    renderNode({ config: { assertions: [ASSERTIONS[0]!] } });
    expand();
    const add = screen.getByRole("button", { name: "Add assertion" });
    expect(add.className).toContain("nodrag");
    fireEvent.click(add);
    expect(screen.getByText("Path is required")).toBeTruthy();
    expect(screen.getByText("Expected value required")).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Path"), {
      target: { value: " body.ok " },
    });
    fireEvent.change(screen.getByLabelText("Expected value"), {
      target: { value: "true" },
    });
    fireEvent.click(add);
    expect(patch).toHaveBeenCalledWith("assertions", [
      ASSERTIONS[0],
      {
        source: "prev",
        path: "body.ok",
        operator: "equals",
        expectedValue: "true",
      },
    ]);
  });

  it("edits a row in place and saves it back at its index", () => {
    const onEdit = { ...ASSERTIONS[0]! };
    renderNode({ config: { assertions: ASSERTIONS } });
    expand();
    fireEvent.click(screen.getByRole("button", { name: "Edit assertion 1" }));
    const value = screen.getByLabelText("Assertion expected value");
    fireEvent.change(value, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(patch).toHaveBeenCalledWith("assertions", [
      { ...onEdit, expectedValue: "8" },
      ASSERTIONS[1],
    ]);
  });

  it("ties the editor's validation message to its field", () => {
    renderNode({ config: { assertions: ASSERTIONS } });
    expand();
    fireEvent.click(screen.getByRole("button", { name: "Edit assertion 1" }));
    const path = screen.getByLabelText("Assertion path or name");
    fireEvent.change(path, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(path.getAttribute("aria-invalid")).toBe("true");
    const describedBy = path.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(within(document.body).getByText("Path is required").id).toBe(
      describedBy,
    );
    expect(patch).not.toHaveBeenCalled();
  });
});
