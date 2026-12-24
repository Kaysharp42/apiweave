import type { ReactNode } from "react";

/** The title block at the top of a page's centred column. */
export interface PageTitleProps {
  /** A bare icon, or a tile that carries its own size and colour. */
  readonly icon?: ReactNode;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  /** A fact under the subtitle, e.g. "2 workflows". */
  readonly meta?: ReactNode;
  /** Trailing facts or actions, aligned with the title. */
  readonly actions?: ReactNode;
}
