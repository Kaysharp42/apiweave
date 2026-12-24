import { useCallback, useEffect, useRef, useState } from "react";
import type { RunFilm } from "@shared/types/RunFilm";
import type { FilmPicture } from "../types/FilmPicture";
import type { UseFilmExportResult } from "../types/UseFilmExportResult";
import { downloadBlob } from "../utils/downloadFile";
import { exportFilm, NoVideoEncoderError } from "../utils/exportFilm";
import { loadFilmPage } from "../utils/filmPages";

/** `checkout-2026-12-24`: what the video is of and when it ran, so a folder of them can be told apart. */
export function filmFileName({ title, startedAt }: Pick<RunFilm, "title" | "startedAt">): string {
  const name = title
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return [name || "apiweave-run", ...(startedAt === null ? [] : [startedAt.slice(0, 10)])].join("-");
}

/** Saves the film as it plays now, with its grouping. Closing the player stops it. */
export function useFilmExport(picture: Omit<FilmPicture, "pages">, workspaceId: string): UseFilmExportResult {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runningRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    runningRef.current?.abort();
    runningRef.current = null;
    setProgress(null);
  }, []);

  useEffect(() => () => runningRef.current?.abort(), []);

  const save = useCallback(() => {
    if (runningRef.current !== null) return;
    const running = new AbortController();
    runningRef.current = running;
    setError(null);
    setProgress(0);
    exportFilm({
      // A saved video always moves: whoever watches it did not ask for less motion.
      picture: { ...picture, still: false },
      loadPage: (step) => loadFilmPage(workspaceId, step),
      signal: running.signal,
      // A cancelled export can report once more before it stops.
      onProgress: (share) => {
        if (runningRef.current === running) setProgress(share);
      },
    })
      .then(({ blob, extension }) => downloadBlob(`${filmFileName(picture.film)}${extension}`, blob))
      .catch((cause: unknown) => {
        if (running.signal.aborted) return;
        setError(cause instanceof NoVideoEncoderError ? "This computer cannot make a video file." : "The video could not be saved.");
      })
      .finally(() => {
        if (runningRef.current !== running) return;
        runningRef.current = null;
        setProgress(null);
      });
  }, [picture, workspaceId]);

  return { progress, error, save, cancel };
}
