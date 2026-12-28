import { useCallback, useEffect, useRef, useState } from "react";
import { selectCanvasTip } from "../canvas/tips";
import type { CanvasTipContext } from "../types/CanvasTipContext";
import { pageStorage } from "../utils/pageStorage";

const STORAGE_PREFIX = "apiweave.canvasTips.dismissed.";
const SETTLE_MS = 500;

function dismissedTips(): Set<string> {
  return new Set(
    pageStorage
      .keys()
      .filter((key) => key.startsWith(STORAGE_PREFIX))
      .map((key) => key.slice(STORAGE_PREFIX.length)),
  );
}

/**
 * Settles selection-driven hints after a marquee ends and remembers dismissals.
 * A canvas tip is guidance, not an interruption, so a live run suppresses it.
 */
export function useCanvasTip(context: CanvasTipContext) {
  const [settledContext, setSettledContext] = useState(context);
  const [dismissed, setDismissed] = useState(dismissedTips);
  const seenThisSession = useRef(new Set<string>());
  const [activeTip, setActiveTip] = useState<ReturnType<typeof selectCanvasTip>>(
    null,
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => setSettledContext(context), SETTLE_MS);
    return () => window.clearTimeout(timeout);
  }, [context]);

  const candidate = selectCanvasTip(settledContext, dismissed);
  useEffect(() => {
    if (candidate === null) {
      setActiveTip(null);
      return;
    }
    // Read and marked out here: React may run a state updater twice.
    const seen = seenThisSession.current.has(candidate.id);
    seenThisSession.current.add(candidate.id);
    setActiveTip((current) => {
      if (current?.id === candidate.id) return current;
      return seen ? null : candidate;
    });
  }, [candidate]);

  // A run suppresses tips through `selectCanvasTip`, but that answer only
  // reaches `settledContext` after `SETTLE_MS`. Clearing here means a tip does
  // not sit under the run camera for half a second after the run starts.
  useEffect(() => {
    if (context.isRunning) setActiveTip(null);
  }, [context.isRunning]);

  const dismiss = useCallback((id: string) => {
    setDismissed((current) => new Set(current).add(id));
    setActiveTip((current) => (current?.id === id ? null : current));
    pageStorage.setItem(`${STORAGE_PREFIX}${id}`, "1");
  }, []);

  return { tip: activeTip, dismiss };
}
