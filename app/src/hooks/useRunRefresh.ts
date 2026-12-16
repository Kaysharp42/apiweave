import { useCallback, useEffect, useRef } from "react";
import { onProjectRunChanged, onRunFinished, onRunStarted } from "../utils/apiweaveClient";
import type { UseRunRefreshOptions } from "../types/UseRunRefreshOptions";
import { useAgentWriteRefresh } from "./useAgentWriteRefresh";

/** One refetch for a burst of run events: a project run starts and finishes several runs in a row. */
const DEFAULT_COALESCE_MS = 400;

/**
 * Calls `reload` when the workspace's runs change: any run that starts or
 * finishes, any project run change, and an agent's writes to `agentDomains`.
 *
 * `reload` is told what changed: the workflows whose runs the events named
 * (accumulated over the burst), or `null` when anything may have changed — an
 * agent's write to a watched domain, or a project run that names no workflow.
 * A burst of events is one call, and a call never starts while the previous one
 * is still running: events that arrive meanwhile become one call afterwards,
 * carrying everything that arrived. Listens only while `enabled`; `coalesceMs`
 * is how long a burst may keep growing before the call.
 */
export function useRunRefresh(
  workspaceId: string,
  reload: (changedWorkflowIds: ReadonlySet<string> | null) => void | Promise<void>,
  agentDomains: readonly string[],
  { enabled = true, coalesceMs = DEFAULT_COALESCE_MS }: UseRunRefreshOptions = {},
): void {
  const latest = useRef(reload);
  latest.current = reload;
  const inFlight = useRef(false);
  const again = useRef(false);
  // What the events since the last call named; `everything` wins over the ids.
  const changed = useRef(new Set<string>());
  const everything = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    // An earlier call already took what the events named.
    if (!everything.current && changed.current.size === 0) return;
    inFlight.current = true;
    const scope = everything.current ? null : changed.current;
    changed.current = new Set();
    everything.current = false;
    try {
      await latest.current(scope);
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
      }, coalesceMs);
    };
    const stops = [
      onRunStarted((event) => {
        if (event.workspaceId !== workspaceId) return;
        changed.current.add(event.workflowId);
        schedule();
      }),
      onRunFinished((event) => {
        if (event.workspaceId !== workspaceId) return;
        changed.current.add(event.workflowId);
        schedule();
      }),
      onProjectRunChanged((projectRun) => {
        if (projectRun.workspaceId !== workspaceId) return;
        if (projectRun.items.length === 0) everything.current = true;
        for (const item of projectRun.items) changed.current.add(item.workflowId);
        schedule();
      }),
    ];
    return () => {
      for (const stop of stops) stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [workspaceId, enabled, coalesceMs, refresh]);

  const refreshEverything = useCallback(() => {
    everything.current = true;
    return refresh();
  }, [refresh]);
  useAgentWriteRefresh(agentDomains, refreshEverything);
}
