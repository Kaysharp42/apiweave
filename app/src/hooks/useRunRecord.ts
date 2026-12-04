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

/**
 * One run's full record.
 *
 * The first load of a run shows its spinner; while that run is pending or
 * running the same record is fetched again in place as nodes finish and when
 * the run ends, so the timeline fills without a spinner flash or a closed
 * details card. At most one request is in flight plus one trailing request, so
 * a burst of node events costs two reads, not one per node.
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

  const refetch = useCallback(() => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    void load(false);
  }, [load]);

  useEffect(() => {
    requestSeq.current += 1;
    inFlight.current = false;
    queued.current = false;
    setRun(null);
    setError(null);
    setLoading(workspaceId !== null && runId !== null);
    if (workspaceId === null || runId === null) return;
    void load(true);
  }, [workspaceId, runId, attempt, load]);

  const isLive =
    run === null || run.status === "pending" || run.status === "running";
  useEffect(() => {
    if (workspaceId === null || runId === null || !isLive) return;
    return onRunProgress(runId, (event) => {
      if (
        event.kind === "run.finished" ||
        (event.kind === "node.status" &&
          TERMINAL_NODE_STATUSES.has(event.status))
      ) {
        refetch();
      }
    });
  }, [workspaceId, runId, isLive, refetch]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { run, loading, error, retry };
}
