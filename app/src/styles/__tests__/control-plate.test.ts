import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8");

/** The body of the first rule whose selector list starts with `selector`. */
function ruleBody(selector: string): string {
  const start = BASE_CSS.search(
    new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m"),
  );
  if (start === -1) throw new Error(`base.css has no rule starting with ${selector}`);
  const open = BASE_CSS.indexOf("{", start);
  let depth = 0;
  for (let at = open; at < BASE_CSS.length; at++) {
    if (BASE_CSS[at] === "{") depth++;
    else if (BASE_CSS[at] === "}") {
      depth--;
      if (depth === 0) return BASE_CSS.slice(open + 1, at);
    }
  }
  throw new Error(`base.css has an unterminated rule: ${selector}`);
}

function declaration(name: string, selector: string): string {
  const value = ruleBody(selector).match(
    new RegExp(`--${name}:\\s*([^;]+);`),
  )?.[1];
  if (value === undefined) throw new Error(`--${name} is not in ${selector}`);
  return value.trim();
}

/**
 * `--aw-btn` is a secondary button's raised plate, and a `ButtonSelect` trigger
 * stands on the page ground beside the ASCII field. A translucent plate let the
 * field's glyphs cross the trigger's label, so the dark values put their tint
 * over an opaque layer instead of leaving it as an alpha fill. That layer is
 * the float surface, the lightest ground in every dark theme, so the plate
 * never sinks below what it sits on (Catppuccin's raised step is darker than
 * its page, and every theme's dialogs are float).
 */
describe("the raised control plate", () => {
  it("is opaque white in light", () => {
    expect(declaration("aw-btn", ":root,")).toBe("#ffffff");
  });

  it("puts the dark tint over an opaque float layer", () => {
    for (const name of ["aw-btn", "aw-btn-hover"]) {
      const value = declaration(name, ".dark,");
      const layers = value.split(/\),\s*\n\s*/);
      const last = layers.at(-1)?.trim().replace(/;$/, "") ?? "";

      // Nothing may show through the bottom layer.
      expect(last, `--${name} ends on a translucent fill`).toMatch(
        /^rgb\(var\(--aw-surface-float-rgb\)\)$/,
      );
      // And the tint is a painted layer above it, not the only fill.
      expect(value).toContain("linear-gradient(");
      expect(value).toContain("rgb(var(--aw-tint-rgb) /");
    }
  });

  it("sits on the lightest ground in every dark theme", () => {
    const luminance = (triple: string): number =>
      triple.split(/\s+/).map(Number).reduce((sum, channel) => sum + channel, 0);
    for (const selector of [
      ".dark,",
      '[data-interface-theme="oled"]',
      '[data-interface-theme="mono"]',
      '[data-interface-theme="catppuccin-frappe"]',
      '[data-interface-theme="catppuccin-macchiato"]',
      '[data-interface-theme="catppuccin-mocha"]',
    ]) {
      const float = luminance(declaration("aw-surface-float-rgb", selector));
      for (const ground of ["aw-surface-rgb", "aw-surface-raised-rgb"]) {
        expect(
          float,
          `${selector} --aw-surface-float-rgb is darker than --${ground}`,
        ).toBeGreaterThanOrEqual(luminance(declaration(ground, selector)));
      }
    }
  });
});
