import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * A page title focused from code (`tabIndex={-1}`, so a route change lands the
 * reader on the heading) is not an interactive control, and drawing the app's
 * focus ring on it made a title look clickable. Real controls keep theirs.
 */
describe("code-focused headings", () => {
  it("draws no focus outline on a heading that only code can focus", () => {
    const rule = BASE_CSS.match(
      /h1\[tabindex="-1"\]:focus,[\s\S]*?\{([^}]*)\}/,
    )?.[1];

    expect(rule, "base.css has no rule for a code-focused heading").toBeDefined();
    expect(rule).toMatch(/outline:\s*none/);
    for (const level of ["h2", "h3", "h4", "h5", "h6"]) {
      expect(BASE_CSS).toContain(`${level}[tabindex="-1"]:focus`);
    }
  });

  it("does not take the ring off every programmatically focusable element", () => {
    // A roving-tabindex tab is focused with the arrow keys and has
    // `tabindex="-1"` on every inactive tab; suppressing the ring by attribute
    // alone would leave that tab with no visible focus.
    expect(BASE_CSS).not.toMatch(/(^|[\s,>])\[tabindex="-1"\]:focus/m);
    expect(BASE_CSS).not.toMatch(/(^|[\s,>])\*\[tabindex="-1"\]:focus/m);
  });
});
