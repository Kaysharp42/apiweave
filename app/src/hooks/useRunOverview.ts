import { useCallback, useEffect, useRef, useState } from "react";
import { RUN_OVERVIEW_MAX_WORKFLOW_IDS } from "@shared/run-overview/limits";
import type { RunOverview } from "@shared/types/RunOverview";
import { apiweave } from "../utils/apiweaveClient";
import { mergeRunOverview } from "../utils/mergeRunOverview";
import type { RunOverviewState } from "../types/RunOverviewState";
import { useRunRefresh } from "./useRunRefresh";

/** Whether the overview on screen can take a read of just these workflows: it is this workspace's, they are all in it, and there are few enough to name. */
function canMergeScoped(current: RunOverview | null, workspaceId: string, names: readonly string[]): current is RunOverview {
  return (
    current !== null &&
    current.workspaceId === workspaceId &&
    names.length > 0 &&
    names.length <= RUN_OVERVIEW_MAX_WORKFLOW_IDS &&
    names.every((workflowId) => current.groups.some((group) => group.workflows.some((workflow) => workflow.workflowId === workflowId)))
  );
}

/**
 * The workspace's run overview, kept current while the page is open.
 *
 * Runs starting and finishing refetch only the workflows they name and merge
 * them into the overview on screen: the whole read costs a main-process turn
 * per workflow in the workspace, and a project run fires these events by the
 * dozen. Everything else reads the whole overview again: the first load, a new
 * environment, an agent's writes to workflows, projects or environments, a
 * retry after an error, and any run event naming a workflow the overview does
 * not hold or too many to name.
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
  // Every request, whole or scoped, takes the next number; only the newest may write.
  const request = useRef(0);
  const wholeInFlight = useRef(false);
  // What is on screen, for the next scoped merge to build on.
  const shown = useRef<RunOverview | null>(null);
  const failed = useRef(false);

  const show = useCallback((next: RunOverview) => {
    shown.current = next;
    failed.current = false;
    setOverview(next);
    setError(null);
  }, []);

  const fail = useCallback((err: unknown, fallback: string) => {
    failed.current = true;
    setError(err instanceof Error && err.message ? err.message : fallback);
  }, []);

  const reload = useCallback(async () => {
    if (!workspaceId) return;
    const id = ++request.current;
    wholeInFlight.current = true;
    try {
      const next = await apiweave.runs.overview({
        workspaceId,
        ...(environmentId !== undefined ? { environmentId } : {}),
      });
      if (id !== request.current) return;
      show(next);
    } catch (err: unknown) {
      if (id !== request.current) return;
      fail(err, "Failed to load runs.");
    } finally {
      if (id === request.current) {
        wholeInFlight.current = false;
        setIsLoading(false);
      }
    }
  }, [workspaceId, environmentId, show, fail]);

  useEffect(() => {
    // Never offer runs from the previous environment under the new picker label.
    shown.current = null;
    setOverview(null);
    setError(null);
    setIsLoading(true);
    void reload();
  }, [reload]);

  const refreshWorkflows = useCallback(
    async (workflowIds: ReadonlySet<string>) => {
      const current = shown.current;
      const names = [...workflowIds];
      // A whole read answers for everything, so an unnamed event rides along on one in flight.
      if (failed.current || wholeInFlight.current || !canMergeScoped(current, workspaceId, names)) {
        await reload();
        return;
      }
      const id = ++request.current;
      try {
        // The environment the screen shows, never the default again: that may have moved since.
        const scoped = await apiweave.runs.overview({
          workspaceId,
          environmentId: current.environmentId,
          workflowIds: names,
        });
        if (id !== request.current) return;
        const merged = shown.current === null ? null : mergeRunOverview(shown.current, scoped, names);
        if (merged === null) {
          await reload();
          return;
        }
        show(merged);
      } catch (err: unknown) {
        if (id !== request.current) return;
        fail(err, "Failed to load runs.");
      }
    },
    [workspaceId, reload, show, fail],
  );

  useRunRefresh(workspaceId, (changed) => (changed === null ? reload() : refreshWorkflows(changed)), [
    "workflows",
    "projects",
    "environments",
  ]);

  return { overview, isLoading, error, reload };
}
