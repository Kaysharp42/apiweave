/** The two branches of a merge of one into the other, as the merge view names them. */
export interface MergeSides {
  /** The open branch: the engine's `ours`. */
  readonly ours: string;
  /** The branch coming in: the engine's `theirs`. */
  readonly theirs: string;
}
