import { useEffect, useState } from "react";
import { apiweave, onRunProgress } from "../utils/apiweaveClient";

/** What `runId` waits for, in the host's words; null when it does not wait, or for no run. */
export function useRunWaiting(
  workspaceId: string | null,
  runId: string | null,
): string | null {
  const [heard, setHeard] = useState<{ runId: string; words: string | null } | null>(null);

  useEffect(() => {
    if (workspaceId === null || runId === null) return;
    let told = false;
    let left = false;
    const unsubscribe = onRunProgress(runId, (event) => {
      if (event.kind !== "run.waiting" && event.kind !== "run.finished") return;
      told = true;
      setHeard({ runId, words: event.kind === "run.waiting" ? event.waitingFor : null });
    });
    // Events are not kept: a wait that began before is read from the run.
    void apiweave.runs.get(workspaceId, runId).then(
      (run) => {
        if (!left && !told) setHeard({ runId, words: run.waitingFor ?? null });
      },
      () => undefined,
    );
    return () => {
      left = true;
      unsubscribe();
    };
  }, [workspaceId, runId]);

  // Never the words of the run that was on screen before.
  return heard !== null && heard.runId === runId ? heard.words : null;
}
