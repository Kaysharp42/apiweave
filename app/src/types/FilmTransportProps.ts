import type { UseFilmPlayerResult } from "./UseFilmPlayerResult";

/** The Watch dialog's play controls. */
export interface FilmTransportProps {
  readonly player: UseFilmPlayerResult;
  readonly totalMs: number;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}
