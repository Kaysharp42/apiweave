import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { EmptyCanvasHint } from "./EmptyCanvasHint";

describe("EmptyCanvasHint", () => {
  // The one property whose absence turns this hint into a bug report about a
  // dead canvas: the overlay spans the whole pane, so without it every
  // right-click and box-select on an empty workflow hits the hint instead.
  it("never takes pointer events", () => {
    const { container } = render(<EmptyCanvasHint />);
    expect(container.firstElementChild).toHaveClass("pointer-events-none");
  });

  it("points at the plus when there is a line to put the first step on", () => {
    const { container } = render(<EmptyCanvasHint firstStep />);
    expect(container).toHaveTextContent("Add your first step");
    expect(container).toHaveTextContent("Click + between Start and End. Choose a step to connect it to both.");
  });

  it("names no plus when there is none", () => {
    const { container } = render(<EmptyCanvasHint />);
    expect(container).toHaveTextContent("Nothing here yet");
    expect(container).not.toHaveTextContent("+");
  });

  it("sits below the start and end nodes rather than over them", () => {
    const { container } = render(<EmptyCanvasHint />);
    const root = container.firstElementChild;

    expect(root).toHaveClass("items-end", "pb-24");
    expect(root).not.toHaveClass("items-center");
  });
});
