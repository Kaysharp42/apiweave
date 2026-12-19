import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const read = (path: string): string =>
  readFileSync(path, "utf-8").replace(/\r\n/g, "\n");

const stripComments = (css: string): string =>
  css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("universal rules", () => {
  it("preflight is Tailwind's plus one line", () => {
    const upstream = read(join("node_modules", "tailwindcss", "preflight.css"));
    const local = read(join("src", "styles", "preflight.css"));
    const RESET = "  border: 0 solid; /* 3 */\n";
    const HAIRLINE =
      "  border-color: rgb(var(--aw-tint-rgb) / var(--aw-a-border)); /* APIWeave: the theme hairline, not currentcolor */\n";

    expect(local.split(HAIRLINE).length).toBe(2);
    expect(local.indexOf(HAIRLINE)).toBe(
      local.indexOf(RESET) + RESET.length,
    );
    expect(
      local.replace(HAIRLINE, ""),
      "Tailwind's preflight changed: re-copy node_modules/tailwindcss/preflight.css to src/styles/preflight.css and re-add the border-color line",
    ).toBe(upstream);
  });

  it("has no other universal border or transition rule", () => {
    const index = stripComments(read(join("src", "index.css")));
    const base = stripComments(read(join("src", "styles", "base.css")));

    expect(index).not.toContain("border-color: rgb(var(--aw-tint-rgb)");
    expect(index).toContain('@import "./styles/preflight.css" layer(base);');
    expect(index).not.toMatch(/@import\s+"tailwindcss"[\s;]/);

    expect(base).not.toContain("transition-duration");

    const RM =
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{\s*transition-property: background-color, border-color, color;\s*\}\s*\}/;
    expect(base).toMatch(RM);
    expect(base.replace(RM, "")).not.toContain("transition-property");
  });

  it("puts every duration-* with a transition* utility", () => {
    const files = readdirSync("src", { recursive: true })
      .map(String)
      .filter(
        (f) =>
          /\.(ts|tsx)$/.test(f) &&
          !f.includes("__tests__") &&
          !/\.test\.tsx?$/.test(f),
      );
    const DURATION =
      /(?:^|\s)(?:[\w-]+:)*duration-(?:\d|\[|\(|aw-|chrome-|instant\b|settle\b)/;
    const TRANSITION =
      /(?:^|\s)(?:[\w-]+:)*transition(?!-none(?:\s|$))(?:-\S+)?(?=\s|$)/;
    const offenders: string[] = [];
    let matched = 0;

    for (const file of files) {
      const path = join("src", file);
      const src = readFileSync(path, "utf-8")
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
        .replace(/^\s*\/\/.*$/gm, "");
      for (const m of src.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
        const literal = m[1] ?? m[2] ?? m[3] ?? "";
        if (!DURATION.test(literal)) continue;
        matched++;
        if (!TRANSITION.test(literal)) {
          const line = src.slice(0, m.index).split("\n").length;
          offenders.push(`${path.replace(/\\/g, "/")}:${line}`);
        }
      }
    }

    expect(matched).toBeGreaterThan(40);
    expect(
      offenders,
      "a duration-* without a transition* utility in the same class string falls back to transition-property: all",
    ).toEqual([]);
  });
});
