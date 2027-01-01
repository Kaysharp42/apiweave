import { useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import { rememberCompared } from "../../utils/comparedConfig";
import { AssertionConfigPanel } from "./AssertionConfigPanel";

function Harness() {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <AssertionConfigPanel
      initialConfig={{ continueOnFail: true }}
      workingDataRef={workingDataRef}
      activeTab="settings"
    />
  );
}

describe("AssertionConfigPanel names its controls", () => {
  test("the continue switch and the failure-mode segments are named", () => {
    render(<Harness />);

    expect(
      screen.getByRole("switch", { name: "Continue on failure" }),
    ).toBeChecked();

    const failureMode = screen.getByRole("group", { name: "Failure mode" });
    expect(
      within(failureMode).getByRole("button", { name: "Stop on first failure" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

describe("AssertionConfigPanel failure sentence", () => {
  const evaluation = {
    ruleIndex: 0,
    source: "prev",
    path: "response.body.name",
    operator: "equals",
    sourceNodeId: "http-1",
    expectedState: "literal",
    expectedType: "string",
    actualState: "present",
    actualType: "string",
    outcome: "fail",
    reasonCode: "comparison-failed",
  } as AssertionEvaluation;

  function Harness({
    expectedValue = "Rose",
    remember = true,
  }: {
    expectedValue?: string;
    remember?: boolean;
  }) {
    const workingDataRef = useRef<Record<string, unknown>>({});
    const initialConfig = {
      assertions: [
        {
          source: "prev" as const,
          path: "response.body.name",
          operator: "equals" as const,
          expectedValue,
        },
      ],
    };
    const result = { assertions: [evaluation] };
    if (remember) {
      rememberCompared(result, {
        assertions: [
          {
            source: "prev",
            path: "response.body.name",
            operator: "equals",
            expectedValue: "Rose",
          },
        ],
      });
    }
    return (
      <AssertionConfigPanel
        initialConfig={initialConfig}
        workingDataRef={workingDataRef}
        evaluations={[evaluation]}
        result={result}
        getNodeOutput={() => ({
          response: { statusCode: 200, body: { name: "Ivy" } },
        })}
        onShowInAnswer={vi.fn()}
      />
    );
  }

  test("says expected and received under the rule and can show the answer", () => {
    render(<Harness />);
    expect(
      screen.getByText("body.name: expected Rose, received Ivy"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show in answer" }),
    ).toBeInTheDocument();
  });

  test("leaves expected out when the run's config was not remembered", () => {
    render(<Harness remember={false} />);
    expect(
      screen.getByText("body.name: does not match, received Ivy"),
    ).toBeInTheDocument();
  });

  test("drops the sentence when the rule no longer matches the run", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Path"), {
      target: { value: "response.body.other" },
    });
    expect(
      screen.queryByText("body.name: expected Rose, received Ivy"),
    ).toBeNull();
  });

  test("keeps the compared expected value when only it is edited in the form", () => {
    render(<Harness expectedValue="Rose" />);
    fireEvent.change(screen.getByLabelText("Expected value"), {
      target: { value: "Lily" },
    });
    expect(
      screen.getByText("body.name: expected Rose, received Ivy"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/body\.name: expected Lily/)).toBeNull();
  });
});
