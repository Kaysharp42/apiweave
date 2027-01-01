import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type Edge } from "@xyflow/react";
import HTTPRequestNode from "./HTTPRequestNode";
import useCanvasStore from "../../stores/CanvasStore";
import type { HTTPRequestNodeData } from "../../types";

const patch = vi.fn();
const useWorkflowSpy = vi.hoisted(() => vi.fn(() => ({ availableVariables: {} })));
vi.mock("../../hooks/useNodeConfigPatch", () => ({
  useNodeConfigPatch: () => patch,
}));
vi.mock("../../contexts/WorkflowContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../contexts/WorkflowContext")>()),
  useWorkflow: useWorkflowSpy,
}));

function renderNode(data: HTTPRequestNodeData, edges: Edge[] = []) {
  return render(
    <ReactFlowProvider
      initialNodes={[
        { id: "http-1", position: { x: 0, y: 0 }, data: {} },
        { id: "a", position: { x: 0, y: 0 }, data: {} },
        { id: "b", position: { x: 0, y: 0 }, data: {} },
        { id: "c", position: { x: 0, y: 0 }, data: {} },
      ]}
      initialEdges={edges}
    >
      <HTTPRequestNode id="http-1" data={data} />
    </ReactFlowProvider>,
  );
}

function expand() {
  fireEvent.click(screen.getByTitle("Show settings here"));
}

describe("HTTPRequestNode", () => {
  beforeEach(() => {
    patch.mockReset();
    useWorkflowSpy.mockClear();
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  it("does not subscribe to workflow variables until expanded", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
    });
    expect(useWorkflowSpy).not.toHaveBeenCalled();

    expand();
    expect(useWorkflowSpy).toHaveBeenCalled();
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
    renderNode(
      {
        config: { method: "GET", url: "https://api.test" },
        executionResult: {
          statusCode: 200,
          attempts: [
            { duration: 40, statusCode: 503 },
            { duration: 35, statusCode: 200 },
          ],
        },
      },
      [
        { id: "e1", source: "http-1", target: "a" },
        { id: "e2", source: "http-1", target: "b" },
        { id: "e3", source: "http-1", target: "c" },
      ],
    );
    const branches = screen.getByTitle("3 parallel branches");
    const attempts = screen.getByTitle("Sent 2 times");
    for (const chip of [branches, attempts]) {
      expect(chip.className).toContain("rounded-node-chip");
      expect(chip.className).toContain("text-text-secondary");
    }
  });

  it("renders no branch chip for zero or one outgoing edge", () => {
    const oneEdge: Edge[] = [{ id: "e1", source: "http-1", target: "a" }];
    for (const edges of [[], oneEdge]) {
      const { container, unmount } = renderNode(
        { config: { method: "GET", url: "https://api.test" } },
        edges,
      );
      // `0 && ...` renders a literal 0 in React; the branch chip needs a count
      // above one.
      expect(container.textContent).not.toContain("HTTP request0");
      expect(screen.queryByTitle(/parallel branches/)).toBeNull();
      unmount();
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

  it("tells the user to write {name} in the URL, matching the runner's substitution", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test/users/{id}" },
    });
    expand();
    // The executor replaces `{key}` with the row's value; a `:key` hint left
    // the URL untouched.
    expect(screen.getByText("(Use {name} in URL)")).toBeTruthy();
    expect(screen.queryByText("(Use :varName in URL)")).toBeNull();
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
    // Icon-only on the canvas, so it always fits the header row (a hidden
    // chip that is a button would be an invisible tab stop). The name lives in
    // the label and, for the pointer, the title.
    expect(trigger.textContent).toBe("");
    expect(trigger.getAttribute("title")).toBe("Check the API");
    expect(trigger.className).toContain("text-status-warning");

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

  it("closes from the popover's source link without reopening when focus returns", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      schemaRefreshWarning: {
        text: "Response schema changed",
        sourceUrl: "https://api.test/openapi.json",
      },
    });
    const trigger = screen.getByRole("button", {
      name: "Show Swagger warning details",
    });
    act(() => trigger.focus());
    const sourceLink = screen.getByRole("link", {
      name: "https://api.test/openapi.json",
    });
    act(() => sourceLink.focus());

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Escape's focus return was the only focus the guard skipped: tabbing back
    // in still opens the popover.
    act(() => trigger.blur());
    act(() => trigger.focus());
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("does not pull focus from a field elsewhere when Escape closes a hovered popover", () => {
    const { container } = renderNode({
      config: { method: "GET", url: "https://api.test" },
      schemaRefreshWarning: { text: "Response schema changed" },
    });
    const elsewhere = document.createElement("input");
    document.body.appendChild(elsewhere);
    act(() => elsewhere.focus());
    const trigger = screen.getByRole("button", {
      name: "Show Swagger warning details",
    });
    fireEvent.mouseEnter(trigger.parentElement ?? container);
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);

    // Nothing was left armed: the next focus on the trigger opens it.
    act(() => trigger.focus());
    expect(screen.getByRole("dialog")).toBeTruthy();
    elsewhere.remove();
  });

  it("shows no duration for a request that failed before it was sent", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      executionStatus: "error",
      executionResult: { error: "Failed to build request body", duration: 0 },
    });
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("keeps the status in the result line and shows only the measurements it has", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      executionStatus: "success",
      executionResult: {
        statusCode: 200,
        responseTimeMs: 120,
        responseSizeBytes: 512,
      },
    });
    expect(screen.getByText("OK")).toBeTruthy();
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    // "200 OK" already carries the code; the row is duration and size only.
    expect(metrics.textContent).not.toContain("200");
    expect(metrics.textContent).toContain("120ms");
    expect(metrics.textContent).toContain("512 B");
  });

  it("renders no metrics row rather than a row of dashes", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      executionStatus: "success",
      executionResult: { statusCode: 204 },
    });
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("stores a long URL whole: it breaks only when it does not fit its row", () => {
    renderNode({
      config: {
        method: "POST",
        url: "https://api.shop.dev/v2/auth/login",
      },
    });
    expand();
    const field = screen.getByLabelText("Request URL");
    // `wrap-break-word` is `overflow-wrap: break-word`: a URL that fits stays
    // on one line, and one that does not breaks instead of hiding its tail.
    // `field-sizing-content` grows the field to the wrapped lines, so the tail
    // is not hidden below the two-row height either.
    expect(field.className).toContain("wrap-break-word");
    expect(field.className).toContain("field-sizing-content");
    expect(field.className).not.toContain("break-normal");
    // Capped: past about seven lines the field scrolls instead of growing the
    // node without bound.
    expect(field.className).toContain("max-h-30");
    expect(field.className).toContain("w-full");
    expect(field.getAttribute("title")).toBe(
      "https://api.shop.dev/v2/auth/login",
    );
    // The method select and the URL no longer share a flex row: at half width
    // the URL wrapped inside `login`.
    expect(field.parentElement?.className).toContain("space-y-1");
  });

  it("opens the schema warning on hover and leaves it open on the click that follows", () => {
    renderNode({
      config: { method: "GET", url: "https://api.test" },
      schemaRefreshWarning: { text: "Response schema changed" },
    });
    const trigger = screen.getByRole("button", {
      name: "Show Swagger warning details",
    });

    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // The pointer opened it before the click; the click must not close it.
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();

    // Without another hover, the next click toggles it closed.
    fireEvent.click(trigger);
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

describe("HTTPRequestNode extractor warning", () => {
  const miss = (variableName: string) => ({
    producerNodeId: "http-1",
    variableName,
    path: `response.body.${variableName}`,
    matched: false,
    observedType: null,
  });

  it("puts a short chip first that names the variables, and none on a failed step", () => {
    const { container, unmount } = renderNode({
      executionStatus: "success",
      executionResult: {
        attempts: [{ statusCode: 500, duration: 1 }, { statusCode: 200, duration: 1 }],
        extractorOutcomes: [miss("accessToken"), miss("userId")],
      },
    });
    const first = container.querySelector("[data-node-chips] > *")!;
    expect(first.textContent).toBe("No value for accessToken, userId");
    expect(first.getAttribute("title")).toBe("No value for accessToken, userId");
    expect(screen.getByText("No value")).toBeTruthy();
    unmount();

    renderNode({ executionStatus: "error", executionResult: { extractorOutcomes: [miss("token")] } });
    expect(screen.queryByText("No value")).toBeNull();
  });
});
