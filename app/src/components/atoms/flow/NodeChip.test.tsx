import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Snowflake } from "lucide-react";
import { NodeChip } from "./NodeChip";

describe("NodeChip", () => {
  it("is a flat neutral chip by default", () => {
    render(<NodeChip>gRPC</NodeChip>);
    const chip = screen.getByText("gRPC");

    // 11px/500 on the tint's 8% hover step, 3px node radius, tabular figures.
    expect(chip.className).toContain("text-2xs");
    expect(chip.className).toContain("font-medium");
    expect(chip.className).toContain("h-4.5");
    expect(chip.className).toContain("rounded-node-chip");
    expect(chip.className).toContain("bg-surface-hover");
    expect(chip.className).toContain("text-text-secondary");
    expect(chip.className).toContain("tabular-nums");
  });

  it("reuses Badge's tone pair when it reports an outcome", () => {
    render(<NodeChip tone="success">2/2</NodeChip>);
    const chip = screen.getByText("2/2");

    expect(chip.className).toContain("bg-status-success/10");
    expect(chip.className).toContain("text-status-success");
  });

  it("sets code-like content in mono, and a plain count in DM Sans", () => {
    const { rerender } = render(<NodeChip mono>OrderService/Watch</NodeChip>);
    expect(screen.getByText("OrderService/Watch").className).toContain(
      "font-mono",
    );

    rerender(<NodeChip>1.5s</NodeChip>);
    expect(screen.getByText("1.5s").className).toContain("font-sans");
  });

  it("truncates with an ellipsis when a busy header squeezes it", () => {
    render(<NodeChip title="needs secret">needs secret</NodeChip>);
    const chip = screen.getByText("needs secret");

    // Inline-block (not inline-flex) so the chip itself can ellipsize; a flex
    // container clips its anonymous text at a character boundary instead.
    expect(chip.className).toContain("inline-block");
    expect(chip.className).toContain("truncate");
    expect(chip.className).toContain("min-w-0");
    expect(chip.className).not.toContain("shrink-0");
  });

  it("titles a plain-text chip with its own text so a truncated one can be read", () => {
    render(<NodeChip>Web</NodeChip>);
    expect(screen.getByText("Web")).toHaveAttribute("title", "Web");
  });

  it("passes a title through and hides the glyph from assistive tech", () => {
    const { container } = render(
      <NodeChip title="2 parallel branches" icon={<Snowflake />}>
        2x
      </NodeChip>,
    );

    expect(screen.getByText("2x")).toHaveAttribute(
      "title",
      "2 parallel branches",
    );
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
