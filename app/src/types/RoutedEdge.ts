import type { CanvasEdge } from "./CanvasEdge";

/** An edge with its route found, before it is moved onto its own track. */
export interface RoutedEdge {
  edge: CanvasEdge;
  route: number[];
  /** The heights of the two ends. */
  heights: [source: number, target: number];
}
