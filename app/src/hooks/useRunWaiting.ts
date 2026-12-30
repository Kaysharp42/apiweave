import { useEffect, useState } from "react";
import { apiweave, onReconnect, onRunProgress } from "../utils/apiweaveClient";

/** What `runId` waits for, in the host's words; null when it does not wait, or for no run. */
export function useRunWaiting(
  workspaceId: string | null,
  runId: string | null,
): string | null {
  const [heard, setHeard] = useState<{ runId: string; words: string | null } | null>(null);

  useEffect(() => {
    if (workspaceId === null || runId === null) return;
    // Only the newest is shown: a read that an event, a later read or another
    // run has overtaken is dropped.
    let newest = 0;
    const unsubscribe = onRunProgress(runId, (event) => {
      if (event.kind !== "run.waiting" && event.kind !== "run.finished") return;
      newest += 1;
      setHeard({ runId, words: event.kind === "run.waiting" ? event.waitingFor : null });
    });
    // Events are not kept: a wait that began before, or ended while the
    // connection was lost, is read from the run.
    const read = () => {
      const mine = ++newest;
      void apiweave.runs.get(workspaceId, runId).then(
        (run) => {
          if (mine === newest) setHeard({ runId, words: run.waitingFor ?? null });
        },
        () => undefined,
      );
    };
    read();
    const unsubscribeReconnect = onReconnect(read);
    return () => {
      newest += 1;
      unsubscribe();
      unsubscribeReconnect();
    };
  }, [workspaceId, runId]);

  // Never the words of the run that was on screen before.
  return heard !== null && heard.runId === runId ? heard.words : null;
}
