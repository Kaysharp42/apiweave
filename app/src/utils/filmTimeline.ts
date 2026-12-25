import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmScene } from "../types/FilmScene";
import type { FilmTimeline } from "../types/FilmTimeline";
import { footageSceneMs, isQuickStep } from "./filmFootage";

/**
 * When each part of a run film is on screen.
 *
 * Real time does not work: requests are over before anyone reads them, and
 * waits are dead air. Each step gets the time its content takes to read, or its
 * moving pictures to play, and a failure gets the most. Its real duration is written on screen instead.
 */

const OPENING_MS = 3_200;
const CLOSING_MS = 6_000;
const PASSED_MS = 1_800;
const QUICK_MS = 1_200;
/** Extra for each check there is to read, for the first few. */
const PER_CHECK_MS = 450;
const TIMED_CHECKS = 5;
const FAILED_MS = 5_500;
/** A project's scenes hold more: a whole workflow each, and at the end all of them. */
const CHAPTER_MS = 3_600;
const PROJECT_CLOSING_MS = 9_000;

/** Above this many steps, a browser workflow in a project's film stops moving. */
const MOVING_WORKFLOW_STEPS = 40;

function ranSteps(steps: readonly RunFilmStep[]): number {
  return steps.filter((step) => step.outcome !== "not-run").length;
}

function stepLength(step: RunFilmStep): number {
  const base = step.outcome === "failed" ? FAILED_MS : isQuickStep(step) ? QUICK_MS : PASSED_MS;
  return Math.max(base + PER_CHECK_MS * Math.min(step.checks.length, TIMED_CHECKS), footageSceneMs(step));
}

/** The steps that ran, each by itself. */
function singleSteps({ steps }: RunFilm): number[][] {
  return steps.flatMap((step, index) => (step.outcome === "not-run" ? [] : [[index]]));
}

/**
 * The same, with a workflow's neighbouring passed steps together. A step with
 * moving pictures stays by itself so that they play, unless its workflow is long.
 */
function passedRuns({ parts, steps }: RunFilm): number[][] {
  const plays = parts.map((_, part) => ranSteps(steps.filter((step) => step.part === part)) <= MOVING_WORKFLOW_STEPS);
  const moves = (step: RunFilmStep): boolean => step.footageId !== null && plays[step.part]!;
  const runs: number[][] = [];
  steps.forEach((step, index) => {
    if (step.outcome === "not-run") return;
    const last = runs.at(-1);
    const previous = last === undefined ? undefined : steps[last[0]!];
    const joins =
      previous !== undefined &&
      previous.part === step.part &&
      previous.outcome === "passed" &&
      step.outcome === "passed" &&
      !moves(previous) &&
      !moves(step);
    if (joins) last!.push(index);
    else runs.push([index]);
  });
  return runs;
}

/** Whether passed steps can share a scene: only in a project's film, which is an overview. A run's always plays every step. */
export function isGroupable(film: RunFilm): boolean {
  return film.project !== null && passedRuns(film).some((run) => run.length > 1);
}

export function buildFilmTimeline(film: RunFilm, everyStep: boolean): FilmTimeline {
  const runs = !everyStep && isGroupable(film) ? passedRuns(film) : singleSteps(film);
  const parts: Omit<FilmScene, "startMs">[] = [{ kind: "opening", lengthMs: OPENING_MS, steps: [] }];
  for (const run of runs) {
    if (run.length > 1) parts.push({ kind: "chapter", lengthMs: CHAPTER_MS, steps: run });
    else parts.push({ kind: "step", lengthMs: stepLength(film.steps[run[0]!]!), steps: run });
  }
  parts.push({ kind: "closing", lengthMs: film.project === null ? CLOSING_MS : PROJECT_CLOSING_MS, steps: [] });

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
