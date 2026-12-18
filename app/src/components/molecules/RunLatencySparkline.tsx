import type { RunLatencySparklineProps } from "../../types/RunLatencySparklineProps";

const WIDTH = 144;
const HEIGHT = 24;
const PAD = 3;
const WINDOW_MS = 7 * 24 * 3_600_000;
const SLOT_MS = 3 * 3_600_000;

/**
 * An operation's median response time per 3-hour slot over the last 7 days:
 * a green line through the slots that had calls, placed by time so a quiet day is a
 * gap, with the usual time as a dashed rule and the newest slot as a dot —
 * amber with a ring when it belongs to a slowdown (the row's Change text says
 * so in words). The scale starts at zero, so a slowdown reads as height.
 */
export function RunLatencySparkline({ slots, usualMs, slower, label }: RunLatencySparklineProps) {
  const times = slots.map((slot) => Date.parse(slot.at));
  // The window ends now, so a call that last ran days ago sits that far from the right edge.
  const end = Math.max(Date.now(), (times.length === 0 ? 0 : times[times.length - 1]!) + SLOT_MS);
  const start = end - WINDOW_MS;
  const top = Math.max(1, usualMs ?? 0, ...slots.map((slot) => slot.medianMs));
  const x = (time: number) => PAD + ((time - start) / WINDOW_MS) * (WIDTH - 2 * PAD);
  const y = (ms: number) => HEIGHT - PAD - (ms / top) * (HEIGHT - 2 * PAD);
  const points = slots.map((slot, index) => `${x(times[index]!).toFixed(1)},${y(slot.medianMs).toFixed(1)}`);
  const newest = slots.length === 0 ? null : { cx: x(times[times.length - 1]!), cy: y(slots[slots.length - 1]!.medianMs) };

  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} className="shrink-0 overflow-visible">
      {usualMs !== null && (
        <line x1={PAD} x2={WIDTH - PAD} y1={y(usualMs)} y2={y(usualMs)} className="stroke-border" strokeWidth={1} strokeDasharray="2 3" />
      )}
      {points.length > 1 && <polyline points={points.join(" ")} fill="none" className="stroke-status-success" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />}
      {newest !== null && (
        <>
          {slower && <circle cx={newest.cx} cy={newest.cy} r={4.5} fill="none" className="stroke-status-warning" strokeWidth={1.5} />}
          <circle cx={newest.cx} cy={newest.cy} r={2.25} className={slower ? "fill-status-warning" : "fill-status-success"} />
        </>
      )}
    </svg>
  );
}
