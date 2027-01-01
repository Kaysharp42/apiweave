import type { XYPosition } from "@xyflow/react";

export interface CanvasNodeContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly position: XYPosition;
  /** The line the menu was opened on, for a step that goes on it. */
  readonly edgeId?: string;
  /** With a line: where the menu ends when it opens upwards. */
  readonly above?: number;
}
