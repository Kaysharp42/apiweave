import type { RunFilm } from "@shared/types/RunFilm";

/** The film with only the workflows in `kept`, by their place in it. Its result stays the whole project run's. */
export function pickFilmParts(film: RunFilm, kept: ReadonlySet<number>): RunFilm {
  if (film.parts.every((_, part) => kept.has(part))) return film;
  const places = new Map([...film.parts.keys()].filter((part) => kept.has(part)).map((part, place) => [part, place]));
  return {
    ...film,
    parts: film.parts.filter((_, part) => kept.has(part)),
    steps: film.steps.flatMap((step) => {
      const part = places.get(step.part);
      return part === undefined ? [] : [{ ...step, part }];
    }),
  };
}
