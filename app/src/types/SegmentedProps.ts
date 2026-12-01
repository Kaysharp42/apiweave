import type { SegmentedOption } from "./SegmentedOption";

export interface SegmentedProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Names the group for assistive technology: what is being chosen. */
  ariaLabel: string;
  /** `sm` is 24px segments, `md` the 28px default. */
  size?: "sm" | "md";
  /** Monospace labels, for operators and other literal values. */
  mono?: boolean;
  disabled?: boolean;
  className?: string;
}
