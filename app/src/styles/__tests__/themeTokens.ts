import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ThemeId } from "@shared/types/ThemeId";
import { THEME_IDS } from "@shared/constants/themeIds";

/**
 * Reads the real token values out of `base.css` so contrast tests measure the
 * stylesheet rather than a table someone kept up to date by hand.
 *
 * Every theme is a cascade: `:root` is the light palette, `.dark` is a full
 * dark palette layered over it, and each interface theme (`[data-interface-theme
 * ="…"]`) re-declares the palette over the dark block. Resolving therefore
 * means reading the blocks in cascade order and taking the last declaration,
 * and neutral roles stay alphas of one tint, so the resolver composites — a
 * colour is only readable once it is drawn over a surface, and that surface is
 * now part of the answer.
 */

const BASE_CSS = readFileSync(join("src", "styles", "base.css"), "utf-8");

export type Theme = ThemeId;

/** The two base themes, then the five layered over dark, in picker order. */
export const THEMES: readonly Theme[] = THEME_IDS;

/** The scope each theme declares its own palette in. */
const OWN_SCOPE: Record<Theme, string> = {
  light: ":root,",
  dark: ".dark,",
  oled: '[data-interface-theme="oled"]',
  mono: '[data-interface-theme="mono"]',
  "catppuccin-frappe": '[data-interface-theme="catppuccin-frappe"]',
  "catppuccin-macchiato": '[data-interface-theme="catppuccin-macchiato"]',
  "catppuccin-mocha": '[data-interface-theme="catppuccin-mocha"]',
};

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The body of the first rule whose selector list starts with `selector`. */
function ruleBody(selector: string): string {
  const start = BASE_CSS.search(
    new RegExp(`^${escapeRegExp(selector)}`, "m"),
  );
  if (start === -1) {
    throw new Error(`base.css has no rule starting with ${selector}`);
  }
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

/**
 * The blocks that apply to a theme, in cascade order. Light is the base block
 * on its own; dark and every interface theme start from it.
 */
function cascade(theme: Theme): readonly string[] {
  if (theme === "light") return [OWN_SCOPE.light];
  if (theme === "dark") return [OWN_SCOPE.light, OWN_SCOPE.dark];
  return [OWN_SCOPE.light, OWN_SCOPE.dark, OWN_SCOPE[theme]];
}

function declaredIn(body: string, name: string): string | undefined {
  // Comments mention tokens by name (and sometimes a whole `--aw-x:` example),
  // so the declarations are matched with comment blocks removed.
  const declarations = body.replace(/\/\*[\s\S]*?\*\//g, "");
  const match = declarations.match(new RegExp(`--${name}:\\s*([^;]+);`));
  return match?.[1]?.trim();
}

function declaration(name: string, theme: Theme): string | undefined {
  let value: string | undefined;
  for (const scope of cascade(theme)) {
    const found = declaredIn(ruleBody(scope), name);
    if (found !== undefined) value = found;
  }
  return value;
}

function fromHex(hex: string): Rgba {
  const clean = hex.slice(1);
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
    a: full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1,
  };
}

/**
 * Resolve a token to literal channels in one theme, following `var(--other)`
 * aliases, channel triples (`9 9 11`) and the `rgb(var(--x) / a)` alpha form.
 */
export function tokenColor(name: string, theme: Theme, depth = 0): Rgba {
  if (depth > 4) throw new Error(`--${name} alias chain too deep`);

  const value = declaration(name, theme);
  if (value === undefined) {
    throw new Error(`--${name} is not declared in ${theme}`);
  }

  if (/^#[0-9a-fA-F]{3,8}$/.test(value)) return fromHex(value);

  const channels = value.match(/^(\d+)\s+(\d+)\s+(\d+)$/);
  if (channels) {
    return {
      r: Number(channels[1]),
      g: Number(channels[2]),
      b: Number(channels[3]),
      a: 1,
    };
  }

  // A literal functional colour such as `rgb(30 30 24 / 0.045)` (`--aw-well`
  // in light). The composed form below reads a token as its anchor; this one
  // is already the anchor.
  const literal = value.match(
    /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/,
  );
  if (literal) {
    return {
      r: Number(literal[1]),
      g: Number(literal[2]),
      b: Number(literal[3]),
      a: literal[4] === undefined ? 1 : Number(literal[4]),
    };
  }

  const alias = value.match(/^var\(--([\w-]+)\)$/);
  if (alias?.[1] !== undefined) return tokenColor(alias[1], theme, depth + 1);

  // `rgb(var(--other))`, `rgb(var(--other) / 0.45)`, and the alpha-token form
  // `rgb(var(--other) / var(--aw-a-muted))` — how a role's alpha becomes a
  // theme-owned value in its own right.
  const composed = value.match(
    /^rgb\(var\(--([\w-]+)\)(?:\s*\/\s*(var\(--[\w-]+\)|[\d.]+))?\)$/,
  );
  if (composed?.[1] !== undefined) {
    const base = tokenColor(composed[1], theme, depth + 1);
    const alpha = composed[2];
    if (alpha === undefined) return base;
    return { ...base, a: tokenAlpha(alpha, theme, depth + 1) };
  }

  throw new Error(`--${name} in ${theme} is not a resolvable colour: ${value}`);
}

/** An alpha slot: either a literal or a `var(--aw-a-*)` scalar token. */
function tokenAlpha(value: string, theme: Theme, depth: number): number {
  const alias = value.match(/^var\(--([\w-]+)\)$/);
  if (alias?.[1] === undefined) return Number(value);
  if (depth > 4) throw new Error(`alpha alias chain too deep: ${value}`);

  const declared = declaration(alias[1], theme);
  if (declared === undefined) {
    throw new Error(`--${alias[1]} is not declared in ${theme}`);
  }
  return tokenAlpha(declared, theme, depth + 1);
}

/** Composite a translucent foreground over an opaque background. */
export function over(fg: Rgba, bg: Rgba): Rgba {
  if (bg.a !== 1) throw new Error("background must be opaque");
  return {
    r: fg.a * fg.r + (1 - fg.a) * bg.r,
    g: fg.a * fg.g + (1 - fg.a) * bg.g,
    b: fg.a * fg.b + (1 - fg.a) * bg.b,
    a: 1,
  };
}

function relativeLuminance({ r, g, b }: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** WCAG contrast of a (possibly translucent) foreground on a surface. */
export function contrast(fg: Rgba, surface: Rgba): number {
  const [hi, lo] = [
    relativeLuminance(over(fg, surface)),
    relativeLuminance(surface),
  ].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Whether a theme writes this token down itself, rather than inheriting it. */
export function isDeclared(name: string, theme: Theme): boolean {
  return declaredIn(ruleBody(OWN_SCOPE[theme]), name) !== undefined;
}
