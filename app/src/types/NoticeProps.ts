import type { ReactNode } from "react";
import type { NoticeTone } from "./NoticeTone";

/** An inline message on a card or page: error, warning, info or success. */
export interface NoticeProps {
  readonly tone: NoticeTone;
  readonly title?: string;
  readonly children: ReactNode;
  readonly onDismiss?: () => void;
  readonly action?: ReactNode;
  /** Announce a warning/info that appears after a user action. */
  readonly live?: boolean;
  /** Make the notice a programmatic focus target, for example after a refused save. */
  readonly tabIndex?: number;
}
