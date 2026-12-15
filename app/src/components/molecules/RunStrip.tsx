import { X } from "lucide-react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { RUN_STRIP_COMPACT_SLOTS } from "../../constants/runStrip";
import type { RunStripProps } from "../../types/RunStripProps";

/** One mark's shape: a quiet dot for a pass, a cross for a failure, a ring while live, a dash for a skip. */
function MarkGlyph({ status }: { readonly status: RunOverviewMark["status"] }) {
  switch (status) {
    case "completed":
      return <span className="h-1.5 w-1.5 rounded-full bg-text-muted" />;
    case "failed":
      return <X className="h-3 w-3 text-status-error" strokeWidth={3.5} />;
    case "running":
      return <span className="h-2 w-2 rounded-full border-[1.5px] border-status-running" />;
    case "interrupted":
      return <span className="h-2 w-2 rounded-full border-[1.5px] border-status-warning" />;
    case "pending":
    case "cancelled":
      return <span className="h-2 w-2 rounded-full border-[1.5px] border-text-muted" />;
    case "skipped":
      return <span className="h-0.5 w-2 rounded-full bg-text-muted" />;
  }
}

/**
 * Where each mark sits, as a percentage of the strip: the newest of `window`
 * slots at the right edge, or null when the mark is older than the window.
 */
function positions(count: number, window: number): ReadonlyArray<string | null> {
  const first = Math.max(0, count - window);
  const offset = Math.max(0, window - count);
  return Array.from({ length: count }, (_, index) =>
    index < first ? null : `${window <= 1 ? 100 : ((offset + index - first) / (window - 1)) * 100}%`,
  );
}

/**
 * A row's recent runs as marks on one line, newest at the right edge.
 *
 * Every strip in a table has the same number of slots and is right-aligned,
 * so the newest runs form one column down the page and a row that turned red
 * stands out. Passes are quiet; a failure is a cross in the error ink. A mark
 * with a run behind it opens that run; the marks stay out of the tab order
 * (the row's own run list is the keyboard path), and each names itself.
 *
 * Under 14rem the marks would run together, so a strip that narrow keeps only
 * its newest `RUN_STRIP_COMPACT_SLOTS`; its own container query decides, so a
 * table only has to give the strip room to get every slot.
 */
export function RunStrip({ marks, slots, label, describe, onOpen }: RunStripProps) {
  const failed = marks.filter((mark) => mark.status === "failed").length;
  const full = positions(marks.length, slots);
  const compact = positions(marks.length, Math.min(slots, RUN_STRIP_COMPACT_SLOTS));
  const firstCompact = compact.findIndex((at) => at !== null);
  // Each mark carries both places; the container query picks one.
  const place = (wide: string | null, narrow: string | null): React.CSSProperties =>
    ({ "--at-wide": wide ?? "0%", "--at": narrow ?? "0%" }) as React.CSSProperties;
  const at = "left-(--at) @min-[14rem]/strip:left-(--at-wide)";

  return (
    <div
      role="group"
      aria-label={`${label}: last ${marks.length} run${marks.length === 1 ? "" : "s"}, ${failed} failed`}
      className="@container/strip px-1.5"
    >
      <div className="relative h-6">
        {marks.length > 0 && (
          <span
            aria-hidden="true"
            className={`absolute right-0 top-1/2 h-px bg-border ${at}`}
            style={place(full[0] ?? null, compact[firstCompact] ?? null)}
          />
        )}
        {marks.map((mark, index) => {
          const text = describe(mark);
          const shown = compact[index] === null ? "hidden @min-[14rem]/strip:flex" : "flex";
          const className = `absolute top-0 ${shown} ${at} h-6 w-3 -translate-x-1/2 items-center justify-center rounded-(--aw-radius-sm)`;
          const style = place(full[index] ?? null, compact[index] ?? null);
          return mark.runId !== null && onOpen !== undefined ? (
            <button
              key={`${mark.runId}-${index}`}
              type="button"
              tabIndex={-1}
              title={text}
              aria-label={text}
              onClick={() => onOpen(mark)}
              className={`${className} cursor-pointer hover:bg-surface-hover`}
              style={style}
            >
              <MarkGlyph status={mark.status} />
            </button>
          ) : (
            <span
              key={`${mark.projectRunId ?? "mark"}-${index}`}
              role="img"
              title={text}
              aria-label={text}
              className={className}
              style={style}
            >
              <MarkGlyph status={mark.status} />
            </span>
          );
        })}
      </div>
    </div>
  );
}
