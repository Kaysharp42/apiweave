import { useState } from "react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { Button } from "../atoms/Button";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatRunDuration } from "../../utils/formatRunTime";
import { formatRunClock, startedByLabel } from "../../utils/runOverviewText";
import type { RunMarkListProps } from "../../types/RunMarkListProps";

const ROW =
  "grid w-full grid-cols-[6.5rem_1rem_minmax(0,10rem)_minmax(0,8rem)_4.5rem_minmax(0,1fr)] items-center gap-3 rounded-(--aw-radius-md) px-3 py-1.5 text-left text-xs";

function markText(mark: RunOverviewMark): string {
  if (mark.status === "skipped") return "Not reached: the project run stopped before it";
  if (mark.status === "failed") return mark.failureMessage ?? "Failed";
  const label = RUN_STATUS_BADGE[mark.status].label;
  return mark.iterationCount > 1 ? `${label} · ${mark.iterationCount} iterations` : label;
}

/**
 * An expanded workflow's recent runs, newest first: when, how it ended, who
 * started it, where, how long it took and why it failed. A run opens on the
 * canvas with its Runs panel on that run.
 */
export function RunMarkList({ marks, environmentName, onOpen, initialCount = 8 }: RunMarkListProps) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...marks].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, initialCount);

  return (
    <div className="pb-2">
      <ul aria-label="Recent runs" className="space-y-px">
        {shown.map((mark, index) => {
          const cells = (
            <>
              <span className="tabular-nums text-text-secondary" title={new Date(mark.at).toLocaleString()}>
                {formatRunClock(mark.at)}
              </span>
              <RunStatusGlyph status={mark.status} />
              <span className="truncate text-text-secondary">{startedByLabel(mark.startedBy) ?? "—"}</span>
              <span className="truncate text-text-muted">{environmentName(mark.environmentId) ?? "No environment"}</span>
              <span className="text-right tabular-nums text-text-secondary">
                {mark.status === "skipped" ? "—" : formatRunDuration(mark.durationMs)}
              </span>
              <span className={`truncate ${mark.status === "failed" ? "text-status-error" : "text-text-muted"}`}>
                {markText(mark)}
              </span>
            </>
          );
          return (
            <li key={`${mark.runId ?? mark.projectRunId ?? "mark"}-${index}`}>
              {mark.runId !== null ? (
                <button
                  type="button"
                  onClick={() => onOpen(mark)}
                  className={`${ROW} hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)`}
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
      {newestFirst.length > initialCount && (
        <Button variant="ghost" size="xs" className="ml-1 mt-1" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "Show fewer" : `Show all ${newestFirst.length}`}
        </Button>
      )}
    </div>
  );
}
