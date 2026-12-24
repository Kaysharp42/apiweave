import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { RunSummary } from "@shared/types/RunSummary";
import { apiweave, onRunStarted } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";
import useRunStatusStore from "../stores/RunStatusStore";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import type { RunDeleteTarget, UseRunHistoryResult } from "../types";

const PAGE_SIZE = 20;

/**
 * Live updates for page 1; see the notes inside.
 */
function useLiveRefresh(
  workspaceId: string | null,
  workflowId: string | null,
  refresh: () => void,
): void {
  // Live updates. A run of this workflow starting anywhere (the Run button, an
  // agent, the next data-driven iteration) or the canvas's own run changing
  // phase is news for page 1, so it is fetched again with the cursor reset.
  //
  // Both signals fire for the same run: the canvas publishes `run.started`
  // while its status store moves to `running`. The event's run id is remembered
  // so the phase effect does not fetch the same page a second time.
  const statusEntry = useRunStatusStore((state) =>
    workflowId !== null ? state.byWorkflow[workflowId] : undefined,
  );
  const statusKey =
    statusEntry !== undefined
      ? `${statusEntry.runId}:${statusEntry.phase}`
      : null;
  const lastStatusKey = useRef<string | null>(null);
  const lastIdsKey = useRef<string | null>(null);
  const refreshedRunId = useRef<string | null>(null);

  useEffect(() => {
    if (workspaceId === null || workflowId === null) return;
    return onRunStarted((event) => {
      if (event.workspaceId !== workspaceId) return;
      if (event.workflowId !== workflowId) return;
      // The phase effect already refreshed for this run.
      if (lastStatusKey.current?.startsWith(`${event.runId}:`)) return;
      refreshedRunId.current = event.runId;
      refresh();
    });
  }, [workspaceId, workflowId, refresh]);

  useEffect(() => {
    const idsKey = `${workspaceId ?? ""}\u0000${workflowId ?? ""}`;
    // The ids effect fetched page 1 for this pair; whatever status it already
    // carries is not news.
    if (lastIdsKey.current !== idsKey) {
      lastIdsKey.current = idsKey;
      lastStatusKey.current = statusKey;
      refreshedRunId.current = null;
      return;
    }
    if (statusKey === null || statusKey === lastStatusKey.current) return;
    lastStatusKey.current = statusKey;
    // The run-started event already refreshed for this run.
    if (statusEntry?.runId === refreshedRunId.current) {
      refreshedRunId.current = null;
      return;
    }
    refresh();
  }, [statusEntry, statusKey, refresh, workspaceId, workflowId]);
}

/** The delete confirmation, the delete and clear it performs, and the report export. */
function useRunHistoryActions({
  workspaceId,
  workflowId,
  fetchPage,
  isShown,
  setError,
  pendingDelete,
  setPendingDelete,
}: {
  readonly workspaceId: string | null;
  readonly workflowId: string | null;
  readonly fetchPage: (cursor?: string) => Promise<void>;
  readonly isShown: () => boolean;
  readonly setError: Dispatch<SetStateAction<string | null>>;
  readonly pendingDelete: RunDeleteTarget | null;
  readonly setPendingDelete: Dispatch<SetStateAction<RunDeleteTarget | null>>;
}) {
  const deleteRun = useCallback(
    async (runId: string): Promise<boolean> => {
      if (workspaceId === null || workflowId === null) return false;
      try {
        await apiweave.runs.delete(workspaceId, runId);
      } catch {
        if (isShown()) setError("Could not delete run history.");
        return false;
      }
      // Deleting changes the history, so any cursor already issued is stale.
      await fetchPage();
      return true;
    },
    [workspaceId, workflowId, fetchPage, isShown, setError],
  );

  const clearHistory = useCallback(async (): Promise<boolean> => {
    if (workspaceId === null || workflowId === null) return false;
    try {
      await apiweave.runs.clearHistory(workspaceId, workflowId);
    } catch {
      if (isShown()) setError("Could not delete run history.");
      return false;
    }
    await fetchPage();
    return true;
  }, [workspaceId, workflowId, fetchPage, isShown, setError]);

  const requestDelete = useCallback((target: RunDeleteTarget) => {
    setPendingDelete(target);
  }, []);

  const cancelDelete = useCallback(() => {
    setPendingDelete(null);
  }, []);

  const confirmDelete = useCallback(async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (target === null) return false;
    return target.kind === "run"
      ? deleteRun(target.runId)
      : clearHistory();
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

  return { requestDelete, cancelDelete, confirmDelete, exportReport };
}

/**
 * A workflow's run history, one page at a time.
 *
 * Page 1 loads when the hook mounts or its ids change; `loadMore` appends the
 * next cursor's page and `refresh` starts again from page 1 (after a delete, a
 * clear, a run of this workflow starting, or the canvas's run changing phase).
 * A late answer from a previous workflow is dropped rather than landing on the
 * new list.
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

  // The list is the open branch's: a switch, or a new branch, starts it again.
  const branch = useWorkspaceSwitcherStore(
    (state) => state.statuses.get(workspaceId ?? "")?.branch,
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
  }, [workspaceId, workflowId, fetchPage, branch]);

  const loadMore = useCallback(() => {
    if (nextCursor === null) return;
    void fetchPage(nextCursor);
  }, [fetchPage, nextCursor]);

  const refresh = useCallback(() => {
    void fetchPage();
  }, [fetchPage]);

  useLiveRefresh(workspaceId, workflowId, refresh);

  const { requestDelete, cancelDelete, confirmDelete, exportReport } =
    useRunHistoryActions({
      workspaceId,
      workflowId,
      fetchPage,
      isShown,
      setError,
      pendingDelete,
      setPendingDelete,
    });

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
    exportReport,
  };
}
