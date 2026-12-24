import { createContext, useContext } from "react";
import type { MergeSides } from "../types";

/** Null for a merge with the remote's copy, which the view calls yours and remote. */
export const MergeSidesContext = createContext<MergeSides | null>(null);

export const useMergeSides = (): MergeSides | null =>
  useContext(MergeSidesContext);
