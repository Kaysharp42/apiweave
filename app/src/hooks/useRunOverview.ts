import { useCallback, useEffect, useRef, useState } from "react";
import type { RunOverview } from "@shared/types/RunOverview";
import {
  apiweave,
  onProjectRunChanged,
  onRunProgress,
  onRunStarted,
} from "../utils/apiweaveClient";
import type { RunOverviewState } from "../types/RunOverviewState";
import { useAgentWriteRefresh } from "./useAgentWriteRefresh";

/** One refetch for a burst of run events: a project run starts and finishes several runs in a row. */
const REFRESH_COALESCE_MS = 400;

/**
 * The workspace's run overview, kept current while the page is open: any run
 * that starts or finishes in the workspace, any project run change, and an
 * agent's writes to workflows, projects or environments refetch it.
 *
 * `environmentId` omitted asks for the default environment; null covers every
 * environment. A refetch keeps the overview on screen, and an answer that
 * arrives after a newer request is dropped.
 */
export function useRunOverview(
  workspaceId: string,
  environmentId: string | null | undefined,
): RunOverviewState {
  const [overview, setOverview] = useState<RunOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const reload = useCallback(async () => {
    if (!workspaceId) return;
    const id = ++request.current;
    try {
      const next = await apiweave.runs.overview({
        workspaceId,
        ...(environmentId !== undefined ? { environmentId } : {}),
      });
      if (id !== request.current) return;
      setOverview(next);
      setError(null);
    } catch (err: unknown) {
      if (id !== request.current) return;
      setError(err instanceof Error && err.message ? err.message : "Failed to load runs.");
    } finally {
      if (id === request.current) setIsLoading(false);
    }
  }, [workspaceId, environmentId]);

  useEffect(() => {
    setIsLoading(true);
    void reload();
  }, [reload]);

  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => {
    if (!workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void latest.current();
      }, REFRESH_COALESCE_MS);
    };
    // A run's start is announced to everyone; its finish only on its own
    // topic, so each run that starts here is followed until it finishes.
    const followed = new Map<string, () => void>();
    const stopStarted = onRunStarted((event) => {
      if (event.workspaceId !== workspaceId) return;
      schedule();
      if (followed.has(event.runId)) return;
      const stop = onRunProgress(event.runId, (progress) => {
        if (progress.kind !== "run.finished") return;
        schedule();
        followed.get(event.runId)?.();
        followed.delete(event.runId);
      });
      followed.set(event.runId, stop);
    });
    const stopProjectRuns = onProjectRunChanged(schedule);
    return () => {
      stopStarted();
      stopProjectRuns();
      for (const stop of followed.values()) stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [workspaceId]);

  useAgentWriteRefresh(["workflows", "projects", "environments"], reload);

  return { overview, isLoading, error, reload };
}
