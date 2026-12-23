import type { CSSProperties } from "react";

export interface NodeHandleConfig {
  type?: "source" | "target";
  id?: string;
  /** Socket name, forwarded to `NodeHandle` and revealed on hover or focus. */
  label?: string;
  style?: CSSProperties;
}
