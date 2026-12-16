import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RunOverview } from "@shared/types/RunOverview";
import { apiweave } from "../utils/apiweaveClient";
import type { RunOverviewState } from "../types/RunOverviewState";
import { useRunRefresh } from "./useRunRefresh";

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

  // Runs in progress when the overview loaded started before anyone here was listening.
  const liveRunIds = useMemo(
    () =>
      overview === null
        ? []
        : overview.groups.flatMap((group) =>
            group.workflows.flatMap((workflow) =>
              workflow.marks.flatMap((mark) =>
                mark.runId !== null && (mark.status === "running" || mark.status === "pending") ? [mark.runId] : [],
              ),
            ),
          ),
    [overview],
  );

  useRunRefresh(workspaceId, reload, ["workflows", "projects", "environments"], true, liveRunIds);

  return { overview, isLoading, error, reload };
}
