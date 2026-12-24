import type { RouteBand } from "./RouteBand";

/** The rows of the root canvas, or of one frame's members. */
export interface RouteRows {
  bands: RouteBand[];
  left: number;
  right: number;
}
