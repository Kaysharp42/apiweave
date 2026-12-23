import { createContext } from "react";
import type { BrowserStepRepair } from "../types/BrowserStepRepair";

/**
 * The canvas's repair actions for the browser step open in the editor. Null
 * outside a canvas (standalone panels and tests), where the panel still shows
 * the reason and the repair choices it can offer from the step itself.
 */
export const BrowserStepRepairContext = createContext<BrowserStepRepair | null>(null);
