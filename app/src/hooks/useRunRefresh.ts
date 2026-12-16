import { useCallback, useEffect, useRef } from "react";
import { onProjectRunChanged, onRunProgress, onRunStarted } from "../utils/apiweaveClient";
import { useAgentWriteRefresh } from "./useAgentWriteRefresh";

/** One refetch for a burst of run events: a project run starts and finishes several runs in a row. */
const REFRESH_COALESCE_MS = 400;

/**
 * Calls `reload` when the workspace's runs change: any run that starts or
 * finishes, any project run change, and an agent's writes to `agentDomains`.
 * A burst of events is one call, and a call never starts while the previous one
 * is still running: events that arrive meanwhile become one call afterwards.
 *
 * `liveRunIds` are runs already in progress when the data was loaded; their
 * start was never seen here, so each is followed until it finishes.
 * Listens only while `enabled`.
 */
export function useRunRefresh(
  workspaceId: string,
  reload: () => void | Promise<void>,
  agentDomains: readonly string[],
  enabled = true,
  liveRunIds: readonly string[] = [],
): void {
  const latest = useRef(reload);
  latest.current = reload;
  const inFlight = useRef(false);
  const again = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      await latest.current();
    } finally {
      inFlight.current = false;
      if (again.current) {
        again.current = false;
        void refresh();
      }
    }
  }, []);

  // Followed runs live in a ref so the started-run listener and the live-run
  // effect share one set without tearing down each other's subscriptions.
  const followed = useRef(new Map<string, () => void>());
  const schedule = useRef<() => void>(() => undefined);

  const follow = useCallback((runId: string) => {
    if (followed.current.has(runId)) return;
    const stop = onRunProgress(runId, (progress) => {
      if (progress.kind !== "run.finished") return;
      schedule.current();
      followed.current.get(runId)?.();
      followed.current.delete(runId);
    });
    followed.current.set(runId, stop);
  }, []);

  useEffect(() => {
    if (!workspaceId || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    schedule.current = () => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, REFRESH_COALESCE_MS);
    };
    // A run's start is announced to everyone; its finish only on its own topic.
    const stopStarted = onRunStarted((event) => {
      if (event.workspaceId !== workspaceId) return;
      schedule.current();
      follow(event.runId);
    });
    // ProjectRun carries no workspace id; a refetch for another workspace's run is harmless.
    const stopProjectRuns = onProjectRunChanged(() => schedule.current());
    const subscriptions = followed.current;
    return () => {
      stopStarted();
      stopProjectRuns();
      for (const stop of subscriptions.values()) stop();
      subscriptions.clear();
      schedule.current = () => undefined;
      if (timer !== null) clearTimeout(timer);
    };
  }, [workspaceId, enabled, refresh, follow]);

  const liveKey = liveRunIds.join(",");
  useEffect(() => {
    if (!workspaceId || !enabled) return;
    const live = new Set(liveKey === "" ? [] : liveKey.split(","));
    for (const runId of live) follow(runId);
    // A run that is no longer live finished (or was dropped from the strip) and needs no listener.
    for (const [runId, stop] of followed.current) {
      if (live.has(runId)) continue;
      stop();
      followed.current.delete(runId);
    }
  }, [workspaceId, enabled, liveKey, follow]);

  useAgentWriteRefresh(agentDomains, refresh);
}
