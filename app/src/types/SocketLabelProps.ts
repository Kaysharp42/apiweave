import type { ReactNode } from "react";

export interface SocketLabelProps {
  children: ReactNode;
  /** Pass/Fail name an outcome, so they may keep its ink. */
  tone?: "neutral" | "success" | "error";
}
