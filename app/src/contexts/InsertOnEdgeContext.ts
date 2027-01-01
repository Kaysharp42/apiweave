import { createContext } from "react";

/**
 * Opens quick-add for a step on the line `edgeId`, by the key that was pressed:
 * its box on screen. `null` while the canvas is locked.
 */
export const InsertOnEdgeContext = createContext<((edgeId: string, key: DOMRect) => void) | null>(null);
