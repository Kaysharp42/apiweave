import { toast } from "sonner";
import useTabStore from "../stores/TabStore";

/** Close the tab of a workflow that is gone from where it was, and say so. */
export function closeDetachedTab(tabId: string): void {
  // Closing before the toast is what makes a repeated notification a no-op.
  useTabStore.getState().closeTab(tabId);
  toast.info(
    "This workflow was deleted or moved, or is not on the branch that is open now",
  );
}
