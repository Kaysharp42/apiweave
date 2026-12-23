/** The lines a route may run along, for one edge. */
export interface RouteLines {
  /** Vertical lines, left to right. `rank` breaks ties: 0 is preferred. */
  xs: { x: number; rank: number }[];
  /** Horizontal lines, top to bottom. Only a `run` line may be travelled along. */
  ys: { y: number; run: boolean }[];
}
