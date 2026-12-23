import type { ReactNode } from "react";

export interface PagedRowsProps<T> {
  readonly rows: readonly T[];
  /** Height of a collapsed row, in rem. */
  readonly rowHeight: number;
  readonly children: (row: T, pageIndex: number) => ReactNode;
}
