import { describe, expect, it } from "vitest";
import changelog from "../../../CHANGELOG.md?raw";
import { parseReleaseNotes, releasesBetween } from "./releaseNotes";

const release = (version: string): string =>
  `## [${version}] — 2026-01-01\n\n### Fixed\n\n- **Fix ${version}.**\n\n`;

const FIXTURE = [
  "# Changelog\n\n## Unreleased\n\n### Added\n\n- Not yet.\n\n",
  release("1.10.0"),
  release("1.9.2"),
  release("1.9.1"),
  release("1.9.0"),
  "## Current — local-first desktop\n\n### Added\n\n- Undated.\n\n## Retired surface\n\n- Gone.\n",
].join("");

const versions = (from: string | null, to: string): string[] =>
  releasesBetween(parseReleaseNotes(FIXTURE), { from, to }).map(
    ({ version }) => version,
  );

describe("release notes", () => {
  it("reads numbered releases only, with their items", () => {
    const releases = parseReleaseNotes(FIXTURE);

    expect(releases.map(({ version }) => version)).toEqual([
      "1.10.0",
      "1.9.2",
      "1.9.1",
      "1.9.0",
    ]);
    expect(releases[3]?.categories).toEqual([
      { name: "Fixed", items: ["**Fix 1.9.0.**"] },
    ]);
  });

  it("selects every release after the previous one, by version number", () => {
    expect(versions("1.9.0", "1.10.0")).toEqual(["1.10.0", "1.9.2", "1.9.1"]);
    expect(versions(null, "1.9.2")).toEqual(["1.9.2"]);
  });

  it("loses no line of a numbered release in the real changelog", () => {
    const sections = changelog
      .split(/^(?=## )/m)
      .filter((section) => section.startsWith("## ["));
    const releases = parseReleaseNotes(changelog);
    expect(releases).toHaveLength(sections.length);

    const squash = (text: string): string =>
      text.replace(/^\s*(?:- |### )?/gm, "").replace(/\s+/g, "");
    releases.forEach(({ preamble, categories }, index) => {
      const source = sections[index]!.slice(sections[index]!.indexOf("\n"));
      const parsed = [
        preamble,
        ...categories.flatMap(({ name, items }) => [name, ...items]),
      ].join("\n");
      expect(squash(parsed)).toBe(squash(source));
    });
  });
});
