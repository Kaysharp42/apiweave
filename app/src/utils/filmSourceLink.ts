import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmSourceLink } from "../types/FilmSourceLink";
import type { FilmTimeline } from "../types/FilmTimeline";

/**
 * Where a failed check of `step` leads: to the other step it read. Null when it
 * names none. A chapter only lists its steps, so one inside it needs every step
 * played.
 */
export function sourceLink(film: RunFilm, step: RunFilmStep | undefined, timeline: FilmTimeline, everyStep: boolean): FilmSourceLink | null {
  const source = step?.checks.find((check) => check.outcome === "failed" && check.sourceStepId !== undefined)?.sourceStepId;
  const index = source === step?.id ? -1 : film.steps.findIndex((candidate) => candidate.id === source);
  if (index === -1) return null;
  const inChapter = timeline.scenes.some((scene) => scene.kind === "chapter" && scene.steps.includes(index));
  return { step: index, name: film.steps[index]!.name, everyStep: everyStep || inChapter };
}
