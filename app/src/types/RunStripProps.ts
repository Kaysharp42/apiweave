import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface RunStripProps {
  /** Oldest first: the newest mark sits at the right edge. */
  readonly marks: readonly RunOverviewMark[];
  /** How many marks a full strip holds. Every strip shares it, so the newest runs line up down a table. */
  readonly slots: number;
  /** What the strip belongs to, for its accessible name. */
  readonly label: string;
  /** What changed about the row, in words, for its accessible name; absent when nothing did. */
  readonly note?: string | undefined;
  /** How long the row's passes usually take; a mark's height is its duration against this. Null scales to the strip's own median. */
  readonly usualMs: number | null;
  /** Indexes of the passes that were slower than usual: drawn amber, and named in the mark's own text. */
  readonly slow?: ReadonlySet<number>;
  /** A mark's tooltip and accessible name. */
  readonly describe: (mark: RunOverviewMark) => string;
  /** Opens the run behind a mark; marks without a run (a skip, a project run) are not clickable. */
  readonly onOpen?: (mark: RunOverviewMark) => void;
}
