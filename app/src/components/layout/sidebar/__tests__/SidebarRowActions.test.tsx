import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SidebarRowActions } from "../SidebarRowActions";

describe("SidebarRowActions", () => {
  it("never captures pointer events, including through its gradient padding", () => {
    const { container } = render(
      <SidebarRowActions>actions</SidebarRowActions>,
    );

    const overlay = container.firstElementChild as HTMLElement;
    expect(overlay).toHaveClass("pointer-events-none");

    const buttons = overlay.lastElementChild as HTMLElement;
    expect(buttons).toHaveClass("pointer-events-none");
  });

  it("becomes interactive only when the row is hovered or focused", () => {
    const { container } = render(
      <SidebarRowActions>actions</SidebarRowActions>,
    );

    const overlay = container.firstElementChild as HTMLElement;
    const buttons = overlay.lastElementChild as HTMLElement;

    expect(overlay).toHaveClass("group-hover:opacity-100");
    expect(overlay).toHaveClass("group-focus-within:opacity-100");
    expect(buttons).toHaveClass("group-hover:pointer-events-auto");
    expect(buttons).toHaveClass("group-focus-within:pointer-events-auto");
  });

  it("blends the idle fade with the row's own hover wash", () => {
    const { container } = render(
      <SidebarRowActions>actions</SidebarRowActions>,
    );

    const overlay = container.firstElementChild as HTMLElement;
    const tint = overlay.querySelector('[aria-hidden="true"]') as HTMLElement;

    // The row is a translucent hover tint over the sidebar surface, so the
    // opaque surface fade and the tint laid over it meet at the row's colour.
    expect(overlay).toHaveClass("from-surface");
    expect(overlay).not.toHaveClass("from-surface-raised");
    expect(tint).toHaveClass("from-surface-hover");
  });

  it("fades from the selected row's own plate", () => {
    const { container } = render(
      <SidebarRowActions active>actions</SidebarRowActions>,
    );

    const overlay = container.firstElementChild as HTMLElement;

    // The selected row is an opaque `bg-surface-raised` plate, so the strip
    // fades from that same fill. Any other surface step shows as a plate on it.
    expect(overlay).toHaveClass("from-surface-raised");
    expect(overlay).not.toHaveClass("from-surface");
    // Nothing is layered on top of the plate: the fill is already opaque.
    expect(overlay.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});
