import { useCallback } from "react";
import useTabStore from "../stores/TabStore";
import { useUncoverCanvas } from "./useUncoverCanvas";
import type { Workflow } from "../types/Workflow";

/**
 * Put a workflow on the canvas in front of the user: open (or activate) its
 * tab, and leave whatever page is covering the canvas.
 *
 * The canvas is not a route element (see `CanvasRoute` in `App`). It shows the
 * active tab, and a page route — a project's page, Settings, a tutorial — sits
 * over it until the path is a workflows path again. So the two halves only work
 * together: opening a tab under a page changes nothing the user can see, and
 * navigating to a workflows path without opening a tab redirects to Home.
 */
export function useShowWorkflow(): (workflow: Workflow) => void {
  const uncoverCanvas = useUncoverCanvas();

  return useCallback(
    (workflow: Workflow) => {
      useTabStore.getState().openTab(workflow);
      uncoverCanvas();
    },
    [uncoverCanvas],
  );
}
