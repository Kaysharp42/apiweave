import { useCallback } from "react";
import { toast } from "sonner";
import useCanvasStore from "../stores/CanvasStore";
import { apiweave } from "../utils/apiweaveClient";
import { useShowWorkflow } from "./useShowWorkflow";

/**
 * Open a workflow on the canvas from a page, and with a `runId` open its Runs
 * panel on that run. Resolves whether the workflow opened.
 *
 * The run is parked before the tab opens: the workflow's canvas reads it on
 * mount. It is cleared again if the workflow cannot be opened, so a stale
 * request does not fire later.
 */
export function useOpenWorkflowRun(
  workspaceId: string,
): (workflowId: string, runId?: string) => Promise<boolean> {
  const showWorkflow = useShowWorkflow();

  return useCallback(
    async (workflowId: string, runId?: string) => {
      if (!workspaceId) return false;
      if (runId !== undefined) useCanvasStore.getState().openWorkflowRun(workflowId, runId);
      try {
        showWorkflow(await apiweave.workflows.get(workspaceId, workflowId));
        return true;
      } catch {
        if (runId !== undefined) useCanvasStore.getState().clearPendingRun();
        toast.error("Unable to open workflow. Please retry.");
        return false;
      }
    },
    [showWorkflow, workspaceId],
  );
}
