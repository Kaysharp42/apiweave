import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { SidebarHead } from "./SidebarHead";

function head(): HTMLElement {
  return document.querySelector(".aw-sidebar-head-expanded, .aw-sidebar-head-rail") as HTMLElement;
}

describe("SidebarHead", () => {
  // jsdom drops `-webkit-app-region`, so the drag wiring is pinned at the
  // source: Electron only drags the window from an element that carries it.
  it("is the window drag surface and shows the brand when expanded", () => {
    const source = readFileSync(
      join("src", "components", "layout", "SidebarHead.tsx"),
      "utf-8",
    );
    expect(source).toContain("style={dragStyle}");

    render(<SidebarHead collapsed={false} />);

    expect(screen.getByText("APIWeave")).toBeInTheDocument();
    expect(head()).toHaveClass("aw-top-row");
    expect(head().querySelector("button")).toBeNull();
  });

  it("stays a drag surface and drops the wordmark in the rail", () => {
    render(<SidebarHead collapsed />);

    expect(screen.queryByText("APIWeave")).toBeNull();
    expect(head()).toHaveClass("aw-sidebar-head-rail");
    expect(head().querySelector("img")).toHaveClass("aw-rail-brand");
  });
});
