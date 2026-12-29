import { useEffect, useRef } from "react";
import useTabStore from "../stores/TabStore";
import { registerPendingEdits } from "../stores/PendingEditsStore";
import { canvasToWorkflow } from "../adapters/workflowCanvas";
import { canvasDiffersFromWorkflow } from "./useWorkflowLiveUpdates";
import { getLogger } from "../utils/logger";
import type { CanvasPendingEditsParams } from "../types/CanvasPendingEditsParams";

const log = getLogger("CanvasPendingEdits");

/**
 * Keeps the mounted canvas's unsaved work from being thrown away.
 *
 * While mounted, closing its tab or quitting asks here first: a pending
 * auto-save goes out, and anything still unsaved is put to the user. Compared
 * against the tab's workflow, which every successful save and applied
 * snapshot refreshes.
 *
 * On unmount — a switch to another tab or workspace — what is still unsaved
 * is stashed on the tab as a draft, which the canvas hydrates from when the
 * tab is shown again. A pending auto-save sent by that same unmount clears the
 * draft once it lands.
 */
export default function useCanvasPendingEdits(
  params: CanvasPendingEditsParams,
): void {
  const latest = useRef(params);
  latest.current = params;
  const { workflowId } = params;

  useEffect(() => {
    if (!workflowId) return;
    const savedWorkflow = () =>
      useTabStore.getState().tabs.find((t) => t.id === workflowId)?.workflow;
    const isUnsaved = (): boolean => {
      const saved = savedWorkflow();
      if (!latest.current.isHydrated || !saved) return false;
      const { nodes, edges, variables, browser, canvasLayout } = latest.current.readCanvas();
      // The graph only, as before: the selected environment a canvas shows can
      // be the workspace default the picker adopted rather than a choice, so
      // counting it here would prompt to save a selection nobody made. The
      // canvas still treats changing it as an edit (`useAutoSave`), and every
      // save persists it.
      return canvasDiffersFromWorkflow(nodes, edges, variables, browser, canvasLayout, saved);
    };

    /** What the canvas shows, as a workflow. Throws for a canvas that does not serialise. */
    const content = () => {
      const saved = savedWorkflow();
      if (!saved) return undefined;
      return canvasToWorkflow(
        {
          ...latest.current.readCanvas(),
          selectedEnvironmentId: saved.selectedEnvironmentId ?? null,
        },
        saved,
      );
    };

    const keepDraft = (): void => {
      // Not shown yet: whatever draft the tab already holds is still current.
      if (!latest.current.isHydrated) return;
      // No saved workflow: the tab is gone (closed) or never loaded.
      if (!savedWorkflow()) return;
      const { stashDraft } = useTabStore.getState();
      if (!isUnsaved()) {
        stashDraft(workflowId, null);
        return;
      }
      try {
        stashDraft(workflowId, content() ?? null);
      } catch (error) {
        // A canvas that does not serialise cannot be saved either; there is
        // nothing valid to keep.
        log.error("draft-not-kept", { workflowId, error });
      }
    };

    const unregister = registerPendingEdits(workflowId, {
      keepDraft,
      flush: () => latest.current.flush(),
      save: () => latest.current.save(),
      isUnsaved,
      content,
      hold: () => latest.current.hold(),
      settled: async () => {
        await latest.current.settled();
      },
      show: (workflow) => latest.current.show(workflow),
    });

    return () => {
      unregister();
      keepDraft();
    };
  }, [workflowId]);
}
