/** The Watch dialog's transport: where it is, and what moves it. */
export interface UseFilmPlayerResult {
  readonly timeMs: number;
  readonly playing: boolean;
  readonly speed: number;
  readonly setSpeed: (speed: number) => void;
  /** Play or pause; from the end, play again from the start. */
  readonly toggle: () => void;
  readonly pause: () => void;
  readonly seek: (timeMs: number) => void;
}
