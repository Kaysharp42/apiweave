import { useRef, useState } from "react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { Button } from "../atoms/Button";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { TruncatedText } from "../atoms/TruncatedText";
import { RunStepBars } from "./RunStepBars";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatRunDuration } from "../../utils/formatRunTime";
import { formatRunClock, startedByLabel } from "../../utils/runOverviewText";
import type { RunMarkListProps } from "../../types/RunMarkListProps";

/**
 * Narrow, a row keeps its time, glyph, who, duration and reason; from the
 * table's wide breakpoint the environment and the step track join it.
 */
const ROW =
  "grid w-full grid-cols-[6.5rem_1rem_minmax(0,8rem)_4.5rem_minmax(0,1fr)] items-center gap-3 rounded-(--aw-radius-md) px-3 py-1.5 text-left text-xs @4xl:grid-cols-[6.5rem_1rem_minmax(0,9rem)_minmax(0,7rem)_4.5rem_minmax(0,10rem)_minmax(0,1fr)]";
const WIDE_ONLY = "hidden @4xl:block";

function markText(mark: RunOverviewMark): string {
  if (mark.status === "skipped") return "Not reached: the project run stopped before it";
  if (mark.status === "failed") return mark.failureMessage ?? "Failed";
  const label = RUN_STATUS_BADGE[mark.status].label;
  return mark.iterationCount > 1 ? `${label} · ${mark.iterationCount} iterations` : label;
}

/**
 * An expanded workflow's recent runs, newest first: when, how it ended, who
 * started it, where, how long it took and in which steps, and why it failed.
 *
 * Choosing a row shows that run under the list. The rows are one tab stop:
 * ↑ and ↓ move between runs, Enter or O opens the chosen run on the canvas
 * with its Runs panel on it, Space chooses it, and R reruns a failed run's
 * failed steps.
 */
export function RunMarkList({
  marks,
  environmentName,
  selectedRunId,
  onSelect,
  onOpen,
  onRerun,
  stepsOf,
  stepScaleMs = 0,
  stepLabel = (nodeId) => nodeId,
  initialCount = 8,
}: RunMarkListProps) {
  const [showAll, setShowAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const newestFirst = [...marks].reverse();
  const selectedIndex = newestFirst.findIndex((mark) => mark.runId !== null && mark.runId === selectedRunId);
  // The chosen run stays in view even when it is older than the first few.
  const shownCount = showAll ? newestFirst.length : Math.max(initialCount, selectedIndex + 1);
  const shown = newestFirst.slice(0, shownCount);
  const choosable = shown.filter((mark) => mark.runId !== null);
  const tabStop = selectedIndex === -1 ? choosable[0]?.runId ?? null : selectedRunId;

  const focusRun = (runId: string) => {
    list.current?.querySelector<HTMLButtonElement>(`[data-run-id="${CSS.escape(runId)}"]`)?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    const current = choosable.findIndex((mark) => mark.runId === selectedRunId);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = choosable[Math.min(choosable.length - 1, Math.max(0, current + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next?.runId != null) {
        onSelect(next);
        focusRun(next.runId);
      }
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      const key = event.key.toLowerCase();
      const chosen = choosable[current];
      if (chosen === undefined) return;
      if (key === "o" || key === "enter") {
        event.preventDefault();
        onOpen(chosen);
      } else if (key === "r" && onRerun !== undefined && chosen.status === "failed") {
        event.preventDefault();
        onRerun(chosen);
      }
    }
  };

  return (
    <div className="pb-2">
      <ul ref={list} aria-label="Recent runs" className="space-y-px" onKeyDown={onKeyDown}>
        {shown.map((mark, index) => {
          const selected = mark.runId !== null && mark.runId === selectedRunId;
          const steps = mark.runId === null ? undefined : stepsOf?.(mark.runId);
          const cells = (
            <>
              <span className="tabular-nums text-text-secondary" title={new Date(mark.at).toLocaleString()}>
                {formatRunClock(mark.at)}
              </span>
              <RunStatusGlyph status={mark.status} />
              <TruncatedText className="text-text-secondary">{startedByLabel(mark.startedBy) ?? "—"}</TruncatedText>
              <span className={`${WIDE_ONLY} min-w-0`}>
                <TruncatedText className="block text-text-muted">{environmentName(mark.environmentId) ?? "No environment"}</TruncatedText>
              </span>
              <span className="text-right tabular-nums text-text-secondary">
                {mark.status === "skipped" ? "—" : formatRunDuration(mark.durationMs)}
              </span>
              <span className={WIDE_ONLY}>
                {steps !== undefined && <RunStepBars steps={steps} scaleMs={stepScaleMs} stepLabel={stepLabel} />}
              </span>
              <TruncatedText className={mark.status === "failed" ? "text-status-error" : mark.status === "completed" ? "text-status-success" : "text-text-muted"}>{markText(mark)}</TruncatedText>
            </>
          );
          return (
            // Keyed by run alone: a new run shifts every index, and a remount would drop focus.
            <li key={mark.runId ?? `${mark.projectRunId ?? "mark"}-${index}`}>
              {mark.runId !== null ? (
                <button
                  type="button"
                  data-run-id={mark.runId}
                  aria-current={selected ? "true" : undefined}
                  tabIndex={mark.runId === tabStop ? 0 : -1}
                  onClick={() => onSelect(mark)}
                  // Focusing a run chooses it, so a live run arriving never moves the selection under the keyboard.
                  onFocus={() => onSelect(mark)}
                  className={`${ROW} ${selected ? "bg-surface-hover" : "hover:bg-surface-hover"} focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)`}
                >
                  {cells}
                </button>
              ) : (
                <div className={ROW}>{cells}</div>
              )}
            </li>
          );
        })}
      </ul>
      {(showAll || newestFirst.length > shownCount) && (
        <Button variant="ghost" size="xs" className="ml-1 mt-1" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "Show fewer" : `Show all ${newestFirst.length}`}
        </Button>
      )}
    </div>
  );
}
