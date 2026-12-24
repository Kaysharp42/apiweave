/** A rectangle of a film's frame, in the frame's own 1280 by 720 units. */
export interface FilmBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
