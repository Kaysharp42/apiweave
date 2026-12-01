import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { render, screen, within } from "@testing-library/react";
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
