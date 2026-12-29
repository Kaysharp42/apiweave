import { toast } from "sonner";
import { bundleWorkflow } from "../../core/services/workflow_bundle";
import { pendingEditsFor } from "../stores/PendingEditsStore";
import useTabStore from "../stores/TabStore";
import { downloadTextFile } from "./downloadFile";
import { getLogger } from "./logger";

const log = getLogger("downloadUnsavedWork");

/**
 * Saves each workflow with unsaved changes as the file Import reads, from what the page holds, so it
 * works without the host. As in Export, credentials written into the workflow are left out.
 */
export function downloadUnsavedWork(): void {
  const unsaved = useTabStore.getState().tabs.filter((tab) => pendingEditsFor(tab.id)?.isUnsaved() === true);
  if (unsaved.length === 0) toast.info("No workflow in this tab has unsaved changes.");
  for (const tab of unsaved) {
    try {
      const workflow = pendingEditsFor(tab.id)?.content?.();
      if (workflow === undefined) throw new Error("the canvas holds no content");
      downloadTextFile(`${workflow.name}_unsaved.json`, JSON.stringify(bundleWorkflow(workflow, tab.workspaceId), null, 2), "application/json");
    } catch (error) {
      log.error("not-downloaded", { workflowId: tab.workflowId, error });
      toast.error(`${tab.name} could not be downloaded`);
    }
  }
}
