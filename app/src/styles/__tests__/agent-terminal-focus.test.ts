import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TERMINAL_CSS = readFileSync(
  join("src", "styles", "agent-terminal.css"),
  "utf-8",
);

/**
 * The terminal is focused whenever a live session opens, so its ring has to be
 * a neutral ink rather than the accent (DESIGN.md's One Voice
 * Rule). The accent would be permanently on screen and stop meaning "focus".
 */
describe("agent terminal focus ring", () => {
  const focusRule = TERMINAL_CSS.match(
    /\.aw-agent-terminal:focus-within\s*\{([^}]*)\}/,
  )?.[1];

  it("draws the ring in the terminal's own neutral ink", () => {
    expect(focusRule).toContain(
      "outline: var(--aw-focus-ring-width) solid var(--aw-term-focus)",
    );
  });

  // The terminal stays dark in every theme, so the ring cannot follow the
  // theme: light's --aw-select is a dark grey that vanishes on this ground.
  it("pins the ring ink to the dark theme's selection ink", () => {
    expect(TERMINAL_CSS).toMatch(/--aw-term-focus:\s*#d6e4f0;/);
    expect(focusRule).not.toContain("--aw-select");
  });

  it("does not draw the ring in the accent", () => {
    expect(focusRule).not.toContain("--aw-primary");
  });

  it("keeps the house ring width and inset offset", () => {
    expect(focusRule).toContain("var(--aw-focus-ring-width)");
    expect(focusRule).toContain(
      "outline-offset: calc(var(--aw-focus-ring-offset) * -1)",
    );
  });
});
