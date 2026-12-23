/** What a run history delete confirmation is about: one run, or the whole list. */
export type RunDeleteTarget =
  { readonly kind: "run"; readonly runId: string } | { readonly kind: "clear" };
