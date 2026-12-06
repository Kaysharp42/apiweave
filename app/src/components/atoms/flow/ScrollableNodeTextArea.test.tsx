import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScrollableNodeTextArea } from "./ScrollableNodeTextArea";

describe("ScrollableNodeTextArea", () => {
  it("is not a scroll container until it is focused", () => {
    const { container } = render(
      <ScrollableNodeTextArea
        aria-label="Request body"
        value={'{"id": 1}'}
        readOnly
      />,
    );

    const wrapper = container.querySelector("[data-scrollable-node-textarea]");
    const textArea = screen.getByLabelText("Request body");

    // The whole point: no scroll container at rest, so Chromium never promotes
    // the box to its own layer and the glyphs stay sharp when the canvas is
    // zoomed out. Scrolling comes back on focus-within.
    expect(wrapper).toHaveClass("overflow-clip", "focus-within:overflow-auto");
    expect(wrapper).not.toHaveClass("overflow-auto");
    expect(wrapper).toHaveClass("resize-y");
    // The ring is on the wrapper, and only for keyboard focus — `focus-within:`
    // showed it on a mouse click too.
    expect(wrapper).toHaveClass("has-[:focus-visible]:outline-2");
    expect(wrapper).toHaveClass("has-[:focus-visible]:outline-(--aw-primary)");
    expect(
      wrapper?.className
        .split(" ")
        .some((name) => name.startsWith("focus-within:outline")),
    ).toBe(false);
    expect(wrapper).toHaveClass("bg-well", "shadow-inset");
    expect(textArea).toHaveClass("resize-none", "overflow-hidden");
    expect(textArea).toHaveValue('{"id": 1}');
  });
});
