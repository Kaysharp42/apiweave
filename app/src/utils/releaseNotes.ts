import { compareVersions } from "@shared/utils/compareVersions";
import type { ReleaseInterval } from "@shared/types/ReleaseInterval";
import type { ReleaseNotes } from "../types/ReleaseNotes";
import { isInReleaseRange } from "./releaseRange";

/** Only numbered releases: Unreleased and the retired notes never match. */
const RELEASE_HEADING = /^## \[(\d+\.\d+\.\d+)\] — (.+)$/;

/** A bullet starts an item, and so does unindented prose after a blank line. */
function parseItems(lines: readonly string[]): string[] {
  const items: string[][] = [];
  let afterBlank = false;
  for (const line of lines) {
    const bullet = line.startsWith("- ");
    if (bullet || items.length === 0 || (afterBlank && /^\S/.test(line))) {
      items.push([bullet ? line.slice(2) : line]);
    } else {
      items.at(-1)?.push(line.replace(/^ {1,2}/, ""));
    }
    afterBlank = line.trim() === "";
  }
  return items.map((item) => item.join("\n").trim()).filter(Boolean);
}

export function parseReleaseNotes(changelog: string): ReleaseNotes[] {
  return changelog
    .replace(/\r\n/g, "\n")
    .split(/^(?=## )/m)
    .flatMap((section) => {
      const headingEnd = section.indexOf("\n");
      const match = RELEASE_HEADING.exec(section.slice(0, headingEnd));
      const [, version, date] = match ?? [];
      if (version === undefined || date === undefined) return [];
      const [preamble = "", ...blocks] = section
        .slice(headingEnd + 1)
        .split(/^### /m);
      const categories = blocks.map((block) => {
        const [name = "", ...lines] = block.split("\n");
        return { name: name.trim(), items: parseItems(lines) };
      });
      return [
        { version, date: date.trim(), preamble: preamble.trim(), categories },
      ];
    });
}

/** The releases an upgrade covered, newest first. */
export function releasesBetween(
  releases: readonly ReleaseNotes[],
  range: Pick<ReleaseInterval, "from" | "to">,
): ReleaseNotes[] {
  return releases
    .filter((release) => isInReleaseRange(release.version, range))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** An item's bold lead, or its first line, as plain text for a one-line preview. */
export function releaseItemLead(item: string): string {
  const lead = /^\*\*([\s\S]+?)\*\*/.exec(item)?.[1] ?? item.split("\n", 1)[0]!;
  return lead
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?kbd>|\*\*|`|\\(?=[<>])/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.:]$/, "");
}
