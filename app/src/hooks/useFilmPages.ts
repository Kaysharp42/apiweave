import { useEffect, useRef, useState } from "react";
import type { RunFilm } from "@shared/types/RunFilm";
import type { FilmPage } from "../types/FilmPage";
import { closeFilmPage, loadFilmPage } from "../utils/filmPages";

/** How many pages are held: the step before, the current one, and those after it, loaded ahead. */
const HELD = 4;
/** Wide enough for the player; a saved video loads its own. */
const FOOTAGE_WIDTH = 960;

type Pages = ReadonlyMap<string, FilmPage | null>;

/**
 * The pages of the browser steps around step `stepIndex`, by step id. Only a
 * few are held at a time: each decoded picture takes megabytes, and a run can
 * have hundreds.
 */
export function useFilmPages(film: RunFilm, workspaceId: string, stepIndex: number): Pages {
  const [pages, setPages] = useState<Pages>(new Map());
  const wantedRef = useRef<ReadonlySet<string>>(new Set());
  const loadingRef = useRef(new Set<string>());

  useEffect(() => {
    const steps = film.steps
      .slice(Math.max(0, stepIndex - 1))
      .filter((step) => step.screenshotId !== null || step.footageId !== null)
      .slice(0, HELD);
    const wanted = new Set(steps.map((step) => step.id));
    wantedRef.current = wanted;
    setPages((held) =>
      [...held.keys()].every((id) => wanted.has(id)) ? held : new Map([...held].filter(([id]) => wanted.has(id))),
    );
    for (const id of loadingRef.current) if (!wanted.has(id)) loadingRef.current.delete(id);
    for (const step of steps) {
      if (loadingRef.current.has(step.id)) continue;
      loadingRef.current.add(step.id);
      void loadFilmPage(workspaceId, step, FOOTAGE_WIDTH).then((page) => {
        if (wantedRef.current.has(step.id)) setPages((held) => new Map(held).set(step.id, page));
        else closeFilmPage(page);
      });
    }
  }, [film, workspaceId, stepIndex]);

  // Once a page has left the picture on screen, nothing draws it again.
  const shownRef = useRef<Pages>(pages);
  useEffect(() => {
    const kept = new Set(pages.values());
    for (const page of shownRef.current.values()) if (!kept.has(page)) closeFilmPage(page);
    shownRef.current = pages;
  }, [pages]);

  useEffect(
    () => () => {
      wantedRef.current = new Set();
      loadingRef.current.clear();
      for (const page of shownRef.current.values()) closeFilmPage(page);
      shownRef.current = new Map();
    },
    [],
  );

  return pages;
}
