import { useCallback, useEffect, useRef } from "react";
import { onProjectRunChanged, onRunFinished, onRunStarted } from "../utils/apiweaveClient";
import { useAgentWriteRefresh } from "./useAgentWriteRefresh";

/** One refetch for a burst of run events: a project run starts and finishes several runs in a row. */
const REFRESH_COALESCE_MS = 400;

/**
 * Calls `reload` when the workspace's runs change: any run that starts or
 * finishes, any project run change, and an agent's writes to `agentDomains`.
 * A burst of events is one call, and a call never starts while the previous one
 * is still running: events that arrive meanwhile become one call afterwards.
 * Listens only while `enabled`.
 */
export function useRunRefresh(
  workspaceId: string,
  reload: () => void | Promise<void>,
  agentDomains: readonly string[],
  enabled = true,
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

  useEffect(() => {
    if (!workspaceId || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, REFRESH_COALESCE_MS);
    };
    const ifOurs = (event: { readonly workspaceId: string }) => {
      if (event.workspaceId === workspaceId) schedule();
    };
    const stops = [onRunStarted(ifOurs), onRunFinished(ifOurs), onProjectRunChanged(ifOurs)];
    return () => {
      for (const stop of stops) stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [workspaceId, enabled, refresh]);

  useAgentWriteRefresh(agentDomains, refresh);
}
