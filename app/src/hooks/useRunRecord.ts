import { useCallback, useEffect, useState } from "react";
import type { Run } from "@shared/types/Run";
import { apiweave, IpcError } from "../utils/apiweaveClient";
import type { UseRunRecordResult } from "../types";

/**
 * One run's full record, fetched whenever the ids change and again on `retry`.
 * A `null` id (no run selected, or the viewer closed) fetches nothing and
 * clears what was there. A late answer for a run that is no longer selected is
 * dropped, so a slow request cannot replace the record on screen.
 */
export function useRunRecord(
  workspaceId: string | null,
  runId: string | null,
): UseRunRecordResult {
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (workspaceId === null || runId === null) {
      setRun(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiweave
      .runs.get(workspaceId, runId)
      .then((record) => {
        if (!cancelled) setRun(record as unknown as Run);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(
          cause instanceof IpcError ? cause.message : "Failed to load run",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, runId, attempt]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { run, loading, error, retry };
}
