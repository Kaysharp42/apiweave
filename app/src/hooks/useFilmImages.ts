import { useEffect, useRef, useState } from "react";
import type { RunFilm } from "@shared/types/RunFilm";
import { loadFilmImage } from "../utils/filmImages";

/** How many screenshots after the current one are loaded ahead. */
const AHEAD = 4;

/**
 * The screenshots around step `stepIndex`. Only a few are held at a time: each
 * decoded picture takes megabytes, and a run can have hundreds.
 */
export function useFilmImages(
  film: RunFilm,
  workspaceId: string,
  stepIndex: number,
): ReadonlyMap<string, ImageBitmap | null> {
  const [images, setImages] = useState<ReadonlyMap<string, ImageBitmap | null>>(new Map());
  const wantedRef = useRef<ReadonlySet<string>>(new Set());
  const loadingRef = useRef(new Set<string>());

  useEffect(() => {
    const wanted = new Set(
      film.steps
        .slice(Math.max(0, stepIndex - 1))
        .flatMap((step) => (step.screenshotId === null ? [] : [step.screenshotId]))
        .slice(0, AHEAD + 2),
    );
    wantedRef.current = wanted;
    setImages((held) =>
      [...held.keys()].every((id) => wanted.has(id)) ? held : new Map([...held].filter(([id]) => wanted.has(id))),
    );
    for (const id of wanted) {
      if (loadingRef.current.has(id)) continue;
      loadingRef.current.add(id);
      void loadFilmImage(workspaceId, id).then((image) => {
        if (wantedRef.current.has(id)) setImages((held) => new Map(held).set(id, image));
        else loadingRef.current.delete(id);
      });
    }
    for (const id of loadingRef.current) if (!wanted.has(id)) loadingRef.current.delete(id);
  }, [film, workspaceId, stepIndex]);

  return images;
}
