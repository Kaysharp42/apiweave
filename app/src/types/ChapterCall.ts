/** One line of a chapter's card: a step's name, and what it calls when that says more. */
export interface ChapterCall {
  readonly name: string;
  /** `POST /orders/{id}`, or empty. */
  readonly target: string;
}
