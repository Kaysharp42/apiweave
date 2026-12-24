import { settleTabsForSwitch } from "../stores/PendingEditsStore";
import useTabStore from "../stores/TabStore";
import type { SettledEdits } from "../types/SettledEdits";

/**
 * Settle a workspace's unsaved canvas edits before its branch changes: they
 * belong to the branch being left.
 */
export function settleWorkspaceTabs(
  workspaceId: string,
  purpose: "switching" | "reviewing" = "switching",
): Promise<SettledEdits | null> {
  const open = useTabStore
    .getState()
    .tabs.filter((tab) => tab.workspaceId === workspaceId);
  return settleTabsForSwitch(open.map((tab) => tab.id), purpose);
}
