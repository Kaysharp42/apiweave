import type { ReactNode } from "react";

/** One row in a `RowList`. */
export interface ListRowProps {
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  /** Icon, status glyph, avatar or index number. */
  readonly leading?: ReactNode;
  /** Inline after the title. */
  readonly badges?: ReactNode;
  /** Always-visible value: duration, StatusBadge, count. */
  readonly trailing?: ReactNode;
  /** IconButtons or small Buttons, kept outside the row's own button. */
  readonly actions?: ReactNode;
  readonly selected?: boolean;
  /** Makes the row's main area a button; actions stay separate buttons. */
  readonly onSelect?: () => void;
  /** Failures must not be truncated. */
  readonly metaWrap?: boolean;
  /** The title in JetBrains Mono (secret names, paths). */
  readonly mono?: boolean;
}
