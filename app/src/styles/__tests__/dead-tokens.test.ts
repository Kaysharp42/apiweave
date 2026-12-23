import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SidebarWidths } from "../../constants/SidebarNav";

const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8");
const INDEX_CSS = readFileSync(join("src", "index.css"), "utf-8");

/**
 * Tokens whose readers went away with the top bar and the old resizable list
 * pane. The sidebar's widths are numbers in `SidebarWidths`, read by the shell
 * itself, so a CSS copy is a second source of truth nothing can keep in step.
 */
const REMOVED_TOKENS = [
  "--aw-header-height",
  "--aw-footer-height",
  "--aw-nav-collapsed",
  "--aw-nav-expanded",
  "--aw-sidebar-width",
  "--height-footer",
  "--width-sidebar-default",
  "--max-width-sidebar",
  // Phase 5 left the node-hover and node-selected shadows unused; the node
  // slab has no lifted or ringed variant.
  "--aw-shadow-node-hover",
  "--aw-shadow-node-selected",
  "--shadow-node-hover",
  "--shadow-node-selected",
  // The accent's branch label was never read; the edge is what the canvas uses.
  "--aw-branch-label",
  // Tailwind's own `rounded-full` and `transition-*` utilities cover these; no
  // stylesheet or component read the `--aw-*` copies.
  "--aw-radius-full",
  "--aw-transition-fast",
  "--aw-transition-slow",
] as const;

describe("dead design tokens", () => {
  it.each(REMOVED_TOKENS)("does not declare %s anywhere", (token) => {
    expect(BASE_CSS).not.toContain(`${token}:`);
    expect(INDEX_CSS).not.toContain(`${token}:`);
  });

  it("keeps the sidebar widths in SidebarWidths only", () => {
    expect(SidebarWidths.rail?.absolute).toBe(68);
    expect(SidebarWidths.expanded?.absolute).toBe(248);
    // The values can appear in comments, but not as CSS declarations.
    expect(BASE_CSS).not.toMatch(/--(?:sidebar|nav)[a-z-]*:\s*\d+px/);
  });

  it("declares the mono family once, where the runtime can read it", () => {
    const declarations = INDEX_CSS.match(/--font-mono:/g) ?? [];
    expect(declarations).toHaveLength(1);
    // A plain `@theme` block emits the variable; `@theme inline` inlines it into
    // the utility and prunes the variable, so `getComputedStyle` would see none.
    expect(INDEX_CSS).toMatch(
      /@theme \{\s*--font-mono: "JetBrains Mono", ui-monospace, Consolas, monospace;\s*\}/,
    );
  });
});
