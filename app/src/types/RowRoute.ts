/**
 * What an edge the default curve would draw badly cannot work out from its own
 * two ends: where the empty space to run through is.
 */
export type RowRoute =
  /** Wraps to a lower row. */
  | {
      /** The run along a gap between the two rows: the only one, unless `back` is set. */
      gapY: number;
      /**
       * Set when no single run has clear legs: `gapY` is then below the source's
       * row, and the path goes down the left side to the gap above the target's.
       */
      back?: { leftX: number; targetGapY: number };
    }
  /** Leaves or enters a frame sideways, changing height at this x, outside it. */
  | { turnX: number };
