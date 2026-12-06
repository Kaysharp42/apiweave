import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The gallery's tiles paint themselves only because every colour utility a
 * tile uses is declared in `@theme inline` (`src/index.css`). Tailwind inlines
 * that `var()` into the utility, so `bg-surface` reads `--aw-surface-rgb` on
 * the tile that carries the theme attributes. Move a colour to a plain
 * `@theme` block and the utility would read the page's value instead: the
 * tile would silently paint the wrong theme. This guard fails first.
 */
const PREVIEW_SOURCE = readFileSync(
  join("src", "components", "atoms", "ThemePreview.tsx"),
  "utf-8",
);
const GALLERY_SOURCE = readFileSync(
  join("src", "components", "molecules", "ThemeGallery.tsx"),
  "utf-8",
);
const INDEX_CSS = readFileSync(join("src", "index.css"), "utf-8");

const COLOUR_UTILITY =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to)-([a-z][a-z0-9-]*)(?:\/\d+)?/g;

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function inlineThemeBlock(css: string): string {
  const source = withoutComments(css);
  const start = source.indexOf("@theme inline {");
  const end = source.indexOf("\n}", start);
  if (start < 0 || end < start) {
    throw new Error("index.css has no `@theme inline` block");
  }
  return source.slice(start, end);
}

function declaredColours(): Set<string> {
  const tokens = new Set<string>();
  for (const match of inlineThemeBlock(INDEX_CSS).matchAll(
    /--color-([a-z0-9-]+):/g,
  )) {
    const name = match[1];
    if (name !== undefined) tokens.add(name);
  }
  return tokens;
}

/** `border-l`, `border-x`…: a side, not a colour. */
const BORDER_SIDE = /^[xytrblse]$/;

function colourUtilities(source: string): string[] {
  const names: string[] = [];
  for (const match of withoutComments(source).matchAll(COLOUR_UTILITY)) {
    const name = match[1];
    if (name === undefined) continue;
    if (match[0].startsWith("border-") && BORDER_SIDE.test(name)) continue;
    names.push(name);
  }
  return names;
}

/**
 * An arbitrary value (`bg-[#fff]`, `text-(--aw-primary)`) or an inline style
 * bypasses the token check above, and a raw colour or a `:root`-composed
 * variable would follow the page, not the tile.
 */
const ARBITRARY_COLOUR =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to)-[[(]/;

describe("theme preview scope", () => {
  it("declares the inline theme block the tiles depend on", () => {
    expect(declaredColours().size).toBeGreaterThan(20);
  });

  it("uses no dark: utility, daisyUI class or shadow token", () => {
    const source = withoutComments(PREVIEW_SOURCE);

    expect(source).not.toContain("dark:");
    expect(source).not.toContain("bg-base-");
    expect(source).not.toContain("shadow-");
    expect(source).not.toMatch(/[\s"'`]btn[\s"'`]/);
    expect(source).not.toMatch(/[\s"'`]badge[\s"'`]/);
  });

  it("uses no arbitrary colour value or inline style", () => {
    const source = withoutComments(PREVIEW_SOURCE);

    expect(source).not.toMatch(ARBITRARY_COLOUR);
    expect(source).not.toContain("style=");
  });

  it("maps every colour utility it uses to an inline --color-* token", () => {
    const declared = declaredColours();
    const utilities = colourUtilities(PREVIEW_SOURCE);

    expect(utilities.length).toBeGreaterThan(0);
    for (const name of utilities) {
      expect(
        declared.has(name),
        `${name} has no --color-${name} in the @theme inline block`,
      ).toBe(true);
    }
  });

  it("puts the selection ring outside the scoped preview", () => {
    expect(GALLERY_SOURCE).toContain("ring-2 ring-(--aw-primary)");
    expect(withoutComments(PREVIEW_SOURCE)).not.toMatch(
      /\bring-(?:\d|\(|\[)/,
    );
    expect(withoutComments(PREVIEW_SOURCE)).not.toMatch(/\boutline-/);
  });
});
