import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "./FilmPage";
import type { FilmPicture } from "./FilmPicture";

/** What to save, and how to follow or stop it. */
export interface FilmExportOptions {
  readonly picture: Omit<FilmPicture, "pages">;
  /** A browser step's page; null when no picture of it is kept. The export closes it. */
  readonly loadPage: (step: RunFilmStep) => Promise<FilmPage | null>;
  /** Aborting makes the export reject with the signal's reason. */
  readonly signal: AbortSignal;
  /** From 0 to 1. */
  readonly onProgress: (share: number) => void;
}
