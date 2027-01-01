import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import AssertionNode from "./AssertionNode";
import { NodeOutputsProvider } from "../../contexts/NodeOutputsContext";
import { rememberCompared } from "../../utils/comparedConfig";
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

/** The rules the run-result tests evaluate below. */
const OUTCOME_ASSERTIONS: NonNullable<
  AssertionNodeData["config"]
>["assertions"] = [
  { source: "prev", path: "body.id", operator: "equals", expectedValue: "7" },
  {
    source: "prev",
    path: "body.accessToken",
    operator: "matchesSchema",
    expectedValue: '{"type": "string"}',
  },
];

/**
 * One rule evaluation exactly as the runner records it in the run result:
 * `executionResult.assertions`. Values are deliberately absent — the runner
 * records the compared types, not the response.
 */
function evaluation(
  overrides: Partial<AssertionEvaluation> = {},
): AssertionEvaluation {
  return {
    ruleIndex: 0,
    source: "prev",
    path: "body.id",
    operator: "equals",
    sourceNodeId: "http-1",
    expectedState: "literal",
    expectedType: "string",
    actualState: "present",
    actualType: "string",
    outcome: "pass",
    reasonCode: "passed",
    ...overrides,
  };
}

const PASS_1 = evaluation();
const PASS_2 = evaluation({
  ruleIndex: 1,
  path: "body.accessToken",
  operator: "matchesSchema",
  expectedState: "literal",
  expectedType: "object",
});
const FAIL_1 = evaluation({
  ruleIndex: 1,
  path: "body.accessToken",
  operator: "matchesSchema",
  expectedState: "literal",
  expectedType: "object",
  actualState: "missing",
  actualType: null,
  outcome: "fail",
  reasonCode: "comparison-failed",
  detail: "1 schema violation",
  schemaErrors: [{ path: "", message: "Value is missing." }],
});
/** Rule 0 compared and did not match; no `detail`, so the node says why. */
const FAIL_0 = evaluation({
  actualType: "number",
  outcome: "fail",
  reasonCode: "comparison-failed",
});
const SKIPPED = evaluation({
  ruleIndex: 1,
  path: "body.accessToken",
  operator: "matchesSchema",
  expectedState: "literal",
  expectedType: "object",
  actualState: "not-evaluated",
  actualType: null,
  outcome: "skipped",
  reasonCode: "skipped-after-failure",
});

function renderNode(
  data: AssertionNodeData,
  outputs: Record<string, unknown> = {},
) {
  return render(
    <ReactFlowProvider>
      <NodeOutputsProvider getNodeOutput={(nodeId) => outputs[nodeId]}>
        <AssertionNode id="assert-1" data={data} />
      </NodeOutputsProvider>
    </ReactFlowProvider>,
  );
}

function expand() {
  fireEvent.click(screen.getByTitle("Show settings here"));
}

describe("AssertionNode", () => {
  beforeEach(() => {
    patch.mockReset();
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows no outcome chip before a run and names the failure count after one", () => {
    const { container, rerender } = renderNode({
      config: { assertions: OUTCOME_ASSERTIONS },
    });
    expect(
      container.querySelector(".rounded-node-chip:not(.aw-socket-label)"),
    ).toBeNull();

    rerender(
      <ReactFlowProvider>
        <AssertionNode
          id="assert-1"
          data={{
            config: { assertions: OUTCOME_ASSERTIONS },
            executionStatus: "error",
            executionResult: { assertions: [PASS_1, FAIL_1] },
          }}
        />
      </ReactFlowProvider>,
    );
    // A failure names the count; the ratio is the same size for one in two and
    // one in a hundred. The metrics row keeps the ratio.
    const chip = screen
      .getAllByText("1 failed")
      .find((el) => el.className.includes("rounded-node-chip"));
    expect(chip).toBeTruthy();
    expect(chip!.className).toContain("text-status-error");
    // The ratio is the one thing "1 failed" does not say: out of how many.
    expect(
      screen.getByRole("group", { name: "Node metrics" }).textContent,
    ).toBe("1/2");
  });

  it("tells a failed check as a sentence on the card, with the whole in its title", () => {
    const config = {
      assertions: [
        {
          source: "prev" as const,
          path: "response.body.name",
          operator: "equals" as const,
          expectedValue: "Rose",
        },
      ],
    };
    const result = {
      assertions: [
        evaluation({
          path: "response.body.name",
          outcome: "fail",
          reasonCode: "comparison-failed",
        }),
      ],
    };
    rememberCompared(result, config);
    const { container } = renderNode(
      {
        config,
        executionStatus: "error",
        executionResult: result,
      },
      { "http-1": { response: { statusCode: 200, body: { name: "Ivy" } } } },
    );
    const sentence = "body.name: expected Rose, received Ivy";
    const lines = screen.getAllByText(sentence);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]?.closest(`[title="${sentence}"]`)).not.toBeNull();
    expect(lines[0]?.className).toContain("line-clamp-2");
    expect(lines[0]?.className).toContain("wrap-anywhere");
    expect(lines[0]?.parentElement?.className).toContain("pr-2");
    // The chip says failed; the line no longer repeats the count.
    expect(container.textContent).not.toContain("1 failed  body.name");
  });

  it("hides the red status cross when the chip already says failed", () => {
    const { container } = renderNode({
      config: { assertions: OUTCOME_ASSERTIONS },
      executionStatus: "error",
      executionResult: { assertions: [PASS_1, FAIL_1] },
    });
    expect(container.querySelector("[data-node-affordance]")).toBeNull();
  });

  it("hides a secret value on the card", () => {
    renderNode(
      {
        config: {
          assertions: [
            {
              source: "prev",
              path: "response.body.password",
              operator: "equals",
              expectedValue: "Rose",
            },
          ],
        },
        executionStatus: "error",
        executionResult: {
          assertions: [
            evaluation({
              path: "response.body.password",
              outcome: "fail",
              reasonCode: "comparison-failed",
            }),
          ],
        },
      },
      {
        "http-1": {
          response: { statusCode: 200, body: { password: "hunter2" } },
        },
      },
    );
    expect(
      screen.getAllByText(
        "body.password: the values differ. They are hidden because they can be secret.",
      ).length,
    ).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("hunter2");
  });

  it("never shows an expected value edited after the run, also after the canvas is drawn anew", () => {
    const result = {
      assertions: [
        evaluation({
          path: "response.body.name",
          outcome: "fail",
          reasonCode: "comparison-failed",
        }),
      ],
    };
    const outputs = {
      "http-1": { response: { statusCode: 200, body: { name: "Ivy" } } },
    };
    const config = (expectedValue: string) => ({
      assertions: [
        {
          source: "prev" as const,
          path: "response.body.name",
          operator: "equals" as const,
          expectedValue,
        },
      ],
    });
    rememberCompared(result, config("Rose"));
    const tree = (expectedValue: string) => (
      <ReactFlowProvider>
        <NodeOutputsProvider
          getNodeOutput={(nodeId) => (outputs as Record<string, unknown>)[nodeId]}
        >
          <AssertionNode
            id="assert-1"
            data={{
              config: config(expectedValue),
              executionStatus: "error",
              executionResult: result,
            }}
          />
        </NodeOutputsProvider>
      </ReactFlowProvider>
    );
    const { rerender, unmount } = render(tree("Rose"));
    expect(
      screen.getByText("body.name: expected Rose, received Ivy"),
    ).toBeInTheDocument();

    rerender(tree("Ivy"));
    expect(
      screen.getByText("body.name: expected Rose, received Ivy"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/expected Ivy/)).toBeNull();

    unmount();
    render(tree("Ivy"));
    expect(
      screen.getByText("body.name: expected Rose, received Ivy"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/expected Ivy/)).toBeNull();
  });

  it("leaves expected out when the run's config was not remembered", () => {
    renderNode(
      {
        config: {
          assertions: [
            {
              source: "prev",
              path: "response.body.name",
              operator: "equals",
              expectedValue: "Ivy",
            },
          ],
        },
        executionStatus: "error",
        executionResult: {
          assertions: [
            evaluation({
              path: "response.body.name",
              outcome: "fail",
              reasonCode: "comparison-failed",
            }),
          ],
        },
      },
      { "http-1": { response: { statusCode: 200, body: { name: "Ivy" } } } },
    );
    expect(
      screen.getAllByText("body.name: does not match, received Ivy").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/expected Ivy/)).toBeNull();
  });

  it("keeps the ratio for a full pass, in the success tone", () => {
    renderNode({
      config: { assertions: OUTCOME_ASSERTIONS },
      executionStatus: "success",
      executionResult: { assertions: [PASS_1, PASS_2] },
    });
    const chips = screen
      .getAllByText("2/2")
      .filter((el) => el.className.includes("rounded-node-chip"));
    expect(chips).toHaveLength(1);
    expect(chips[0]!.className).toContain("text-status-success");
    // The chip says 2/2 and the result line "2 passed"; a metrics row would
    // only say it a third time (and the check is not timed).
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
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

  it("puts the existing rules before the fields for a new one", () => {
    renderNode({ config: { assertions: ASSERTIONS } });
    expand();
    const firstRule = screen.getByText("{{prev.body.id}}");
    const addForm = screen.getByLabelText("Assert on");
    expect(
      firstRule.compareDocumentPosition(addForm) &
        globalThis.Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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
      config: { assertions: OUTCOME_ASSERTIONS },
      executionStatus: "error",
      executionResult: { assertions: [PASS_1, FAIL_1] },
    });
    expand();
    expect(screen.getByText("Passed")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getAllByText("1 schema violation").length).toBeGreaterThan(0);
  });

  it("shows a rule the run never reached as skipped, not passed or failed", () => {
    renderNode({
      config: { assertions: OUTCOME_ASSERTIONS },
      executionStatus: "error",
      executionResult: { assertions: [FAIL_0, SKIPPED] },
    });
    expand();
    // The failed rule's recorded types differ, so the row says which.
    expect(
      screen.getAllByText(
        "body.id: does not match. Open the answer to compare (expected string, found number)",
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Skipped")).toBeTruthy();
    // The skipped rule is neither a pass nor a failure; only the first rule
    // failed.
    expect(screen.getAllByText("Failed")).toHaveLength(1);
  });

  it("says which type a failed rule wanted and which it found", () => {
    renderNode({
      config: {
        assertions: [
          {
            source: "prev",
            path: "body.price",
            operator: "type",
            expectedValue: "integer",
          },
        ],
      },
      executionStatus: "error",
      executionResult: {
        assertions: [
          evaluation({
            operator: "type",
            path: "body.price",
            expectedType: "integer",
            actualType: "string",
            outcome: "fail",
            reasonCode: "comparison-failed",
          }),
        ],
      },
    });
    expand();
    // `body.price type integer` read "89.00": a string, not an integer.
    expect(
      screen.getAllByText(
        "body.price: does not match. Open the answer to compare (expected integer, found string)",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("keeps the generic sentence when the compared types agree", () => {
    renderNode({
      config: { assertions: [OUTCOME_ASSERTIONS[0]!] },
      executionStatus: "error",
      executionResult: {
        assertions: [
          evaluation({
            expectedType: "string",
            actualType: "string",
            outcome: "fail",
            reasonCode: "comparison-failed",
          }),
        ],
      },
    });
    expand();
    expect(
      screen.getAllByText(
        "body.id: does not match. Open the answer to compare",
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ["a rule deleted", [OUTCOME_ASSERTIONS[1]!]],
    ["a rule added", [...OUTCOME_ASSERTIONS, ASSERTIONS[0]!]],
    ["the rules reordered", [OUTCOME_ASSERTIONS[1]!, OUTCOME_ASSERTIONS[0]!]],
    [
      "a rule's path changed",
      [{ ...OUTCOME_ASSERTIONS[0]!, path: "body.name" }, OUTCOME_ASSERTIONS[1]!],
    ],
  ])(
    "drops the last run's outcome once the rules no longer match it (%s)",
    (_edit, rules) => {
      const { container } = renderNode({
        config: { assertions: rules },
        executionStatus: "error",
        executionResult: { assertions: [PASS_1, FAIL_1] },
      });
      expect(
        container.querySelector(".rounded-node-chip:not(.aw-socket-label)"),
      ).toBeNull();
      expect(screen.queryByText("1 failed")).toBeNull();
      expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
      // A verdict keyed by position would land beside a different rule.
      expand();
      expect(screen.queryByText("Passed")).toBeNull();
      expect(screen.queryByText("Failed")).toBeNull();
    },
  );

  it("keeps the verdict when only a rule's expected value changed", () => {
    // The evaluation records the expected value's type, never the value, so
    // this edit cannot be told apart; the verdict stays on its own rule.
    renderNode({
      config: {
        assertions: [
          { ...OUTCOME_ASSERTIONS[0]!, expectedValue: "8" },
          OUTCOME_ASSERTIONS[1]!,
        ],
      },
      executionStatus: "error",
      executionResult: { assertions: [PASS_1, FAIL_1] },
    });
    expand();
    expect(screen.getByText("Passed")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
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

  it("keeps the open editor on its row when a row above it is deleted", () => {
    const third = {
      source: "status" as const,
      path: "",
      operator: "equals" as const,
      expectedValue: "200",
    };
    const all = [...ASSERTIONS, third];
    const { rerender } = renderNode({ config: { assertions: all } });
    expand();

    fireEvent.click(screen.getByRole("button", { name: "Edit assertion 3" }));
    fireEvent.change(screen.getByLabelText("Assertion expected value"), {
      target: { value: "201" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete assertion 1" }));
    expect(patch).toHaveBeenLastCalledWith("assertions", [ASSERTIONS[1], third]);

    // The update path writes the shorter list back into the node's data.
    rerender(
      <ReactFlowProvider>
        <NodeOutputsProvider getNodeOutput={() => undefined}>
          <AssertionNode
            id="assert-1"
            data={{ config: { assertions: [ASSERTIONS[1]!, third] } }}
          />
        </NodeOutputsProvider>
      </ReactFlowProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(patch).toHaveBeenLastCalledWith("assertions", [
      ASSERTIONS[1],
      { ...third, expectedValue: "201" },
    ]);
  });

  it("renders two identical assertions as two distinct rows", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const duplicate = { ...ASSERTIONS[0]! };
    renderNode({ config: { assertions: [duplicate, { ...duplicate }] } });
    expand();

    expect(screen.getByRole("button", { name: "Delete assertion 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete assertion 2" })).toBeTruthy();
    expect(error.mock.calls.flat().join(" ")).not.toMatch(/same key/i);

    fireEvent.click(screen.getByRole("button", { name: "Edit assertion 2" }));
    fireEvent.change(screen.getByLabelText("Assertion expected value"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The second row changed, not the first: content-based keys collided and
    // React could keep the wrong one mounted.
    expect(patch).toHaveBeenCalledWith("assertions", [
      duplicate,
      { ...duplicate, expectedValue: "8" },
    ]);
  });
});
