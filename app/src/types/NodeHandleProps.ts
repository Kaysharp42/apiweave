import type { CSSProperties } from "react";

export interface NodeHandleProps {
  type?: "source" | "target";
  position?: "top" | "bottom" | "left" | "right";
  id?: string;
  color?: string;
  /** Socket name, revealed on socket hover or socket focus. */
  label?: string;
  labelTone?: "neutral" | "success" | "error";
  className?: string;
  style?: CSSProperties;
}
