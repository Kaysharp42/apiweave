import { useCallback, useEffect, useRef, useState } from "react";
import type { Run } from "@shared/types/Run";
import { apiweave, IpcError, onRunProgress } from "../utils/apiweaveClient";
import type { UseRunRecordResult } from "../types";

/** A node status that will not change again. */
const TERMINAL_NODE_STATUSES: ReadonlySet<string> = new Set([
  "passed",
  "failed",
  "skipped",
]);

/** Longest a live run's record is allowed to go without being re-read from progress events. */
const LIVE_REFRESH_WINDOW_MS = 250;

type ReadOutcome = { run: Run } | { message: string };

/** One read of the record; a failure is a message, not a throw. */
async function readRun(
  workspaceId: string,
  runId: string,
): Promise<ReadOutcome> {
  try {
    const run = (await apiweave.runs.get(workspaceId, runId)) as unknown as Run;
    return { run };
  } catch (cause) {
    return {
      message: cause instanceof IpcError ? cause.message : "Failed to load run",
    };
  }
}

/** Whether the record is still expected to change on its own. */
function isRunLive(run: Run | null): boolean {
  return run === null || run.status === "pending" || run.status === "running";
}

function useRunSubscription(
  workspaceId: string | null,
  runId: string | null,
  isLive: boolean,
  readNow: () => void,
  lastReadAt: { current: number },
) {
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelRefresh = useCallback(() => {
    if (refreshTimer.current !== null) {
      clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    }
  }, []);

  /** A terminal node status: at most one read per window. */
  const refreshSoon = useCallback(() => {
    if (refreshTimer.current !== null) return; // one is already scheduled
    const wait = Math.max(
      0,
      LIVE_REFRESH_WINDOW_MS - (Date.now() - lastReadAt.current),
    );
    if (wait === 0) {
      readNow();
      return;
    }
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      readNow();
    }, wait);
  }, [lastReadAt, readNow]);

  /** The run ended: read now and drop any scheduled read. */
  const refreshNow = useCallback(() => {
    cancelRefresh();
    readNow();
  }, [cancelRefresh, readNow]);

  useEffect(() => {
    if (workspaceId === null || runId === null || !isLive) return;
    const unsubscribe = onRunProgress(runId, (event) => {
      if (event.kind === "run.finished" || event.kind === "run.waiting") refreshNow();
      else if (
        event.kind === "node.status" &&
        TERMINAL_NODE_STATUSES.has(event.status)
      ) {
        refreshSoon();
      }
    });
    return () => {
      unsubscribe();
      cancelRefresh();
    };
  }, [workspaceId, runId, isLive, refreshNow, refreshSoon, cancelRefresh]);

  return { cancelRefresh };
}

/**
 * One run's full record.
 *
 * The first load of a run shows its spinner; while that run is pending or
 * running the same record is fetched again in place as nodes finish and when
 * the run ends, so the timeline fills without a spinner flash or a closed
 * details card. Progress-driven reads are limited to one per 250 ms, a
 * finished run is read immediately, and at most one request is in flight plus
 * one trailing request.
 *
 * A `null` id (no run selected) fetches nothing and clears what was there. A
 * late answer for a run that is no longer selected is dropped, so a slow
 * request cannot replace the record on screen.
 */
export function useRunRecord(
  workspaceId: string | null,
  runId: string | null,
): UseRunRecordResult {
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const runRef = useRef<Run | null>(null);
  runRef.current = run;

  // Only the newest run may write. A fetch that settles after the viewer moved
  // on is dropped, including its loading and error state.
  const requestSeq = useRef(0);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const lastReadAt = useRef(0);

  const applyOutcome = useCallback(
    (outcome: ReadOutcome, initial: boolean) => {
      if ("run" in outcome) {
        setRun(outcome.run);
        setError(null);
      } else if (initial || runRef.current === null) {
        // A refresh that fails keeps the record already on screen; only a
        // first load has nothing to fall back to.
        setError(outcome.message);
      }
    },
    [],
  );

  const load = useCallback(
    async (initial: boolean) => {
      if (workspaceId === null || runId === null) return;
      const seq = requestSeq.current;
      inFlight.current = true;
      lastReadAt.current = Date.now();
      if (initial) {
        setLoading(true);
        setError(null);
      }
      const outcome = await readRun(workspaceId, runId);
      if (seq !== requestSeq.current) return;
      applyOutcome(outcome, initial);
      inFlight.current = false;
      if (initial) setLoading(false);
      if (queued.current) {
        queued.current = false;
        void load(false);
      }
    },
    [workspaceId, runId, applyOutcome],
  );

  const readNow = useCallback(() => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    void load(false);
  }, [load]);

  const isLive = isRunLive(run);
  const { cancelRefresh } = useRunSubscription(
    workspaceId,
    runId,
    isLive,
    readNow,
    lastReadAt,
  );

  useEffect(() => {
    requestSeq.current += 1;
    inFlight.current = false;
    queued.current = false;
    cancelRefresh();
    lastReadAt.current = 0;
    setRun(null);
    setError(null);
    setLoading(workspaceId !== null && runId !== null);
    if (workspaceId === null || runId === null) return;
    void load(true);
  }, [workspaceId, runId, attempt, load, cancelRefresh]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { run, loading, error, retry };
}
