import type { ReleaseSetting } from "../types/ReleaseSetting";

/**
 * The settings What's new offers to configure, by the release that added them.
 * Written by hand at release time (docs/reference/release-and-updates.md);
 * nothing is derived from the changelog's prose.
 */
export const RELEASE_SETTINGS: readonly ReleaseSetting[] = [
  {
    id: "storage.retention",
    version: "1.7.0",
    title: "Storage",
    description:
      "Choose how long to keep runs, screenshots, backups and logs. Screenshots of passed steps are now kept for the newest 10 runs of each workflow.",
    section: "storage",
  },
];
