import type { ReactNode } from "react";

/** A hairline-divided list, placed inside a `Card flush`. */
export interface RowListProps {
  readonly children?: ReactNode;
  /** Names the list for assistive technology. */
  readonly ariaLabel?: string;
  /** Rendered instead of the list when it has no rows. */
  readonly empty?: ReactNode;
}
