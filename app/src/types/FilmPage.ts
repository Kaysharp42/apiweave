import type { BrowserFootage } from "@shared/types/BrowserFootage";

/** A browser step's page, ready to draw: its moving pictures, or its screenshot as the only one. */
export interface FilmPage {
  readonly durationMs: number;
  /** At least one, in order; each stands until the next. */
  readonly frames: readonly { readonly atMs: number; readonly image: ImageBitmap }[];
  readonly start: BrowserFootage["start"];
  readonly points: BrowserFootage["points"];
}
