import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A status colour must never have to be taken back.
 *
 * `--aw-status-running` was briefly set to the success hue, on the reasoning
 * that a run in flight and a run that passed are the same story at different
 * stages. `video/apiweave anim 3.mp4` is what that reasoning cost: a node sits
 * green-bordered with a green spinner and a green progress rail — pixel-for-pixel
 * a success — and half a second later it is a red `400 Bad Request`. The stub on
 * its outgoing edge went the same way, green then red.
 *
 * Running is the one state whose outcome is not known yet, so it cannot borrow
 * the colour of an outcome. Amber commits to nothing; green means passed and red
 * means failed, and neither is ever withdrawn.
 *
 * This guards the invariant rather than the specific hex, so retuning the palette
 * is free and collapsing running back onto an outcome is not.
 */

const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8");
const INDEX_CSS = readFileSync(join("src", "index.css"), "utf-8");

function tokenValue(name: string, theme: "light" | "dark"): string {
  const darkStart = BASE_CSS.indexOf(".dark,");
  const scope =
    theme === "light" ? BASE_CSS.slice(0, darkStart) : BASE_CSS.slice(darkStart);
  const declaration = scope.match(new RegExp(`--${name}:\\s*([^;]+);`));
  const value = declaration?.[1]?.trim();
  if (value === undefined) {
    if (theme === "dark") return tokenValue(name, "light");
    throw new Error(`--${name} is not declared in ${theme}`);
  }
  return value;
}

/** Hue in degrees, 0–360. Enough to tell yellow from green from red. */
function hue(hex: string): number {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(clean.substr(i, 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const span = max - min;
  if (span === 0) return 0;

  let degrees: number;
  if (max === r) degrees = ((g - b) / span) % 6;
  else if (max === g) degrees = (b - r) / span + 2;
  else degrees = (r - g) / span + 4;

  return (degrees * 60 + 360) % 360;
}

/**
 * Chroma, 0–1: how far the strongest channel sits from the weakest. A neutral
 * ink sits near zero (a faint cool cast is ~0.1); every status hue is ~0.4+.
 * Not HSL saturation, which calls any near-white tint "saturated".
 */
function chroma(hex: string): number {
  const clean = hex.replace("#", "");
  const channels = [0, 2, 4].map((i) => parseInt(clean.substr(i, 2), 16) / 255);
  return Math.max(...channels) - Math.min(...channels);
}

/** Shortest distance around the colour wheel. */
function hueGap(a: string, b: string): number {
  const raw = Math.abs(hue(a) - hue(b));
  return Math.min(raw, 360 - raw);
}

const THEMES = ["light", "dark"] as const;

describe("status hues", () => {
  for (const theme of THEMES) {
    it(`keeps running distinct from every outcome it might not reach (${theme})`, () => {
      const running = tokenValue("aw-status-running", theme);

      for (const outcome of ["aw-status-success", "aw-status-error"]) {
        const value = tokenValue(outcome, theme);
        expect(
          hueGap(running, value),
          `--aw-status-running and --${outcome} are ${Math.round(
            hueGap(running, value),
          )}° apart in ${theme}. A node that is still working must not be ` +
            "wearing the colour of a result it has not produced — when it fails, " +
            "the canvas has to withdraw a claim it should never have made.",
        ).toBeGreaterThan(25);
      }
    });

    it(`keeps running legible next to warning (${theme})`, () => {
      // Both are amber; they are separated by hue *and* by glyph (a spinner is
      // not a warning triangle), per the no-colour-only-status rule. This only
      // asserts they are not literally the same swatch.
      const running = tokenValue("aw-status-running", theme);
      const warning = tokenValue("aw-status-warning", theme);
      expect(running).not.toBe(warning);
    });

    it(`draws canvas selection in a neutral ink, never a status hue (${theme})`, () => {
      // In dark the chrome accent *is* the success green. A selected node, a
      // focused handle or the line being dragged between two nodes must never
      // read as "passed", so the canvas selection colour carries no hue at all.
      const select = tokenValue("aw-select", theme);
      expect(
        chroma(select),
        `--aw-select (${select}) is a colour, not a neutral ink, in ${theme}`,
      ).toBeLessThan(0.15);
      expect(chroma(tokenValue("aw-status-success", theme))).toBeGreaterThan(0.3);
    });
  }

  it("swaps the accent out for the selection ink on the canvas", () => {
    // Every canvas consumer reads var(--aw-primary) at the element, so this one
    // scoped redeclaration is what keeps the accent green off the canvas.
    const canvasScope = INDEX_CSS.match(/\n\.react-flow \{([^}]*)\}/)?.[1] ?? "";
    for (const role of ["aw-primary", "aw-primary-light", "aw-primary-hover"]) {
      expect(canvasScope, `.react-flow must redeclare --${role}`).toMatch(
        new RegExp(`--${role}:\\s*var\\(--aw-select\\)`),
      );
    }
    // Tokens composed at :root cannot see that swap, so the selection shadows
    // must name the selection ink directly.
    for (const token of ["aw-shadow-node-selected", "aw-glow-select"]) {
      expect(tokenValue(token, "light")).toContain("var(--aw-select)");
    }
  });
});
