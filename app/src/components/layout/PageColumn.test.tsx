import { useContext } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageScrollerContext } from "../../contexts/PageScrollerContext";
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

  it("tells its content which element scrolls it, and nothing when it does not scroll", () => {
    function Scroller() {
      const scroller = useContext(PageScrollerContext);
      return <p>{scroller === null ? "none" : scroller.className}</p>;
    }
    const { container, rerender } = render(
      <PageColumn>
        <Scroller />
      </PageColumn>,
    );
    expect(screen.getByText(/overflow-y-auto/)).toBeInTheDocument();
    expect(container.querySelector(".overflow-y-auto")?.className).toBe(screen.getByText(/overflow-y-auto/).textContent);

    rerender(
      <PageColumn fill>
        <Scroller />
      </PageColumn>,
    );
    expect(screen.getByText("none")).toBeInTheDocument();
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

  it("leaves the status-bar clearance to the scrollers that opt in", () => {
    render(
      <PageColumn fill>
        <div className="aw-page-scroll overflow-y-auto">body</div>
      </PageColumn>,
    );

    const column = screen.getByText("body").parentElement as HTMLElement;
    // The fill column keeps no bottom padding and does not reach into every
    // nested scroller: a page names the ones that reach the window floor.
    expect(column).not.toHaveClass("pb-16");
    expect(column.className).not.toContain("[&_.overflow-y-auto]");
    expect(screen.getByText("body")).toHaveClass("aw-page-scroll");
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
