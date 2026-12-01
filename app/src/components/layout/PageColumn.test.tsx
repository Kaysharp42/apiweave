import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageColumn } from "./PageColumn";

describe("PageColumn", () => {
  it("opens with the shared window-drag row, sized like the sidebar's head", () => {
    render(
      <PageColumn head={<span>Back</span>}>
        <p>body</p>
      </PageColumn>,
    );

    const row = screen.getByText("Back").parentElement;
    expect(row).toHaveClass("aw-top-row", "aw-drag-row-6");
  });

  it("centres its content in a 1160px column", () => {
    render(
      <PageColumn>
        <p>body</p>
      </PageColumn>,
    );

    const column = screen.getByText("body").parentElement;
    expect(column).toHaveClass("mx-auto", "max-w-[1160px]", "px-6");
  });

  it("can hand the scroll to a page that owns its own scroll regions", () => {
    const { container } = render(
      <PageColumn fill>
        <p>body</p>
      </PageColumn>,
    );

    // The fill column does not add a second scroll container.
    expect(container.querySelector(".overflow-y-auto")).toBeNull();
    expect(screen.getByText("body").parentElement).toHaveClass(
      "flex",
      "min-h-0",
      "flex-1",
    );
  });

  it("puts the status-bar clearance inside a fill page's scrollers", () => {
    render(
      <PageColumn fill>
        <div className="overflow-y-auto">body</div>
      </PageColumn>,
    );

    const column = screen.getByText("body").parentElement;
    // The scroller keeps its own box to the window floor and pads its content;
    // the column no longer shrinks itself by 64px.
    expect(column).not.toHaveClass("pb-16");
    expect(column).toHaveClass("[&_.overflow-y-auto]:pb-16");
  });

  it("keeps the clearance inside the scroller of a scrolling column", () => {
    render(
      <PageColumn>
        <p>body</p>
      </PageColumn>,
    );

    // The non-fill column scrolls as one region, so the padding is already
    // inside it.
    expect(screen.getByText("body").parentElement).toHaveClass("pb-16");
  });

  it("caps a narrow column at 880px", () => {
    render(
      <PageColumn size="narrow">
        <p>body</p>
      </PageColumn>,
    );

    const column = screen.getByText("body").parentElement;
    expect(column).toHaveClass("mx-auto", "max-w-[880px]", "px-6");
  });
});
