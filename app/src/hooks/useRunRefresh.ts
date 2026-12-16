import { useEffect, useRef } from "react";
import { onProjectRunChanged, onRunProgress, onRunStarted } from "../utils/apiweaveClient";
import { useAgentWriteRefresh } from "./useAgentWriteRefresh";

/** One refetch for a burst of run events: a project run starts and finishes several runs in a row. */
const REFRESH_COALESCE_MS = 400;

/**
 * Calls `reload` when the workspace's runs change: any run that starts or
 * finishes, any project run change, and an agent's writes to `agentDomains`.
 * A burst of events is one call. Listens only while `enabled`.
 */
export function useRunRefresh(
  workspaceId: string,
  reload: () => void | Promise<void>,
  agentDomains: readonly string[],
  enabled = true,
): void {
  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => {
    if (!workspaceId || !enabled) return;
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
  }, [workspaceId, enabled]);

  useAgentWriteRefresh(agentDomains, reload);
}
