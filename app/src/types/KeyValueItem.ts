import type { ReactNode } from "react";

/** One label/value pair in a `KeyValueList`. */
export interface KeyValueItem {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean;
  readonly breakAll?: boolean;
  /** E.g. a copy IconButton. */
  readonly action?: ReactNode;
}
