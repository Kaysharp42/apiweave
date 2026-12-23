import type { ReactNode } from "react";

export interface NodeChipProps {
  children: ReactNode;
  /** Neutral unless the chip reports a run outcome. */
  tone?: "neutral" | "success" | "error" | "warning" | "running";
  /** 12px lucide glyph, aria-hidden. */
  icon?: ReactNode;
  /** Code-like content (`OrderService/Watch`); `1.5s` is not code. */
  mono?: boolean;
  /** Full text when the chip truncates. */
  title?: string;
  className?: string;
}
