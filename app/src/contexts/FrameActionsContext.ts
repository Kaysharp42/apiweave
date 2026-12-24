import { createContext } from "react";
import type { FrameActions } from "../types/FrameActions";

const NONE = (): void => {};

// A context, not ReactFlow's `setNodes`: on a map that would write the drawn
// nodes, and these must reach the real ones.
export const FrameActionsContext = createContext<FrameActions>({
  toggle: NONE,
  revealStep: NONE,
  edit: NONE,
  ungroup: NONE,
});
