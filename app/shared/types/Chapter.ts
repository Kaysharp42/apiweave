/** A group of related steps that auto-layout found: what a Map folds into one card. */
export interface Chapter {
  readonly name: string
  /** In reading order. */
  readonly nodeIds: readonly string[]
}
