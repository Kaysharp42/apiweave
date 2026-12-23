import { useCallback, useEffect, useRef, useState } from "react";
import type { RunOperations } from "@shared/types/RunOperations";
import { apiweave } from "../utils/apiweaveClient";
import type { RunOperationsState } from "../types/RunOperationsState";
import { useRunRefresh } from "./useRunRefresh";

/** How long run events coalesce before the operations report is read again. */
const OPERATIONS_REFRESH_MS = 5000;

/**
 * The workspace's API operations with their response times, loaded only while
 * `enabled` (the By API call tab is open) and kept current like the overview.
 *
 * The overview resolves the default once for both tabs. Null covers every environment.
 */
export function useRunOperations(
  workspaceId: string,
  environmentId: string | null,
  enabled: boolean,
): RunOperationsState {
  const [operations, setOperations] = useState<RunOperations | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const reload = useCallback(async () => {
    if (!workspaceId || !enabled) return;
    const id = ++request.current;
    try {
      const next = await apiweave.runs.operations({ workspaceId, environmentId });
      if (id !== request.current) return;
      setOperations(next);
      setError(null);
    } catch (err: unknown) {
      if (id !== request.current) return;
      setOperations(null);
      setError(err instanceof Error && err.message ? err.message : "Failed to load API calls.");
    } finally {
      if (id === request.current) setIsLoading(false);
    }
  }, [workspaceId, environmentId, enabled]);

  useEffect(() => {
    setOperations(null);
    setError(null);
    setIsLoading(true);
    void reload();
  }, [reload]);

  // A 7-day aggregate over every workflow: a run changes it by a sliver, so it follows runs slowly.
  useRunRefresh(workspaceId, reload, ["workflows", "environments"], {
    enabled,
    coalesceMs: OPERATIONS_REFRESH_MS,
  });

  return { operations, isLoading, error, reload };
}
