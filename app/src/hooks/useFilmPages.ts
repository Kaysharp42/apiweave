import { useEffect, useRef, useState } from "react";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "../types/FilmPage";
import { closeFilmPage, loadFilmPage } from "../utils/filmPages";

/** Wide enough for the player; a saved video loads its own. */
const FOOTAGE_WIDTH = 960;

type Pages = ReadonlyMap<string, FilmPage | null>;

/**
 * The pages of `steps`, by step id. Ask for only a few at a time: each decoded
 * picture takes megabytes, and a run can have hundreds. A page no longer asked
 * for is freed.
 */
export function useFilmPages(steps: readonly RunFilmStep[], workspaceId: string): Pages {
  const [pages, setPages] = useState<Pages>(new Map());
  const wantedRef = useRef<ReadonlySet<string>>(new Set());
  const loadingRef = useRef(new Set<string>());

  useEffect(() => {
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
  }, [steps, workspaceId]);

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
