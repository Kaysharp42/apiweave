/** A secret the branch's changes need from the people who merge it. Names only. */
export interface BranchReviewSecret {
  readonly name: string
  /**
   * `missing`: no value on this computer. `local`: a value here, and nothing on
   * the main branch asks for it yet, so teammates have to add their own.
   */
  readonly state: "missing" | "local"
}
