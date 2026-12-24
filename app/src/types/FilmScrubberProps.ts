import type { RunFilm } from "@shared/types/RunFilm";
import type { FilmTimeline } from "./FilmTimeline";

/** The film's position slider, marked where each step starts. */
export interface FilmScrubberProps {
  readonly film: RunFilm;
  readonly timeline: FilmTimeline;
  readonly timeMs: number;
  readonly label: string;
  readonly onSeek: (timeMs: number) => void;
}
