import type { FilmScene } from "./FilmScene";

/** A run film laid out in time. */
export interface FilmTimeline {
  readonly scenes: readonly FilmScene[];
  readonly totalMs: number;
}
