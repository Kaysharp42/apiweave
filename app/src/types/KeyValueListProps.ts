import type { KeyValueItem } from "./KeyValueItem";

/** Label/value rows: key left and value right, or stacked in a narrow card. */
export interface KeyValueListProps {
  readonly items: readonly KeyValueItem[];
  /** `inline` is the default: key left, value right. */
  readonly layout?: "inline" | "stacked";
}
