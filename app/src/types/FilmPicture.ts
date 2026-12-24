import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmPart } from "@shared/types/RunFilmPart";
import type { FilmPage } from "./FilmPage";
import type { FilmStyle } from "./FilmStyle";
import type { FilmTimeline } from "./FilmTimeline";

/** Everything a film's frames are drawn from, apart from the time. */
export interface FilmPicture {
  readonly film: RunFilm;
  /** A project run's workflows someone chose not to show. The closing card names them. */
  readonly leftOut: readonly RunFilmPart[];
  readonly timeline: FilmTimeline;
  readonly style: FilmStyle;
  /** Loaded pages of browser steps by step id; null for one with no picture kept. */
  readonly pages: ReadonlyMap<string, FilmPage | null>;
  /** Draw each scene as it ends, without motion. */
  readonly still: boolean;
}
