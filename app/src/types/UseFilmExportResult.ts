/** Saving a run film as a file. */
export interface UseFilmExportResult {
  /** From 0 to 1 while a video is being made, otherwise null. */
  readonly progress: number | null;
  readonly error: string | null;
  readonly save: () => void;
  readonly cancel: () => void;
}
