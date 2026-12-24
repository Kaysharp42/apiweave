import type { RunFilm } from "@shared/types/RunFilm";
import type { FilmStyle } from "./FilmStyle";
import type { FilmTimeline } from "./FilmTimeline";

/** Everything a film's frames are drawn from, apart from the time. */
export interface FilmPicture {
  readonly film: RunFilm;
  readonly timeline: FilmTimeline;
  readonly style: FilmStyle;
  /** Loaded screenshots by artifact id; null for one that is no longer kept. */
  readonly images: ReadonlyMap<string, ImageBitmap | null>;
  /** Draw each scene as it ends, without motion. */
  readonly still: boolean;
}
