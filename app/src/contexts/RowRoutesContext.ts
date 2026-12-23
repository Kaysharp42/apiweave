import { createContext } from "react";
import type { RowRoute } from "../types/RowRoute";

/** The edges drawn between rows, by id. Not on edge `data`, which gets saved. */
export const RowRoutesContext = createContext<ReadonlyMap<string, RowRoute>>(
  new Map(),
);
