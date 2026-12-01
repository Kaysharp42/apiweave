import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { DelayConfigPanel } from "./DelayConfigPanel";
import type { NodeModalDelayTabKey } from "../../types";

function Harness({ activeTab }: { activeTab: NodeModalDelayTabKey }) {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <DelayConfigPanel
      initialConfig={{ jitter: { minMs: 100, maxMs: 500 } }}
      workingDataRef={workingDataRef}
      activeTab={activeTab}
    />
  );
}

describe("DelayConfigPanel names its controls", () => {
  test("the jitter switch is named by its row title", () => {
    render(<Harness activeTab="duration" />);
    const jitter = screen.getByRole("switch", { name: "Random jitter" });
    expect(jitter).toBeChecked();
  });

  test("the failure switch is named by its row title", () => {
    render(<Harness activeTab="settings" />);
    expect(
      screen.getByRole("switch", { name: "Continue on failure" }),
    ).not.toBeChecked();
  });

  test("keeps the duration chip on the same line as its input", () => {
    render(<Harness activeTab="duration" />);

    const chip = screen.getByText("≈ 1 second");
    expect(chip).toHaveClass("whitespace-nowrap");
    expect(chip.parentElement).not.toHaveClass("flex-wrap");
  });
});
