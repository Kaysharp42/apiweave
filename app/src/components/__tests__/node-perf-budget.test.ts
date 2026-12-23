import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The canvas's paint budget (DESIGN.md §7.1).
 *
 * Glow cost is bounded by run concurrency, not node count, so every node at
 * rest must stay one opaque fill, one border and at most three shadow layers.
 * This scans the source for the properties that would break that — backdrop
 * blur, filters, drop shadows, will-change, observers, timers — and reads the
 * real slab shadow out of `base.css`, because the brief's whole point is that
 * the value, not a comment, is the contract.
 *
 * Not forbidden, deliberately:
 *   - `.filter(Boolean)` (BaseNode and four other node files) — the matcher
 *     requires `filter:` or `filter-`, not a method call;
 *   - `event.currentTarget.blur()` (GroupNode) — the matcher requires `blur-`;
 *   - `document.addEventListener` (the schema popover's open-only listeners).
 */

const ROOTS = ["nodes", "atoms/flow"].map((dir) =>
  join("src", "components", dir),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.(?:ts|tsx)$/.test(entry.name)) return [];
    if (/\.(?:test|spec)\./.test(entry.name)) return [];
    return [path];
  });
}

const FILES = [...ROOTS.flatMap(sourceFiles), join("src", "components", "CustomEdge.tsx")];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    // Not after a colon: `https://…` in a string literal is code, not a comment.
    .replace(/(?<!:)\/\/[^\n]*/g, "");
}

const FORBIDDEN =
  /\b(?:backdrop-[a-z]|blur-|drop-shadow|will-change)|\bfilter:|(?:^|\s|")filter-|\bnew (?:Resize|Intersection|Mutation)Observer\b|\bsetInterval\(/;

describe("node layer render budget", () => {
  for (const path of FILES) {
    const name = path.split("/").at(-1) ?? path;
    it(`${name} breaks none of the paint or JS budgets`, () => {
      const source = stripComments(readFileSync(path, "utf-8"));
      const matches = [...source.matchAll(new RegExp(FORBIDDEN.source, "g"))].map(
        (match) => match[0],
      );
      expect(matches, `${path} contains ${matches.join(", ")}`).toEqual([]);
    });
  }

  it("keeps the node slab's shadow to three layers, none blurred above 2px", () => {
    const base = stripComments(
      readFileSync(join("src", "styles", "base.css"), "utf-8"),
    );
    const declarations = [...base.matchAll(/--aw-shadow-node-raised:\s*([^;]+);/g)];

    // Light and dark. Interface themes re-derive the dark one from their tint
    // and shade, so there is no third declaration to check.
    expect(declarations.length).toBe(2);

    for (const [, value] of declarations) {
      const layers = (value ?? "")
        .split(",")
        .map((layer) => layer.trim())
        .filter(Boolean);
      expect(layers.length).toBeLessThanOrEqual(3);

      for (const layer of layers) {
        const lengths = layer
          .replace(/^inset\s+/, "")
          .match(
            /^(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?/,
          );
        expect(lengths, `unreadable shadow layer: ${layer}`).not.toBeNull();
        expect(Number(lengths?.[3]), `blur in ${layer}`).toBeLessThanOrEqual(2);
      }
    }
  });
});
