import type { ReleaseNotesCategory } from "./ReleaseNotesCategory";

/** A numbered release's section of CHANGELOG.md. */
export interface ReleaseNotes {
  readonly version: string;
  readonly date: string;
  /** Markdown before the first category, such as an upgrade note; may be empty. */
  readonly preamble: string;
  readonly categories: readonly ReleaseNotesCategory[];
}
