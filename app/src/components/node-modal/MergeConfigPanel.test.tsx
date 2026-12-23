import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MergeConfigPanel } from "./MergeConfigPanel";
import type { NodeModalMergeTabKey } from "../../types";

function Harness({ activeTab }: { activeTab: NodeModalMergeTabKey }) {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <MergeConfigPanel
      initialConfig={{
        mergeStrategy: "conditional",
        conditions: [
          {
            branchIndex: 0,
            field: "response.statusCode",
            operator: "equals",
            value: "200",
          },
        ],
      }}
      workingDataRef={workingDataRef}
      activeTab={activeTab}
    />
  );
}

describe("MergeConfigPanel names its controls", () => {
  test("the strategy is one named segmented group", () => {
    render(<Harness activeTab="strategy" />);
    const strategy = screen.getByRole("group", { name: "Strategy" });
    expect(
      within(strategy).getByRole("button", { name: "Wait for all" }),
    ).toBeInTheDocument();
    expect(
      within(strategy).getByRole("button", { name: "Conditional" }),
    ).toBeInTheDocument();
  });

  test("the selected strategy's description shows under the control", async () => {
    render(<Harness activeTab="strategy" />);
    expect(screen.getByText("Continue only if conditions match")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "First completes" }));
    expect(
      screen.getByText("Continue as soon as the first branch finishes"),
    ).toBeVisible();
    expect(
      screen.queryByText("Continue only if conditions match"),
    ).not.toBeInTheDocument();
  });

  test("a condition's operator menu is named by its field", () => {
    render(<Harness activeTab="conditions" />);
    expect(
      screen.getByRole("button", { name: "Operator: equals" }),
    ).toBeInTheDocument();
  });

  test("the failure switch is named by its title", () => {
    render(<Harness activeTab="settings" />);
    expect(
      screen.getByRole("switch", { name: "Continue on failure" }),
    ).toBeInTheDocument();
  });
});
