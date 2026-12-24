import { useCallback } from "react";
import { useNavigate } from "react-router";
import useCanvasSurfaceStore from "../stores/CanvasSurfaceStore";
import { useScopeContext } from "./useScopeContext";

/** Leave whatever page is covering the canvas, so its active tab is what the user sees. */
export function useUncoverCanvas(): () => void {
  const navigate = useNavigate();
  const { workspaceSlug } = useScopeContext();

  return useCallback(() => {
    if (workspaceSlug && useCanvasSurfaceStore.getState().isCovered) {
      navigate(`/personal/${workspaceSlug}/workflows`);
    }
  }, [navigate, workspaceSlug]);
}
