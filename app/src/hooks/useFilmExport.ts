import { useCallback, useEffect, useRef, useState } from "react";
import type { FilmPicture } from "../types/FilmPicture";
import type { UseFilmExportResult } from "../types/UseFilmExportResult";
import { downloadBlob } from "../utils/downloadFile";
import { exportFilm, NoVideoEncoderError } from "../utils/exportFilm";
import { loadFilmImage } from "../utils/filmImages";

/** Saves the film as it plays now: its theme and its grouping. Closing the player stops it. */
export function useFilmExport(picture: Omit<FilmPicture, "images">, workspaceId: string): UseFilmExportResult {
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
      loadImage: (artifactId) => loadFilmImage(workspaceId, artifactId),
      signal: running.signal,
      // A cancelled export can report once more before it stops.
      onProgress: (share) => {
        if (runningRef.current === running) setProgress(share);
      },
    })
      .then(({ blob, extension }) => downloadBlob(`apiweave-run-${picture.film.runId}${extension}`, blob))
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
