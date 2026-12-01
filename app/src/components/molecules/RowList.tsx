import { Children } from "react";
import type { RowListProps } from "../../types";

/**
 * A list of `ListRow`s: hairline-divided rows that run edge to edge inside a
 * `Card flush`. With no rows it renders `empty` instead.
 */
export function RowList({ children, ariaLabel, empty }: RowListProps) {
  if (Children.count(children) === 0 && empty !== undefined) {
    return <>{empty}</>;
  }

  return (
    <ul aria-label={ariaLabel} className="divide-y divide-border">
      {children}
    </ul>
  );
}
