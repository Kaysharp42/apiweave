/** One number in a `FigureStrip`. */
export interface FigureItem {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly meta?: string;
  /** The tone colour, reserved for a failure count above 0. */
  readonly tone?: "success" | "error" | "running";
}
