import type { FilmPicture } from "./FilmPicture";

/** The film's picture at one moment. */
export interface FilmCanvasProps {
  readonly picture: FilmPicture;
  readonly timeMs: number;
  /** What is on screen, in words. */
  readonly label: string;
}
