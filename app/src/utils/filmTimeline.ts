import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmScene } from "../types/FilmScene";
import type { FilmTimeline } from "../types/FilmTimeline";
import { footageSceneMs } from "./filmFootage";

/**
 * When each part of a run film is on screen.
 *
 * Real time does not work: requests are over before anyone reads them, and
 * waits are dead air. Each step gets the time its content takes to read, or its
 * moving pictures to play, and a failure gets the most. Its real duration is written on screen instead.
 */

const OPENING_MS = 2_400;
const CLOSING_MS = 6_000;
const PASSED_MS = 1_800;
/** Extra for each check there is to read, for the first few. */
const PER_CHECK_MS = 450;
const TIMED_CHECKS = 5;
const FAILED_MS = 5_500;
const CHAPTER_MS = 2_600;

/** Above this many steps, passed chapters play as one scene each. */
export const GROUP_ABOVE_STEPS = 40;

function stepLength(step: RunFilmStep): number {
  const base = step.outcome === "failed" ? FAILED_MS : PASSED_MS;
  return Math.max(base + PER_CHECK_MS * Math.min(step.checks.length, TIMED_CHECKS), footageSceneMs(step));
}

/** Neighbouring steps of one chapter that all passed. */
function passedRuns(steps: readonly RunFilmStep[]): number[][] {
  const runs: number[][] = [];
  steps.forEach((step, index) => {
    if (step.outcome === "not-run") return;
    const last = runs.at(-1);
    const previous = last === undefined ? undefined : steps[last[0]!];
    const joins =
      previous !== undefined &&
      step.chapter !== null &&
      previous.chapter === step.chapter &&
      previous.outcome === "passed" &&
      step.outcome === "passed";
    if (joins) last!.push(index);
    else runs.push([index]);
  });
  return runs;
}

/** Whether a film is long enough for its passed chapters to be shortened. */
export function isGroupable(film: RunFilm): boolean {
  const ran = film.steps.filter((step) => step.outcome !== "not-run").length;
  return ran > GROUP_ABOVE_STEPS && passedRuns(film.steps).some((run) => run.length > 1);
}

export function buildFilmTimeline(film: RunFilm, everyStep: boolean): FilmTimeline {
  const grouped = !everyStep && isGroupable(film);
  const parts: Omit<FilmScene, "startMs">[] = [{ kind: "opening", lengthMs: OPENING_MS, steps: [] }];
  for (const run of passedRuns(film.steps)) {
    if (grouped && run.length > 1) parts.push({ kind: "chapter", lengthMs: CHAPTER_MS, steps: run });
    else for (const index of run) parts.push({ kind: "step", lengthMs: stepLength(film.steps[index]!), steps: [index] });
  }
  parts.push({ kind: "closing", lengthMs: CLOSING_MS, steps: [] });

  let startMs = 0;
  const scenes = parts.map((part) => {
    const scene = { ...part, startMs };
    startMs += part.lengthMs;
    return scene;
  });
  return { scenes, totalMs: startMs };
}

/** The scene on screen at `timeMs`; the last one from its start to the end. */
export function sceneIndexAt(timeline: FilmTimeline, timeMs: number): number {
  const next = timeline.scenes.findIndex((scene) => scene.startMs > timeMs);
  return next === -1 ? timeline.scenes.length - 1 : Math.max(0, next - 1);
}
