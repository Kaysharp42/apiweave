import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "../types/FilmPage";

/** How a browser step's moving pictures fit in its scene. */

/** Before they move: the pointer goes to where the step acts. */
const LEAD_MS = 600;
/** The most a step plays for; a longer one is sped up to fit. */
const LONGEST_MS = 5_000;
/** Still on the last picture, to read what the step led to. */
const HOLD_MS: Readonly<Record<RunFilmStep["outcome"], number>> = { passed: 1_100, failed: 3_500, "not-run": 0 };

/** The time a step's footage needs, before it is loaded: 0 without any. */
export function footageSceneMs(step: RunFilmStep): number {
  return step.footageId === null ? 0 : LEAD_MS + Math.min(step.durationMs, LONGEST_MS) + HOLD_MS[step.outcome];
}

/** Turns a moment of the footage into one of the scene. Played as it happened, or faster when the scene is shorter. */
export function sceneTimeOf(page: FilmPage, step: RunFilmStep, sceneMs: number): (atMs: number) => number {
  if (page.frames.length === 1 && page.points.length === 0) return () => 0;
  const room = Math.max(1, sceneMs - LEAD_MS - HOLD_MS[step.outcome]);
  const speed = Math.max(1, page.durationMs / room);
  return (atMs) => LEAD_MS + atMs / speed;
}
