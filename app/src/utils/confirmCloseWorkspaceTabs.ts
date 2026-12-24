import {
  confirmDiscardUnapplied,
  settleTabsForSwitch,
} from "../stores/PendingEditsStore";
import useTabStore from "../stores/TabStore";
import { closeOpen, openIn, unappliedIn } from "../stores/unappliedChanges";
import type { SettledEdits } from "../types/SettledEdits";

/**
 * Settle a workspace's unsaved work before its branch changes: it belongs to
 * the branch being left. What open editors and forms have not applied can only
 * be given up, so that is asked first; then the canvases. Null when the user
 * stayed. `discard` closes what would still hold the left branch's records.
 */
export async function settleWorkspaceTabs(
  workspaceId: string,
  purpose: "switching" | "reviewing" = "switching",
): Promise<SettledEdits | null> {
  const open = useTabStore
    .getState()
    .tabs.filter((tab) => tab.workspaceId === workspaceId);
  const unapplied = unappliedIn(workspaceId);
  if (unapplied.length > 0) {
    const names = unapplied.map(
      ({ close }) =>
        close?.name?.() ??
        open.find((tab) => tab.workflowId === close?.workflowId)?.name ??
        "A workflow",
    );
    if (!(await confirmDiscardUnapplied([...new Set(names)].join(", "), purpose)))
      return null;
  }
  const edits = await settleTabsForSwitch(
    open.map((tab) => tab.id),
    purpose,
  );
  return (
    edits && {
      keep: edits.keep,
      // Editors follow their canvas; a form left clean checks again when saved.
      discard: async () => {
        closeOpen(
          openIn(workspaceId).filter(
            (entry) => !entry.close?.name || unapplied.includes(entry),
          ),
        );
        await edits.discard();
      },
    }
  );
}
