import { toast } from "sonner";

/**
 * Warnings that can arrive many at a time, each in its own toast, a few on
 * screen at once and the rest waiting their turn. Sonner alone does not queue:
 * past `visibleToasts` it hides the oldest while their timers run, so they
 * expire unread.
 */

/** One less than the toaster shows, so an unrelated toast still has a place. */
const MAX_SHOWN = 3;

interface QueuedToast {
  readonly id: string;
  /** What raised it, so its toasts can be dropped together once they are stale. */
  readonly source: string;
  readonly kind: "error" | "warning";
  readonly message: string;
  readonly duration: number;
}

let waiting: QueuedToast[] = [];
let shown: QueuedToast[] = [];
let sequence = 0;

function showNext(): void {
  while (shown.length < MAX_SHOWN) {
    const next = waiting.shift();
    if (next === undefined) return;
    shown.push(next);
    const closed = (): void => {
      if (!shown.includes(next)) return;
      shown = shown.filter((entry) => entry !== next);
      showNext();
    };
    toast[next.kind](next.message, { id: next.id, duration: next.duration, onDismiss: closed, onAutoClose: closed });
  }
}

/** Show `message` when there is room. One already on screen or waiting is not repeated. */
export function queueToast(source: string, kind: QueuedToast["kind"], message: string, duration = 8000): void {
  if ([...shown, ...waiting].some((entry) => entry.source === source && entry.message === message)) return;
  sequence += 1;
  waiting.push({ id: `queued-${sequence}`, source, kind, message, duration });
  showNext();
}

/** Close `source`'s toasts and forget the ones still waiting. */
export function dropQueuedToasts(source: string): void {
  const stale = shown.filter((entry) => entry.source === source);
  waiting = waiting.filter((entry) => entry.source !== source);
  shown = shown.filter((entry) => entry.source !== source);
  for (const entry of stale) toast.dismiss(entry.id);
  showNext();
}
