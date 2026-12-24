import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmScene } from "../types/FilmScene";

/** The browser step whose page a scene shows: its own, the last one a chapter has a screenshot of, or on the last card the first that failed. Null for none. */
export function pictureStep(film: RunFilm, scene: FilmScene): RunFilmStep | null {
  if (scene.kind === "closing") return film.steps.find((step) => step.type === "browser" && step.outcome === "failed" && step.screenshotId !== null) ?? null;
  const steps = scene.steps.map((index) => film.steps[index]!).filter((step) => step.type === "browser");
  if (scene.kind === "chapter") return steps.findLast((step) => step.screenshotId !== null) ?? null;
  return steps.find((step) => step.screenshotId !== null || step.footageId !== null) ?? null;
}

/** What a chapter is called: its workflow in a project's film, its group of steps in a run's. */
export function chapterName(film: RunFilm, step: RunFilmStep): string {
  return film.project === null ? (step.chapter ?? "") : film.parts[step.part]!.name;
}
