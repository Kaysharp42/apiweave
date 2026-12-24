import type { FilmPicture } from "./FilmPicture";

/** What to save, and how to follow or stop it. */
export interface FilmExportOptions {
  readonly picture: Omit<FilmPicture, "images">;
  /** A step's screenshot by artifact id; null when it is no longer kept. */
  readonly loadImage: (artifactId: string) => Promise<ImageBitmap | null>;
  /** Aborting makes the export reject with the signal's reason. */
  readonly signal: AbortSignal;
  /** From 0 to 1. */
  readonly onProgress: (share: number) => void;
}
