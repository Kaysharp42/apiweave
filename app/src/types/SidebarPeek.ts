import type { RefObject } from "react";

/** The rail opened by resting the pointer on it: the full sidebar over the canvas, for as long as the pointer stays. */
export interface SidebarPeek {
  readonly open: boolean;
  /** The sidebar's outer element, which the pointer has to leave to end the peek. */
  readonly dockRef: RefObject<HTMLElement | null>;
  readonly onHoverStart: () => void;
  readonly onHoverEnd: () => void;
}
