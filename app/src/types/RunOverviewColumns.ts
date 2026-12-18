/**
 * The column tracks of Home's run table, sized from what its rows hold. A column
 * nothing in the table fills is absent from both templates, and rows leave its
 * cell out, so it holds no empty space.
 */
export interface RunOverviewColumns {
  readonly strip: boolean;
  readonly lastRun: boolean;
  readonly usual: boolean;
  readonly change: boolean;
  /** `grid-template-columns` under the table's `@4xl` breakpoint. */
  readonly narrow: string;
  /** `grid-template-columns` from the `@4xl` breakpoint. */
  readonly wide: string;
}
