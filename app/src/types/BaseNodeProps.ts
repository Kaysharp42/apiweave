import type { ReactNode, Dispatch, SetStateAction } from "react";
import type { NodeStatus } from "./NodeStatus";
import type { NodeHandleConfig } from "./NodeHandleConfig";
import type { NodeRunLine } from "./NodeRunLine";
import type { NodeMetric } from "./NodeMetric";
import type { NodeProgress } from "./NodeProgress";

export interface BaseNodeProps {
  children?:
    | ReactNode
    | (({
        isExpanded,
        setIsExpanded,
      }: {
        isExpanded: boolean;
        setIsExpanded: Dispatch<SetStateAction<boolean>>;
      }) => ReactNode);
  title?: string;
  icon?: ReactNode;
  status?: NodeStatus;
  selected?: boolean;
  handleLeft?: NodeHandleConfig | false;
  handleRight?: NodeHandleConfig | false;
  extraHandles?: ReactNode;
  nodeId?: string;
  /** Hide the status glyph where another element already says the same thing. */
  hideStatusAffordance?: boolean;
  collapsible?: boolean;
  showMenu?: boolean;
  /**
   * A run-blocking validity problem (the assertion node's empty form). Run
   * state wins: this only paints the error border while the node is idle or
   * skipped.
   */
  invalid?: boolean;
  /**
   * Short identity chips in the header — a protocol (`gRPC`), the delay
   * duration, the branch count. Expected to be `NodeChip`s. Every chip follows
   * the title in one row. Short of room the title truncates first, down to
   * 56px; past that, a chip that does not fit whole is hidden, never cut.
   */
  typeChip?: ReactNode;
  /**
   * Identity at a glance while the node is at rest: `POST` +
   * `api.shop.dev/auth/login`, `2 assertions`, `waits 1.5s`. Replaced by the run
   * strip once the node has run.
   */
  restLine?: NodeRunLine;
  /** Current operation, shown while the node is running. */
  activityLine?: NodeRunLine;
  /** What happened, shown once the node has finished. */
  resultSummary?: NodeRunLine;
  /** Fixed-shape metrics row. Cells with a null value render an em dash. */
  metrics?: NodeMetric[];
  /** Progress rail state. Rendered only while running. */
  progress?: NodeProgress;
  className?: string;
}
