import { describe, expect, it } from "vitest";
import changelog from "../../../CHANGELOG.md?raw";
import pkg from "../../package.json";
import { compareVersions } from "@shared/utils/compareVersions";
import { parseReleaseNotes } from "../utils/releaseNotes";
import { APP_SETTINGS_SECTIONS } from "./appSettingsSections";
import { RELEASE_SETTINGS } from "./releaseSettings";

// What must be true before a release is tagged:
// docs/reference/release-and-updates.md.
describe("release content", () => {
  const released = parseReleaseNotes(changelog).map(({ version }) => version);
  const unreleased = changelog
    .split(/^(?=## )/m)
    .find((section) => section.startsWith("## [Unreleased]"));

  it("has a changelog section for the package version and every setting", () => {
    expect(released).toContain(pkg.version);
    for (const { version } of RELEASE_SETTINGS) {
      if (compareVersions(version, pkg.version) <= 0) {
        expect(released).toContain(version);
      } else {
        // Still to come. An empty Unreleased means it went out under another
        // number than the setting names.
        expect(unreleased).toMatch(/^- /m);
      }
    }
  });

  it("sends each setting, under its own id, to a settings page that exists", () => {
    const ids = RELEASE_SETTINGS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { section } of RELEASE_SETTINGS) {
      expect(Object.keys(APP_SETTINGS_SECTIONS)).toContain(section);
    }
  });
});
