import type { RouteBox } from "./RouteBox";

/** A row: boxes that overlap vertically, so there is free space above and below it. */
export interface RouteBand {
  top: number;
  bottom: number;
  boxes: RouteBox[];
}
