import type { FigureItem } from "./FigureItem";

/** Run summaries as numbers, 2–4 to a row. */
export interface FigureStripProps {
  readonly items: readonly FigureItem[];
}
