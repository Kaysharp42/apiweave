import { createContext } from "react";
import type { CanvasEdge } from "../types/CanvasEdge";

/**
 * The workflow's edges while the canvas draws something else (the Map), so a
 * step counts its own connections rather than the merged lines. Null otherwise.
 */
export const RealEdgesContext = createContext<readonly CanvasEdge[] | null>(null);
