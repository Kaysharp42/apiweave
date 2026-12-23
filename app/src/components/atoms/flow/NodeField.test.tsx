import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NodeField } from "./NodeField";

/**
 * A field's error is only useful if the control says it is invalid and points
 * at the message. Without the link a screen reader reads "Duration, edit text"
 * and then an unexplained "Enter a duration" somewhere after it.
 */
describe("NodeField error linking", () => {
  it("marks the control invalid and points it at the message", () => {
    render(
      <NodeField htmlFor="delay-ms" label="Duration" error="Enter a duration">
        <input id="delay-ms" />
      </NodeField>,
    );

    const control = screen.getByRole("textbox", { name: "Duration" });
    const message = screen.getByText("Enter a duration");

    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(message.id).not.toBe("");
    expect(control.getAttribute("aria-describedby")).toBe(message.id);
  });

  it("finds the control among siblings and keeps its own description", () => {
    render(
      <NodeField htmlFor="expected" label="Expected value" error="Enter a value">
        <input id="expected" aria-describedby="expected-help" />
        <ul aria-label="Suggestions" />
      </NodeField>,
    );

    const control = screen.getByRole("textbox", { name: "Expected value" });
    const message = screen.getByText("Enter a value");

    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(control.getAttribute("aria-describedby")).toBe(
      `expected-help ${message.id}`,
    );
    expect(screen.getByRole("list", { name: "Suggestions" })).not.toHaveAttribute(
      "aria-invalid",
    );
  });

  it("does not remount the control when an error appears", () => {
    const { rerender } = render(
      <NodeField htmlFor="delay-ms" label="Duration">
        <input id="delay-ms" />
      </NodeField>,
    );
    const before = screen.getByRole("textbox", { name: "Duration" });

    rerender(
      <NodeField htmlFor="delay-ms" label="Duration" error="Enter a duration">
        <input id="delay-ms" />
      </NodeField>,
    );

    expect(screen.getByRole("textbox", { name: "Duration" })).toBe(before);
  });

  it("leaves a valid control unmarked", () => {
    render(
      <NodeField htmlFor="delay-ms" label="Duration">
        <input id="delay-ms" />
      </NodeField>,
    );

    const control = screen.getByRole("textbox", { name: "Duration" });
    expect(control).not.toHaveAttribute("aria-invalid");
    expect(control).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText("Enter a duration")).toBeNull();
  });

  it("keeps the label association and the hint in the label", () => {
    render(
      <NodeField htmlFor="timeout" label="Timeout" hint="(seconds)">
        <input id="timeout" />
      </NodeField>,
    );

    expect(screen.getByRole("textbox", { name: /Timeout.*\(seconds\)/ })).toHaveAttribute(
      "id",
      "timeout",
    );
  });
});
