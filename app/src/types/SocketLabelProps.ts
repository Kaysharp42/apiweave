import type { ReactNode } from "react";

export interface SocketLabelProps {
  children: ReactNode;
  /** Pass/Fail name an outcome, so they may keep its ink. */
  tone?: "neutral" | "success" | "error";
  /**
   * The side of the node the handle sits on. The label always opens *into* the
   * node: left of a right-edge socket, right of a left-edge one. Defaults to
   * "right", the common case (outputs live on the right edge).
   */
  side?: "left" | "right";
}
