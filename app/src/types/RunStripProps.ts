import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface RunStripProps {
  /** Oldest first: the newest mark sits at the right edge. */
  readonly marks: readonly RunOverviewMark[];
  /** How many marks a full strip holds. Every strip shares it, so the newest runs line up down a table. */
  readonly slots: number;
  /** What the strip belongs to, for its accessible name. */
  readonly label: string;
  /** A mark's tooltip and accessible name. */
  readonly describe: (mark: RunOverviewMark) => string;
  /** Opens the run behind a mark; marks without a run (a skip, a project run) are not clickable. */
  readonly onOpen?: (mark: RunOverviewMark) => void;
}
