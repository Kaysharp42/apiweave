import { useCallback } from "react";
import { useNavigate } from "react-router";
import useCanvasSurfaceStore from "../stores/CanvasSurfaceStore";
import useTabStore from "../stores/TabStore";
import { useScopeContext } from "./useScopeContext";
import type { Workflow } from "../types/Workflow";

/**
 * Put a workflow on the canvas in front of the user: open (or activate) its
 * tab, and leave whatever page is covering the canvas.
 *
 * The canvas is not a route element (see `CanvasRoute` in `App`). It shows the
 * active tab, and a page route — a project's page, Settings, a tutorial — sits
 * over it until the path is a workflows path again. So the two halves only work
 * together: opening a tab under a page changes nothing the user can see, and
 * navigating to a workflows path without opening a tab shows the welcome screen.
 */
export function useShowWorkflow(): (workflow: Workflow) => void {
  const navigate = useNavigate();
  const { workspaceSlug } = useScopeContext();

  return useCallback(
    (workflow: Workflow) => {
      useTabStore.getState().openTab(workflow);
      if (workspaceSlug && useCanvasSurfaceStore.getState().isCovered) {
        navigate(`/personal/${workspaceSlug}/workflows`);
      }
    },
    [navigate, workspaceSlug],
  );
}
