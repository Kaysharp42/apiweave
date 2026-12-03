import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { RunSummary } from "@shared/types/RunSummary";
import { apiweave } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";
import type { RunDeleteTarget, UseRunHistoryResult } from "../types";

const PAGE_SIZE = 20;

/**
 * A workflow's run history, one page at a time.
 *
 * Page 1 loads when the hook mounts or its ids change; `loadMore` appends the
 * next cursor's page and `refresh` starts again from page 1 (after a delete, a
 * clear, or — once live updates land — a new run). A late answer from a
 * previous workflow is dropped rather than landing on the new list.
 *
 * The delete confirmation lives here too: the caller asks for one target and
 * `confirmDelete` performs it, so the same dialog serves the header's "Clear
 * history" and each row's menu.
 */
export function useRunHistory(
  workspaceId: string | null,
  workflowId: string | null,
): UseRunHistoryResult {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RunDeleteTarget | null>(
    null,
  );

  // Only the newest request may write: an older page can arrive after the
  // workflow changed, or after a refresh replaced the list it belonged to.
  const requestSeq = useRef(0);
  // The ids the list is showing now. A delete, clear or export that settles
  // after the caller moved to another workflow must neither refetch with the
  // old ids (its page would replace the new list) nor report its error there.
  const shownIds = useRef<{
    workspaceId: string | null;
    workflowId: string | null;
  }>({ workspaceId: null, workflowId: null });
  const isShown = useCallback(
    () =>
      shownIds.current.workspaceId === workspaceId &&
      shownIds.current.workflowId === workflowId,
    [workspaceId, workflowId],
  );

  const fetchPage = useCallback(
    async (cursor?: string) => {
      if (workspaceId === null || workflowId === null || !isShown()) return;
      const seq = ++requestSeq.current;
      setIsLoading(true);
      setError(null);
      try {
        const page = await apiweave.runs.history({
          workspaceId,
          workflowId,
          limit: PAGE_SIZE,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        if (seq !== requestSeq.current) return;
        setRuns((current) =>
          cursor === undefined ? page.items : [...current, ...page.items],
        );
        setNextCursor(page.nextCursor);
      } catch {
        if (seq !== requestSeq.current) return;
        setError("Could not load run history.");
      } finally {
        if (seq === requestSeq.current) setIsLoading(false);
      }
    },
    [workspaceId, workflowId, isShown],
  );

  useEffect(() => {
    shownIds.current = { workspaceId, workflowId };
    // Whatever was in flight belonged to the old ids.
    requestSeq.current += 1;
    setPendingDelete(null);
    setRuns([]);
    setNextCursor(null);
    setError(null);
    // Without both ids the list waits in its loading state and fetches nothing.
    setIsLoading(true);
    void fetchPage();
    // `fetchPage` changes when either id does, so it names the fetch too.
  }, [workspaceId, workflowId, fetchPage]);

  const loadMore = useCallback(() => {
    if (nextCursor === null) return;
    void fetchPage(nextCursor);
  }, [fetchPage, nextCursor]);

  const refresh = useCallback(() => {
    void fetchPage();
  }, [fetchPage]);

  const deleteRun = useCallback(
    async (runId: string) => {
      if (workspaceId === null || workflowId === null) return;
      try {
        await apiweave.runs.delete(workspaceId, runId);
      } catch {
        if (isShown()) setError("Could not delete run history.");
        return;
      }
      // Deleting changes the history, so any cursor already issued is stale.
      await fetchPage();
    },
    [workspaceId, workflowId, fetchPage, isShown],
  );

  const clearHistory = useCallback(async () => {
    if (workspaceId === null || workflowId === null) return;
    try {
      await apiweave.runs.clearHistory(workspaceId, workflowId);
    } catch {
      if (isShown()) setError("Could not delete run history.");
      return;
    }
    await fetchPage();
  }, [workspaceId, workflowId, fetchPage, isShown]);

  const requestDelete = useCallback((target: RunDeleteTarget) => {
    setPendingDelete(target);
  }, []);

  const cancelDelete = useCallback(() => {
    setPendingDelete(null);
  }, []);

  const confirmDelete = useCallback(async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (target === null) return;
    if (target.kind === "run") await deleteRun(target.runId);
    else await clearHistory();
  }, [pendingDelete, deleteRun, clearHistory]);

  // Built from the stored, masked run on demand; nothing is kept on disk.
  const exportReport = useCallback(
    async (runId: string, format: ReportFormat) => {
      if (workspaceId === null) return;
      try {
        const report = await apiweave.runs.report(workspaceId, runId, format);
        downloadReport(`apiweave-run-${runId}`, format, report);
      } catch {
        if (isShown()) setError("Could not export the run report.");
      }
    },
    [workspaceId, isShown],
  );

  return {
    runs,
    nextCursor,
    isLoading,
    error,
    pendingDelete,
    loadMore,
    refresh,
    requestDelete,
    cancelDelete,
    confirmDelete,
    deleteRun,
    clearHistory,
    exportReport,
  };
}
