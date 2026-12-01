import type { ReactNode } from "react";
import type { PageColumnSize } from "./PageColumnSize";

/** The shared page layout: a window-drag row and a centred content column. */
export interface PageColumnProps {
  /** Controls in the drag row: a back button or a breadcrumb. */
  readonly head?: ReactNode;
  readonly children: ReactNode;
  /**
   * Fill the column instead of scrolling it. The page owns one or more scroll
   * regions of its own, as the tutorial's two-pane view does; each of those
   * gets the 64px status-bar clearance as bottom padding, so content scrolls to
   * the window floor while its last item can still clear the floating bar.
   */
  readonly fill?: boolean;
  /** `wide` is 1160px (the default); `narrow` is 880px. */
  readonly size?: PageColumnSize;
}
