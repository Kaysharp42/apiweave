import type { NodeRunLine } from "./NodeRunLine";

export interface NodeRunLineTextProps {
  line: NodeRunLine;
  /**
   * "run" (default) is the run strip's line: primary operation, secondary
   * argument. "rest" is the collapsed node's identity line, one step quieter:
   * secondary operation, node-muted argument.
   */
  tone?: "run" | "rest";
  /** Spacing from the caller; the line itself owns only type and ink. */
  className?: string;
}
