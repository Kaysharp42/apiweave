import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "../types/FilmPage";

/** How a browser step's moving pictures fit in its scene. */

/** Before they move: the pointer goes to where the step acts. */
const LEAD_MS = 600;
/** The most a step plays for; a longer one is sped up to fit. */
const LONGEST_MS = 5_000;
/** Still on the last picture, to read what the step led to. */
const HOLD_MS: Readonly<Record<RunFilmStep["outcome"], number>> = { passed: 1_100, failed: 3_500, "not-run": 0 };
/** A quick step leads to little that is new to read: only long enough to see it act. */
const QUICK_HOLD_MS = 500;
const QUICK_STEP_MS = 1_000;

/** A passed browser step that was soon over and checked nothing, such as a key press. */
export function isQuickStep(step: RunFilmStep): boolean {
  return step.type === "browser" && step.outcome === "passed" && step.checks.length === 0 && step.durationMs <= QUICK_STEP_MS;
}

function holdMs(step: RunFilmStep): number {
  return isQuickStep(step) ? QUICK_HOLD_MS : HOLD_MS[step.outcome];
}

/** The time a step's footage needs, before it is loaded: 0 without any. */
export function footageSceneMs(step: RunFilmStep): number {
  return step.footageId === null ? 0 : LEAD_MS + Math.min(step.durationMs, LONGEST_MS) + holdMs(step);
}

/** Turns a moment of the footage into one of the scene. Played as it happened, or faster when the scene is shorter. */
export function sceneTimeOf(page: FilmPage, step: RunFilmStep, sceneMs: number): (atMs: number) => number {
  if (page.frames.length === 1 && page.points.length === 0) return () => 0;
  const room = Math.max(1, sceneMs - LEAD_MS - holdMs(step));
  const speed = Math.max(1, page.durationMs / room);
  return (atMs) => LEAD_MS + atMs / speed;
}
