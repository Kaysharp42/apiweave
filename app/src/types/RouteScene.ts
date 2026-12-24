import type { RouteBox } from "./RouteBox";
import type { RouteRows } from "./RouteRows";

/** Everything on the canvas an edge has to keep clear of. */
export interface RouteScene {
  boxes: ReadonlyMap<string, RouteBox>;
  root: RouteRows;
  /** The members of each open frame. */
  frames: ReadonlyMap<string, RouteRows>;
}
