import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import HTTPRequestNode from "./HTTPRequestNode";
import useCanvasStore from "../../stores/CanvasStore";
import type { HTTPRequestNodeData } from "../../types";

const patch = vi.fn();
vi.mock("../../hooks/useNodeConfigPatch", () => ({
  useNodeConfigPatch: () => patch,
}));
vi.mock("../../contexts/WorkflowContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../contexts/WorkflowContext")>()),
  useWorkflow: () => ({ availableVariables: {} }),
}));

function renderNode(data: HTTPRequestNodeData) {
  return render(
    <ReactFlowProvider>
      <HTTPRequestNode id="http-1" data={data} />
    </ReactFlowProvider>,
  );
}

function expand() {
  fireEvent.click(screen.getByTitle("Expand"));
}

describe("HTTPRequestNode", () => {
  beforeEach(() => {
    patch.mockReset();
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  it("names the method in words, with no method colour anywhere", () => {
    const { container } = renderNode({
      config: { method: "DELETE", url: "https://api.test/cart/1" },
    });
    expect(screen.getByText("DELETE")).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/\b(?:text|bg|border)-method-/);

    expand();
    const select = screen.getByRole("combobox", { name: "HTTP method" });
    expect(select.className).not.toMatch(/method-/);
    fireEvent.change(select, { target: { value: "PATCH" } });
    expect(patch).toHaveBeenCalledWith("method", "PATCH");
    expect(container.innerHTML).not.toMatch(/\b(?:text|bg|border)-method-/);
  });

  it("sets the status code as a figure and a transport failure as words", () => {
    const { rerender } = renderNode({
      config: { method: "GET", url: "https://api.test" },
      executionStatus: "error",
      executionResult: { statusCode: 502, responseTimeMs: 120 },
    });
    const code = screen
      .getAllByText("502")
      .find((el) => el.className.includes("font-semibold"));
    expect(code?.className).toContain("font-sans");
    expect(code?.className).toContain("tabular-nums");
    expect(screen.getByText("Bad Gateway")).toBeTruthy();

    rerender(
      <ReactFlowProvider>
        <HTTPRequestNode
          id="http-1"
          data={{
            config: { method: "GET", url: "https://api.test" },
            executionStatus: "error",
            executionResult: { error: "ECONNREFUSED" },
          }}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("failed").className).toContain("font-mono");
    expect(screen.getAllByText("ECONNREFUSED").length).toBeGreaterThan(0);
  });

  it("shows branch and attempt counts as neutral chips", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      branchCount: 3,
      executionResult: {
        statusCode: 200,
        attempts: [
          { duration: 40, statusCode: 503 },
          { duration: 35, statusCode: 200 },
        ],
      },
    });
    const branches = screen.getByTitle("3 parallel branches");
    const attempts = screen.getByTitle("Sent 2 times");
    for (const chip of [branches, attempts]) {
      expect(chip.className).toContain("rounded-node-chip");
      expect(chip.className).toContain("text-text-secondary");
    }
  });

  it("names each extractor's delete button and patches the extractors", () => {
    renderNode({
      config: {
        method: "POST",
        url: "https://api.test/login",
        extractors: { token: "response.body.token", userId: "body.id" },
      },
    });
    expand();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete extractor userId" }),
    );
    expect(patch).toHaveBeenCalledWith("extractors", {
      token: "response.body.token",
    });
    expect(
      screen.getByRole("button", { name: "Delete extractor token" }),
    ).toBeTruthy();
  });

  it("opens the schema warning on click and closes it on Escape and outside click", () => {
    const { container } = renderNode({
      config: { method: "GET", url: "https://api.test" },
      schemaRefreshWarning: {
        text: "Response schema changed",
        sourceUrl: "https://api.test/openapi.json",
      },
    });
    const trigger = screen.getByRole("button", {
      name: "Show Swagger warning details",
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Keyboard focus opens it (as hover does); Escape returns focus here.
    act(() => trigger.focus());
    const popover = screen.getByRole("dialog", {
      name: "Swagger warning details",
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(popover.className).toContain("bg-surface-float");
    // Portalled: the node card clips its overflow, so the popover lives outside it.
    expect(container.contains(popover)).toBe(false);
    expect(popover.className).not.toMatch(/aw-primary|border-\(--aw-status/);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Click toggles while focus stays on the trigger.
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("marks a failed response with an error line, not only a tinted box", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      executionStatus: "error",
      executionResult: { statusCode: 502, body: { message: "upstream" } },
    });
    expand();
    expect(screen.getByText("HTTP 502")).toBeTruthy();
    const body = screen.getByRole("textbox", { name: "Response body" });
    expect(body.parentElement?.className).toContain("inset-ring-status-error");
  });
});
