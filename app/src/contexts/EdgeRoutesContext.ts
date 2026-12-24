import { createContext } from "react";
import type { EdgeRoute } from "../types/EdgeRoute";

/** The edges routed round boxes, by id. Not on edge `data`, which gets saved. */
export const EdgeRoutesContext = createContext<ReadonlyMap<string, EdgeRoute>>(
  new Map(),
);
