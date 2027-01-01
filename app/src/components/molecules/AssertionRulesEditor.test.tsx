import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AssertionRulesEditor } from "./AssertionRulesEditor";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { AssertionItem } from "../../types";

function Harness({ initial, onRules }: { initial: AssertionItem[]; onRules: (rules: AssertionItem[]) => void }) {
  const [rules, setRules] = useState(initial);
  return (
    <AssertionRulesEditor
      rules={rules}
      onChange={(next) => {
        setRules(next);
        onRules(next);
      }}
    />
  );
}

const bodyRule: AssertionItem = { source: "prev", path: "response.body.id", operator: "equals", expectedValue: "" };

describe("AssertionRulesEditor new operators", () => {
  test("names the source menu by its field", () => {
    render(<Harness initial={[bodyRule]} onRules={() => {}} />);
    expect(
      screen.getByRole("button", { name: "Source: Previous result" }),
    ).toBeInTheDocument();
  });

  test("offers matches, notMatches, type and matchesSchema", () => {
    render(<Harness initial={[bodyRule]} onRules={() => {}} />);
    for (const operator of ["matches", "notMatches", "type", "matchesSchema"]) {
      expect(screen.getByRole("button", { name: operator })).toBeInTheDocument();
    }
  });

  test("a regex is typed into the expected value, keystroke by keystroke", async () => {
    let latest: AssertionItem[] = [];
    render(<Harness initial={[bodyRule]} onRules={(rules) => (latest = rules)} />);
    fireEvent.click(screen.getByRole("button", { name: "matches" }));
    await userEvent.type(screen.getByPlaceholderText("^ord_\\d+$"), "^ord_");
    expect(latest[0]).toMatchObject({ operator: "matches", expectedValue: "^ord_" });
  });

  test("type picks one of the JSON types", () => {
    let latest: AssertionItem[] = [];
    render(<Harness initial={[bodyRule]} onRules={(rules) => (latest = rules)} />);
    fireEvent.click(screen.getByRole("button", { name: "type" }));
    fireEvent.click(screen.getByRole("button", { name: "Expected type: Choose a type" }));
    fireEvent.click(screen.getByRole("option", { name: "integer" }));
    expect(latest[0]).toMatchObject({ operator: "type", expectedValue: "integer" });
  });

  test("matchesSchema edits a JSON Schema, and shows one an agent stored as an object", async () => {
    let latest: AssertionItem[] = [];
    const stored = { ...bodyRule, path: "response.body", operator: "matchesSchema", expectedValue: { type: "object" } } as unknown as AssertionItem;
    render(<Harness initial={[stored]} onRules={(rules) => (latest = rules)} />);
    const editor = screen.getByLabelText("JSON Schema");
    expect(editor).toHaveValue('{\n  "type": "object"\n}');
    await userEvent.clear(editor);
    await userEvent.type(editor, '{{"type": "array"}');
    expect(latest[0]).toMatchObject({ operator: "matchesSchema", expectedValue: '{"type": "array"}' });
  });
});

describe("AssertionRulesEditor failures", () => {
  const failing: AssertionItem = {
    source: "prev",
    path: "response.body.name",
    operator: "equals",
    expectedValue: "Rose",
  };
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

  test("shows the failure sentence, Show in answer, and closed Details", async () => {
    const onShowInAnswer = vi.fn();
    render(
      <AssertionRulesEditor
        rules={[failing]}
        onChange={() => {}}
        evaluations={[evaluation]}
        failureSentenceFor={() => "body.name: expected Rose, received Ivy"}
        onShowInAnswer={onShowInAnswer}
        getNodeLabel={() => "Get order"}
      />,
    );

    const sentence = screen.getByText("body.name: expected Rose, received Ivy");
    expect(sentence.className).toContain("text-status-error");
    const details = screen.getByText("Details").closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");

    const show = screen.getByRole("button", { name: "Show in answer" });
    expect(show.className).toContain("underline");
    expect(show).toHaveAttribute("title", "Open the answer of Get order");
    await userEvent.click(show);
    expect(onShowInAnswer).toHaveBeenCalledWith("http-1");
  });

  test("uses the failed badge for a failed rule and the tick otherwise", () => {
    const { rerender } = render(
      <AssertionRulesEditor
        rules={[failing]}
        onChange={() => {}}
        evaluations={[evaluation]}
        failureSentenceFor={() => "body.name: expected Rose, received Ivy"}
      />,
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();

    rerender(
      <AssertionRulesEditor rules={[failing]} onChange={() => {}} />,
    );
    expect(screen.queryByText("Failed")).toBeNull();
  });

  test("shows no failure sentence without a matching evaluation", () => {
    render(
      <AssertionRulesEditor
        rules={[failing]}
        onChange={() => {}}
        evaluations={[]}
        failureSentenceFor={() => "body.name: expected Rose, received Ivy"}
      />,
    );
    expect(
      screen.queryByText("body.name: expected Rose, received Ivy"),
    ).toBeNull();
  });
});
