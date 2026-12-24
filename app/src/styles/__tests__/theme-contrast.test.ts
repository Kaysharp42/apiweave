import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { THEMES, contrast, isDeclared, over, tokenColor } from "./themeTokens";

/**
 * WCAG contrast for every text role against every surface, in every theme.
 *
 * This is the test that makes the palette tunable. The neutral roles are now
 * alphas of one tint, so "raise muted a little" is a one-character edit that
 * moves every muted pair in every theme at once — which is only safe if
 * something recomputes them. The node layer has its own, tighter floors in
 * `components/__tests__/node-layer-contrast.test.ts`.
 *
 * Floors, per DESIGN.md §2:
 *   - primary, secondary and primary-light text: 4.5:1. All carry content.
 *   - muted text:                 3.0:1. Placeholders, hints, disabled copy —
 *                                 never content (the node layer uses
 *                                 --aw-node-text-muted for that).
 *   - status:                     3.0:1. Non-text UI and short labels.
 */

const INDEX_CSS = readFileSync(join("src", "index.css"), "utf-8");

const SURFACES = [
  { what: "page", token: "aw-surface" },
  { what: "raised", token: "aw-surface-raised" },
  { what: "overlay", token: "aw-surface-overlay" },
  { what: "float", token: "aw-surface-float" },
] as const;

const FOREGROUNDS = [
  { what: "primary text", token: "aw-text-primary", floor: 4.5 },
  { what: "secondary text", token: "aw-text-secondary", floor: 4.5 },
  { what: "muted text", token: "aw-text-muted", floor: 3 },
  // `dark:text-primary-light` writes secondary button labels, active nav items,
  // links and focus outlines, so the token is content in dark, not decoration.
  { what: "primary-light text", token: "aw-primary-light", floor: 4.5 },
  // The accent itself is body copy where it labels a link or a field.
  { what: "accent", token: "aw-primary", floor: 4.5 },
  { what: "success", token: "aw-status-success", floor: 3 },
  // Error is the one status that regularly carries a sentence — a validation
  // message, a destructive menu label — so it is held to the text floor, not
  // the non-text one. The dark token is #f87171, which is why it clears this.
  { what: "error", token: "aw-status-error", floor: 4.5 },
  { what: "warning", token: "aw-status-warning", floor: 3 },
  { what: "running", token: "aw-status-running", floor: 3 },
  { what: "info", token: "aw-status-info", floor: 3 },
] as const;

describe("theme contrast", () => {
  for (const theme of THEMES) {
    describe(theme, () => {
      for (const surface of SURFACES) {
        for (const fg of FOREGROUNDS) {
          it(`${fg.what} on ${surface.what} clears ${fg.floor}:1`, () => {
            const ratio = contrast(
              tokenColor(fg.token, theme),
              tokenColor(surface.token, theme),
            );
            expect(
              ratio,
              `--${fg.token} on --${surface.token} is ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(fg.floor);
          });
        }
      }
    });
  }

  it("flips the tint, not a twin per neutral role", () => {
    // The regression this guards: someone re-adds `--aw-text-muted: #71717a`
    // to a theme block, and from then on every alpha change silently applies
    // to one theme only.
    for (const theme of THEMES) {
      if (theme === "light") continue;
      for (const role of ["aw-text-secondary", "aw-text-muted", "aw-border"]) {
        expect(
          isDeclared(role, theme),
          `--${role} must not be redeclared in ${theme}`,
        ).toBe(false);
      }
      expect(isDeclared("aw-tint-rgb", theme), theme).toBe(true);
    }
  });

  it("keeps the hairline and the hover fill apart in every dark-family theme", () => {
    // They were both #27272a under the paired palettes, so any hover fill
    // drawn next to a border showed a seam.
    for (const theme of THEMES) {
      if (theme === "light") continue;
      const border = tokenColor("aw-border", theme);
      const overlay = tokenColor("aw-surface-overlay", theme);
      expect(border.a, theme).toBeLessThan(1);
      expect(overlay.a, theme).toBe(1);
    }
  });

  it("lifts the float above the panel in every dark-family theme", () => {
    // A float is opaque and has no border, so over the sidebar only its fill
    // and its shadow set it apart. Catppuccin once floated on the mantle — the
    // panel's own colour — and a menu over the sidebar was the sidebar.
    for (const theme of THEMES) {
      if (theme === "light") continue;
      const float = tokenColor("aw-surface-float", theme);
      const raised = tokenColor("aw-surface-raised", theme);
      expect(contrast(float, raised), theme).toBeGreaterThan(1.05);
    }
  });

  it("resolves primary-light through the theme, not a static light-only hex", () => {
    // Every `dark:text-primary-light` / `dark:outline-primary-light` compiles
    // from --color-primary-light. While that was a literal #0f766e it could
    // not follow the theme, and the dark accent fell to 2.3:1 on zinc-900.
    expect(INDEX_CSS).toMatch(
      /--color-primary-light:\s*var\(--aw-primary-light\)/,
    );
    expect(isDeclared("aw-primary-light", "dark")).toBe(true);
    expect(tokenColor("aw-primary-light", "dark")).not.toEqual(
      tokenColor("aw-primary-light", "light"),
    );
  });

  it("resolves every status colour through the theme, not a static hex", () => {
    // `dark:text-status-error-dark` never existed as a token, so those classes
    // emitted no CSS and destructive items stayed light red (2.5:1) on dark.
    // The utility now follows the theme directly; these mappings are what make
    // that true, and a literal hex here is the regression.
    for (const role of ["success", "error", "warning", "running", "info"]) {
      expect(INDEX_CSS, `--color-status-${role} must alias --aw-status-${role}`).toMatch(
        new RegExp(`--color-status-${role}:\\s*var\\(--aw-status-${role}\\)`),
      );
      for (const theme of THEMES) {
        expect(isDeclared(`aw-status-${role}`, theme), `${theme} ${role}`).toBe(true);
      }
    }
    expect(tokenColor("aw-status-error", "dark")).not.toEqual(
      tokenColor("aw-status-error", "light"),
    );
  });

  it("points daisyUI's colours at the interface theme, not the dark base", () => {
    // The interface themes keep `data-theme="apiweave-dark"`, whose daisyUI
    // block is literals: without this rule `checkbox-primary` stays the dark
    // base's green and the root ground its near-black in every one of them.
    // `:root` is what outranks daisyUI's `[data-theme]` rule.
    const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8");
    const rule = BASE_CSS.match(/\n:root\[data-interface-theme\] \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/--color-primary:\s*var\(--aw-primary\);/);
    expect(rule).toMatch(/--color-primary-content:\s*var\(--aw-on-primary\);/);
    expect(rule).toMatch(/--color-base-100:\s*rgb\(var\(--aw-surface-rgb\)\);/);
    expect(rule).toMatch(/--color-base-content:\s*var\(--aw-text-primary\);/);
    for (const role of ["success", "info", "warning", "error"]) {
      expect(rule).toMatch(new RegExp(`--color-${role}:\\s*var\\(--aw-status-${role}\\);`));
    }
  });
});

describe("accent text on its own tint", () => {
  // Badges, chips, active tabs and their hover states draw `text-primary` on a
  // `bg-primary/10`, `/15` or `/20` wash of the same accent. That pair is darker
  // than any bare surface, so an accent that clears 4.5:1 on the surfaces can
  // still fail here — axe caught exactly that on the environments "Active" badge.
  for (const theme of THEMES) {
    describe(theme, () => {
      for (const surface of SURFACES) {
        for (const wash of [0.1, 0.15, 0.2]) {
          it(`accent on a ${wash * 100}% accent wash over ${surface.what} clears 4.5:1`, () => {
            const accent = tokenColor("aw-primary", theme);
            const ground = over({ ...accent, a: wash }, tokenColor(surface.token, theme));
            const ratio = contrast(accent, ground);
            expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
          });
        }
      }
    });
  }
});

describe("status ink on its own tint", () => {
  // Badge and StatusBadge draw `text-status-*` on `bg-status-*/10`: a status
  // chip's label is text, so that pair is held to the text floor in every
  // theme and on every surface a chip can sit on — including the hover step
  // (a row under the pointer) and the page ground (the tutorial's own badge),
  // where axe caught "Ready" and "Connected" failing in light.
  const ROLES = ["success", "error", "warning", "running", "info"] as const;

  for (const theme of THEMES) {
    describe(theme, () => {
      for (const role of ROLES) {
        for (const surface of SURFACES) {
          it(`${role} on a 10% ${role} wash over ${surface.what} clears 4.5:1`, () => {
            const ink = tokenColor(`aw-status-${role}`, theme);
            const ground = over({ ...ink, a: 0.1 }, tokenColor(surface.token, theme));
            const ratio = contrast(ink, ground);
            expect(
              ratio,
              `--aw-status-${role} on its own wash over --${surface.token} is ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(4.5);
          });
        }
      }
    });
  }
});

describe("branch violet as text", () => {
  // The workspace button, the switcher's rows and the open branch's card (a
  // 12% violet wash over the float) write names in --aw-branch-edge.
  for (const theme of THEMES) {
    describe(theme, () => {
      for (const surface of SURFACES) {
        for (const wash of [0, 0.12]) {
          it(`on a ${wash * 100}% wash over ${surface.what} clears 4.5:1`, () => {
            const ink = tokenColor("aw-branch-edge", theme);
            const ground = over({ ...ink, a: wash }, tokenColor(surface.token, theme));
            const ratio = contrast(ink, ground);
            expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
          });
        }
      }
    });
  }
});

describe("primary fill", () => {
  // Button and IconButton `primary` share one pair: --aw-primary fill with
  // --aw-on-primary foreground, and --aw-primary-hover for the hover fill.
  for (const theme of THEMES) {
    describe(theme, () => {
      for (const fill of ["aw-primary", "aw-primary-hover"] as const) {
        it(`on-primary reads on the ${fill} fill`, () => {
          const ratio = contrast(
            tokenColor("aw-on-primary", theme),
            tokenColor(fill, theme),
          );
          expect(
            ratio,
            `--aw-on-primary on --${fill} is ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(4.5);
        });
      }
    });
  }
});
