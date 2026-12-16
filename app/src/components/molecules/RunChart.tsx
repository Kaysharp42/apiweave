import { useRef } from "react";
import { Diamond } from "lucide-react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { RunMarkSymbol } from "../atoms/RunMarkSymbol";
import type { RunChartProps } from "../../types/RunChartProps";
import { formatRunDuration } from "../../utils/formatRunTime";
import { formatRunClock, markBarFraction } from "../../utils/runOverviewText";
import { editMarkerText } from "../../utils/runWorkflowDetailText";

/** The chart's scale: its longest run, or one and a half usual times, whichever is more. */
function chartScaleMs(marks: readonly RunOverviewMark[], usualMs: number | null): number {
  const longest = Math.max(0, ...marks.map((mark) => mark.durationMs ?? 0));
  return Math.max(longest, (usualMs ?? 0) * 1.5, 1);
}

/** A run's column content: a bar as tall as the run took, a cross on a failure, and for every other status its own shape, shared with the strip. */
function RunColumn({ mark, fraction, selected }: { readonly mark: RunOverviewMark; readonly fraction: number; readonly selected: boolean }) {
  const height = { height: `${Math.max(4, fraction * 100)}%` };
  switch (mark.status) {
    case "completed":
      return <span className={`w-1.5 rounded-t-(--aw-radius-sm) ${selected ? "bg-status-success" : "bg-status-success/70"}`} style={height} />;
    case "failed":
      return (
        <span className="flex h-full flex-col items-center justify-end gap-0.5">
          <RunMarkSymbol status="failed" />
          <span className="w-1.5 rounded-t-(--aw-radius-sm) bg-status-error" style={height} />
        </span>
      );
    default:
      return <RunMarkSymbol status={mark.status} />;
  }
}

/**
 * An expanded workflow's last runs as a column chart: each run a bar as tall
 * as it took against the chart's longest, the usual time as a dashed line, and
 * a diamond between two runs where the workflow was edited — so a slowdown or a
 * new failure can be read against the change that came before it.
 *
 * Runs are clickable to show them below, and the columns are one tab stop:
 * ← moves to the older run, → to the newer, Home/End to the oldest/newest, and
 * Enter or O opens the chosen run on the canvas.
 */
export function RunChart({ marks, slots, label, usualMs, editMarkers, selectedRunId, describe, onSelect, onOpen }: RunChartProps) {
  const chart = useRef<HTMLDivElement>(null);
  const shown = marks.slice(-slots);
  const offset = slots - shown.length;
  const scale = chartScaleMs(shown, usualMs);
  const column = (index: number) => ((offset + index) / slots) * 100;
  const indexOf = new Map(shown.flatMap((mark, index) => (mark.runId === null ? [] : [[mark.runId, index] as const])));
  const markers = editMarkers.flatMap((marker) => {
    const after = indexOf.get(marker.afterRunId);
    return after === undefined || after === 0 ? [] : [{ marker, at: column(after) }];
  });
  const first = shown[0];
  const last = shown[shown.length - 1];
  const runnable = shown.filter((mark) => mark.runId !== null && mark.status !== "skipped");
  const selectedIndex = runnable.findIndex((mark) => mark.runId === selectedRunId);
  const currentIndex = selectedIndex === -1 ? runnable.length - 1 : selectedIndex;
  const tabStop = selectedIndex === -1 ? (runnable[runnable.length - 1]?.runId ?? null) : selectedRunId;

  const focusRun = (runId: string) => {
    chart.current?.querySelector<HTMLButtonElement>(`[data-run-id="${CSS.escape(runId)}"]`)?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      if (runnable.length === 0) return;
      const nextIndex =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? runnable.length - 1
            : event.key === "ArrowLeft"
              ? Math.max(0, currentIndex - 1)
              : Math.min(runnable.length - 1, currentIndex + 1);
      const next = runnable[nextIndex];
      if (next?.runId != null) {
        onSelect(next);
        focusRun(next.runId);
      }
      return;
    }
    const chosen = runnable[currentIndex];
    if (chosen === undefined) return;
    const key = event.key.toLowerCase();
    if (key === "enter" || key === "o") {
      event.preventDefault();
      onOpen(chosen);
    }
  };

  return (
    <div ref={chart} role="group" aria-label={`${label}: time taken by the last ${shown.length} run${shown.length === 1 ? "" : "s"}`} className="pr-16" onKeyDown={onKeyDown}>
      {/* Edit markers ride above the plot, on the line between the two runs. */}
      <div className="relative h-4">
        {markers.map(({ marker, at }) => {
          const text = editMarkerText(marker);
          return (
            <span
              key={`${marker.beforeRunId}-${marker.afterRunId}`}
              role="img"
              aria-label={text}
              title={text}
              className="absolute top-0.5 flex h-3 w-3 -translate-x-1/2 items-center justify-center text-text-secondary"
              style={{ left: `${at}%` }}
            >
              <Diamond aria-hidden="true" className="h-2.5 w-2.5" fill="currentColor" strokeWidth={1.5} />
            </span>
          );
        })}
      </div>
      <div className="relative h-16 border-b border-border">
        {markers.map(({ marker, at }) => (
          <span
            key={`line-${marker.beforeRunId}-${marker.afterRunId}`}
            aria-hidden="true"
            className="absolute inset-y-0 border-l border-dashed border-border"
            style={{ left: `${at}%` }}
          />
        ))}
        {usualMs !== null && usualMs > 0 && (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-dashed border-text-muted/50"
            style={{ bottom: `${markBarFraction(usualMs, scale) * 100}%` }}
          >
            <span className="absolute -top-2 left-full ml-2 whitespace-nowrap text-2xs tabular-nums text-text-muted">
              usual {formatRunDuration(Math.round(usualMs))}
            </span>
          </span>
        )}
        {shown.map((mark, index) => {
          const selected = mark.runId !== null && mark.runId === selectedRunId;
          const text = describe(mark);
          const style = { left: `${column(index)}%`, width: `${100 / slots}%` };
          const content = <RunColumn mark={mark} fraction={markBarFraction(mark.durationMs, scale)} selected={selected} />;
          return mark.runId !== null && mark.status !== "skipped" ? (
            // Keyed by run alone: a new run shifts every index, and a remount would drop focus.
            // Focusing a run chooses it, so a live run arriving never moves the selection under the keyboard.
            <button
              key={mark.runId}
              type="button"
              data-run-id={mark.runId}
              tabIndex={mark.runId === tabStop ? 0 : -1}
              title={text}
              aria-label={text}
              aria-pressed={selected}
              onClick={() => onSelect(mark)}
              onFocus={() => onSelect(mark)}
              className={`absolute inset-y-0 flex cursor-pointer items-end justify-center rounded-t-(--aw-radius-sm) hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) ${selected ? "bg-surface-hover" : ""}`}
              style={style}
            >
              {content}
            </button>
          ) : (
            <span key={`${mark.projectRunId ?? "mark"}-${index}`} role="img" title={text} aria-label={text} className="absolute inset-y-0 flex items-end justify-center" style={style}>
              {content}
            </span>
          );
        })}
      </div>
      {first !== undefined && last !== undefined && (
        <div aria-hidden="true" className="flex justify-between pt-1 text-2xs tabular-nums text-text-muted" style={{ paddingLeft: `${(offset / slots) * 100}%` }}>
          <span>{formatRunClock(first.at)}</span>
          {shown.length > 1 && <span>{formatRunClock(last.at)}</span>}
        </div>
      )}
    </div>
  );
}
