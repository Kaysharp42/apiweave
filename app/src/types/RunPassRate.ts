/** How many of a workflow's decided recent runs passed. */
export interface RunPassRate {
  readonly percent: number;
  readonly passed: number;
  readonly total: number;
  readonly tone: "success" | "warning" | "error";
}
