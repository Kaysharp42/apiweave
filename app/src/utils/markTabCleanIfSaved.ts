import { canvasToWorkflow } from "../adapters/workflowCanvas";
import { workflowContentEquals } from "../hooks/useWorkflowLiveUpdates";
import useTabStore from "../stores/TabStore";
import type { Workflow } from "@shared/types/Workflow";
import type { CanvasWorkflowState } from "../types/CanvasWorkflowState";

/**
 * Clears a tab's unsaved flag only if its canvas still holds the workflow a
 * save just wrote.
 *
 * A save takes a round trip. An edit made while the request was in flight is
 * not on the server, and with auto-save off nothing else will clear the flag
 * later — so clearing it here regardless would make the tab's dot and the
 * status bar claim "Saved" over unsaved work. Compared against what the server
 * echoed back, through the same canonicalisation a save applies, so a canvas
 * mid-gesture that cannot be serialised counts as changed rather than saved.
 */
export function markTabCleanIfSaved(
  workflowId: string,
  savedWorkflow: Workflow,
  canvas: CanvasWorkflowState,
): boolean {
  let unchanged: boolean;
  try {
    unchanged = workflowContentEquals(
      canvasToWorkflow(canvas, savedWorkflow),
      savedWorkflow,
    );
  } catch {
    unchanged = false;
  }
  if (unchanged) useTabStore.getState().markClean(workflowId);
  return unchanged;
}

export default markTabCleanIfSaved;
