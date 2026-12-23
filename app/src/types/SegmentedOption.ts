import type { ReactNode } from "react";

/** One segment of a Segmented control. */
export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** A leading glyph, drawn at 14px. */
  icon?: ReactNode;
  disabled?: boolean;
  /** Says why a disabled segment is unavailable, or what an icon-only one does. */
  title?: string;
}
