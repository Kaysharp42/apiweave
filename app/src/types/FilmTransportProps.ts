import type { RefObject } from "react";
import type { UseFilmPlayerResult } from "./UseFilmPlayerResult";

/** The Watch dialog's play controls. */
export interface FilmTransportProps {
  readonly player: UseFilmPlayerResult;
  readonly totalMs: number;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  /** Set around the play button, for whoever has to give it the focus back. */
  readonly playRef: RefObject<HTMLSpanElement | null>;
}
