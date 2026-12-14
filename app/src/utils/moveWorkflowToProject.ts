import { toast } from "sonner";
import { apiweave } from "./apiweaveClient";
import useTabStore from "../stores/TabStore";
import type { Workflow } from "../types/Workflow";

/**
 * Move a workflow into a project, or out of every project with `null`.
 *
 * The sidebar and the canvas both call this, so they share one IPC path and
 * one success message. An open tab keeps its own copy of the workflow, which
 * is why the server's answer is written back into it: without that the canvas
 * would show a stale project until the next reload. A tab for another workflow
 * is left alone.
 *
 * Returns the server's copy, for a caller whose own list shows the membership.
 * Throws when the move fails; each caller reports that in its own words.
 */
export async function moveWorkflowToProject(
  workspaceId: string,
  workflowId: string,
  projectId: string | null,
): Promise<Workflow> {
  const updated = await apiweave.workflows.attachToCollection(
    workspaceId,
    workflowId,
    projectId,
  );
  useTabStore.getState().updateTabWorkflow(workflowId, updated);
  toast.success(
    projectId
      ? "Workflow moved to project"
      : "Workflow removed from its project",
  );
  return updated;
}
