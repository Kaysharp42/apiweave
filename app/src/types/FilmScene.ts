/** One stretch of a run film. `steps` index into the film's steps. */
export interface FilmScene {
  readonly kind: "opening" | "step" | "chapter" | "closing";
  readonly startMs: number;
  readonly lengthMs: number;
  /** One step, passed steps of one workflow for a chapter, or none for the cards. */
  readonly steps: readonly number[];
}
