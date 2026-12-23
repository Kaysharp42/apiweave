/**
 * What an edge wrapping to a lower row cannot work out from its own two ends:
 * where the empty space between the rows is.
 */
export interface RowRoute {
  /** The run along a gap between the two rows: the only one, unless `back` is set. */
  gapY: number;
  /**
   * Set when no single run has clear legs: `gapY` is then below the source's
   * row, and the path goes down the left side to the gap above the target's.
   */
  back?: { leftX: number; targetGapY: number };
}
