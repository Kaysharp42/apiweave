/** What changed about a workflow's runs, in words: its last run failed, it got slower, or it flips between passing and failing. */
export interface RunPaceChange {
  readonly kind: "failing" | "slower" | "flaky";
  readonly text: string;
}
