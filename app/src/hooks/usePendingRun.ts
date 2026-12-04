import { useEffect, useRef } from "react";
import useCanvasStore from "../stores/CanvasStore";
import useRunStatusStore from "../stores/RunStatusStore";

/**
 * Consume a request to show a run on this canvas.
 *
 * The request comes from a Runs-tab row, a Call workflow node or the project
 * page, and usually predates this canvas's mount. Loading waits for hydration:
 * doing it first would let hydration paint the saved graph over the run.
 *
 * The canvas only declines to load while this workflow's run is live. It leaves
 * the request for the Runs tab, which opens the run view and releases it, so a
 * lazily mounted panel still lands on the run rather than the list. On a
 * successful load the panel releases it too, once `shownRuns` names the run;
 * a failed load releases it here so it cannot fire on the next visit.
 */
export function usePendingRun({
  workflowId,
  isHydrated,
  onOpenRunsPanel,
  loadHistoricalRun,
}: {
  workflowId: string | undefined;
  isHydrated: boolean;
  onOpenRunsPanel: () => void;
  loadHistoricalRun: (run: { runId: string }) => Promise<boolean>;
}): void {
  const pendingRun = useCanvasStore((state) => state.pendingRun);
  // The request object, not its run id: selecting the same run again after a
  // live run ends is a new request and must load.
  const handledRef = useRef<object | null>(null);

  useEffect(() => {
    if (!workflowId || pendingRun?.workflowId !== workflowId) return;
    onOpenRunsPanel();
    if (!isHydrated) return;
    if (handledRef.current === pendingRun) return;
    handledRef.current = pendingRun;

    const request = pendingRun;
    // Already painted: the panel only has to open the view and release it.
    if (useCanvasStore.getState().shownRuns[workflowId] === request.runId) {
      return;
    }
    // Q3: a live run owns the canvas. The Runs tab shows this run and releases
    // the request; nothing here switches the canvas when that run ends.
    if (
      useRunStatusStore.getState().byWorkflow[workflowId]?.phase === "running"
    ) {
      return;
    }

    void loadHistoricalRun({ runId: request.runId }).then((loaded) => {
      if (loaded) return;
      const current = useCanvasStore.getState().pendingRun;
      if (current === request) useCanvasStore.getState().clearPendingRun();
    });
  }, [isHydrated, loadHistoricalRun, onOpenRunsPanel, pendingRun, workflowId]);

  // A request this canvas never took because its tab closed first must not
  // fire on the next visit. A request for another workflow is not ours. The
  // microtask lets StrictMode's setup run again before the drop, so a dev
  // remount does not swallow the request it is about to consume.
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!workflowId) return;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (mountedRef.current) return;
        const current = useCanvasStore.getState().pendingRun;
        if (current?.workflowId === workflowId) {
          useCanvasStore.getState().clearPendingRun();
        }
      });
    };
  }, [workflowId]);
}
