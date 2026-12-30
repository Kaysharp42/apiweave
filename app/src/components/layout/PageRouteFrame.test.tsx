import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { PageRouteFrame } from "./PageRouteFrame";

// jsdom has no 2D context and logs when asked for one; the field's own drawing
// is covered by `AsciiField.test.tsx`.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

describe("PageRouteFrame", () => {
  it("mounts the ASCII field on the page ground, under the page content", () => {
    const { container } = render(
      <PageRouteFrame>
        <div data-testid="page">Page</div>
      </PageRouteFrame>,
      { wrapper: MemoryRouter },
    );

    const frame = container.firstElementChild as HTMLElement;
    const field = screen.getByTestId("ascii-field");
    expect(frame.firstElementChild).toBe(field);
    expect(field).toHaveAttribute("aria-hidden", "true");
    expect(field).toHaveClass("pointer-events-none");
    // Content sits in a layer above the field, so it paints over it.
    const content = screen.getByTestId("page").parentElement;
    expect(content).toHaveClass("relative", "z-10");
  });

  it("paints an opaque ground so the canvas beneath never shows through", () => {
    const { container } = render(
      <PageRouteFrame>
        <div>Page</div>
      </PageRouteFrame>,
      { wrapper: MemoryRouter },
    );

    expect(container.firstElementChild).toHaveClass(
      "absolute",
      "inset-0",
      "z-10",
      "bg-surface",
    );
  });
});
