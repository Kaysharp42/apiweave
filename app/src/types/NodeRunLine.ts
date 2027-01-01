/**
 * One line of node copy, split into an emphasised operation and a muted
 * argument: `POST` + `api.shop.dev/auth/login`, `200` + `OK`, `2 passed`.
 *
 * The split is supplied by the caller rather than inferred from the string,
 * because no rule holds across the vocabulary — `200 OK` splits after the
 * status code, `checking 2 assertions` does not split at all, and a URL
 * containing a space would break any whitespace heuristic.
 */
export interface NodeRunLine {
  /** Emphasised leading text, in `--aw-text-primary`. */
  operation: string;
  /** Muted remainder, in `--aw-text-secondary`. Omit for a single-part line. */
  argument?: string;
  /**
   * The operation is a figure — a status code, count or duration — and is set
   * in DM Sans 600 with tabular figures instead of mono. The argument then
   * reads as prose; a non-figure line keeps both parts in mono.
   */
  figure?: boolean;
  /**
   * The *argument* is the figure and the operation is the verb, so the line
   * reads "waits 1.5s": the verb stays the emphasised mono word and the
   * duration carries the DM Sans 600 tabular figure treatment. Ignored when
   * `figure` is set.
   */
  argumentFigure?: boolean;
  /**
   * The line is a sentence or noun phrase rather than code, so it is set in
   * DM Sans instead of mono ("Waits for all branches", "final step"). Prose
   * is explanatory copy, so it takes secondary ink.
   */
  prose?: boolean;
  /** Wrap to at most two lines with the whole sentence in the title. */
  wrap?: boolean;
}
