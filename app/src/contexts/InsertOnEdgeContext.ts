import { createContext } from "react";

/**
 * Opens quick-add for a step on the line `edgeId`, at a point on screen.
 * `null` while the canvas is locked.
 */
export const InsertOnEdgeContext = createContext<((edgeId: string, x: number, y: number) => void) | null>(null);
