/** A saved run film. */
export interface FilmFile {
  readonly blob: Blob;
  /** With its dot: `.mp4` or `.webm`. */
  readonly extension: string;
}
