import type { RouteBox } from "./RouteBox";
import type { RouteScene } from "./RouteScene";

/** One edge being routed. */
export interface RouteEnds {
  scene: RouteScene;
  source: RouteBox;
  target: RouteBox;
  /** Whether a rectangle, or a line, stays this far off every box it must not cross. */
  clear: (
    left: number,
    right: number,
    top: number,
    bottom: number,
    marginX: number,
    marginY?: number,
    /** From the two ends: none by default, since the legs touch them. */
    marginOwn?: number,
  ) => boolean;
}
