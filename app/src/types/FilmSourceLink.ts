/** The link under a failed check, to the step it read. */
export interface FilmSourceLink {
  /** Index into the film's steps. */
  readonly step: number;
  readonly name: string;
  /** What "Every step" has to be for that step to have a scene of its own. */
  readonly everyStep: boolean;
}
