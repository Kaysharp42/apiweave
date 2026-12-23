import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * Quiet at rest (DESIGN.md §7, findings 1–2).
 *
 * Status hues used to be identity: a GET node had a green cap and tile before
 * anything ran, a DELETE node red, a delay amber. This guard keeps kind out of
 * the colour channel and keeps status colour to run state, outcome chips and
 * the assertion sockets. Method hues are words on the canvas now, never a
 * token; a status token may still spell an error or warning *line*, but not a
 * wash or a border.
 *
 * Comments are stripped before the scan: prose that names a token — the HTTP
 * node's old method comment, for one — is not a use.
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

const FILES = ROOTS.flatMap(sourceFiles);

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    // Not after a colon: `https://…` in a string literal is code, not a comment.
    .replace(/(?<!:)\/\/[^\n]*/g, "");
}

const METHOD_PATTERN = /\b(?:text|bg|border|ring|fill|stroke|outline)-method-|--aw-method-/g;
const STATUS_PATTERN = /status-(?:success|error|warning|running|info)\b|--aw-branch-edge/g;

/**
 * The match, grown to the token it sits in (`text-status-error`, not
 * `status-error`), so an allow-list can name a whole class. A paren or a slash
 * stops the growth: `bg-status-info/10` keeps its utility name and a
 * `var(--aw-status-x)` keeps the token name.
 */
function matchedTokens(source: string, pattern: RegExp): string[] {
  const tokens: string[] = [];
  for (const match of source.matchAll(pattern)) {
    if (match.index === undefined) continue;
    let start = match.index;
    let end = match.index + match[0].length;
    while (start > 0 && /[\w:!-]/.test(source[start - 1]!)) start--;
    while (end < source.length && /[\w:!-]/.test(source[end]!)) end++;
    tokens.push(source.slice(start, end));
  }
  return tokens;
}

/** Files where run state legitimately lives: the state matrix and its plates. */
const STATUS_ALLOWED_FILES = new Set([
  "BaseNode.tsx",
  "NodeRunStrip.tsx",
  "NodeBoundary.tsx",
  "NodeChip.tsx",
  "SocketLabel.tsx",
]);

/** Error and warning copy is content, not decoration — allowed anywhere. */
const ALLOWED_INK = new Set([
  "text-status-error",
  "hover:text-status-error!",
  "text-status-warning",
]);

/**
 * The remaining real uses, as whole matched substrings. A new entry needs a
 * reason next to it. The lists are in their post-sweep shape.
 */
const LEGITIMATE: Record<string, string[]> = {
  // The invalid field's error edge and its error focus ring: a field's
  // validity state, not decoration on the node (brief §4.5).
  "nodeControlClasses.ts": ["--aw-status-error", "inset-ring-status-error"],
  // The pass/fail socket colours and a passed row's glyph.
  "AssertionNode.tsx": [
    "--aw-status-error",
    "--aw-status-success",
    "text-status-success",
  ],
  // A passed sub-workflow's glyph.
  "CallWorkflowNode.tsx": ["text-status-success"],
  // A chapter's step marks, neutral until each step has run.
  "ChapterCard.tsx": ["bg-status-error", "bg-status-running", "bg-status-success", "bg-status-warning"],
};

/**
 * Files still wearing the old kind hues, empty since the last wave-1 slice.
 * The mechanism stays so the next sweep can stage a file, but the assertion
 * below keeps it from silently growing back into a place to hide violations.
 */
const PENDING: Record<string, true> = {};

function violations(path: string): string[] {
  const file = basename(path);
  const source = stripComments(readFileSync(path, "utf-8"));
  const tokens = [
    ...(STATUS_ALLOWED_FILES.has(file) ? [] : matchedTokens(source, STATUS_PATTERN)),
    ...matchedTokens(source, METHOD_PATTERN),
  ];
  return [...new Set(tokens.filter((token) => !ALLOWED_INK.has(token)))].sort();
}

describe("node layer stays quiet at rest", () => {
  it("finds the node sources to scan", () => {
    expect(FILES.length).toBeGreaterThan(20);
  });

  it("has no pending files left", () => {
    // Wave 1 is done: nothing may be excused from the guard. A file that comes
    // back here is a regression the scan should be failing on, not hiding.
    expect(Object.keys(PENDING)).toEqual([]);
  });

  it("keeps kind and status hues off every non-pending file", () => {
    const failures = FILES.flatMap((path) => {
      const file = basename(path);
      if (PENDING[file]) return [];
      const found = violations(path);
      const allowed = [...(LEGITIMATE[file] ?? [])].sort();
      if (JSON.stringify(found) === JSON.stringify(allowed)) return [];
      return [`${file}: found [${found.join(", ")}], allowed [${allowed.join(", ")}]`];
    });

    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("still fails every pending file, so each slice removes its own entry", () => {
    for (const file of Object.keys(PENDING)) {
      const path = FILES.find((candidate) => candidate.endsWith(`/${file}`));
      expect(path, `${file} is not in the scan`).toBeDefined();
      // "Clean" means down to its legitimate uses, not empty: AssertionNode
      // and CallWorkflowNode keep real ones after their sweep.
      expect(
        violations(path!),
        `${file} is clean — remove it from PENDING`,
      ).not.toEqual([...(LEGITIMATE[file] ?? [])].sort());
    }
  });
});
