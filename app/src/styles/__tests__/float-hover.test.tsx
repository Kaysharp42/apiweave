import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NodeStepMenuItem } from "../../components/molecules/NodeStepMenuItem";
import { SearchInput } from "../../components/molecules/SearchInput";
import type { NodeStep } from "../../types";

/**
 * `--aw-surface-float` and `--aw-surface-overlay` are the same colour in every
 * dark-family theme, so an overlay step used as hover/focus inside a float is
 * invisible there. Floats use the tint step (`surface-hover`) instead; the
 * overlay step remains correct on panels, tabs and sidebar rows.
 */
const FLOAT_FILES = [
  "src/components/organisms/CommandPalette.tsx",
  "src/components/organisms/CanvasToolbarMenuItem.tsx",
  "src/components/organisms/KeyboardShortcutsHelp.tsx",
  "src/components/layout/SidebarHeader.tsx",
  "src/components/layout/sidebar/ProjectItem.tsx",
  // The project manager and the import panel are modals: their rows and drop
  // zone step up with the tint, not the overlay colour that equals the float.
  "src/components/CollectionManager.tsx",
  "src/components/ImportToNodesPanel.tsx",
] as const;

const INTERACTIVE_OVERLAY =
  /(?:dark:)?(?:hover|focus|focus-visible|data-focus|active):bg-surface-(?:dark-)?overlay/g;

describe("hover steps inside floats", () => {
  it.each(FLOAT_FILES)("%s uses the surface-hover tint", (file) => {
    const source = readFileSync(join(file), "utf-8");
    expect(source.match(INTERACTIVE_OVERLAY) ?? []).toEqual([]);
  });

  it("uses surface-hover for the active step in the node step menu", () => {
    const step: NodeStep = {
      nodeId: "node-1",
      label: "Fetch order",
      detail: "GET /orders/1",
      nodeType: "http-request",
      handle: null,
      ranLastRun: false,
    };
    render(
      <NodeStepMenuItem
        step={step}
        index={0}
        active
        onHover={vi.fn()}
        onPick={vi.fn()}
      />,
    );
    expect(screen.getByRole("menuitem")).toHaveClass("bg-surface-hover");
    expect(screen.getByRole("menuitem")).not.toHaveClass("bg-surface-overlay");
  });

  it("gives the search clear button a visible hover step wherever it is used", () => {
    render(<SearchInput value="abc" onChange={vi.fn()} />);
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear).toHaveClass("hover:bg-surface-hover");
    expect(clear).not.toHaveClass("hover:bg-surface-overlay");
  });
});
