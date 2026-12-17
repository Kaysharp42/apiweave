import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { RunMarkSymbol } from "../atoms/RunMarkSymbol";
import { RUN_STRIP_COMPACT_SLOTS } from "../../constants/runStrip";
import type { RunStripProps } from "../../types/RunStripProps";
import { markBarFraction, stripReferenceMs } from "../../utils/runOverviewText";

const BAR_MIN_PX = 4;
const BAR_RANGE_PX = 14;

/**
 * One mark's shape, standing on the strip's baseline: a green bar for a pass, as tall
 * as the run was long (amber when it belongs to a slowdown, which the row's
 * Change text and the mark's own name also say), and for every other status its
 * own shape, shared with the run chart: a cross, a spinner ring, a clock, a
 * slashed circle, a triangle, a dash.
 */
function MarkGlyph({ status, bar, slow }: { readonly status: RunOverviewMark["status"]; readonly bar: number; readonly slow: boolean }) {
  if (status !== "completed") return <RunMarkSymbol status={status} />;
  return (
    <span
      className={`w-0.75 rounded-full ${slow ? "bg-status-warning" : "bg-status-success"}`}
      style={{ height: `${BAR_MIN_PX + BAR_RANGE_PX * bar}px` }}
    />
  );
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
 * stands out. Passes are green bars as tall as the run took; a failure is a
 * red cross. A mark
 * with a run behind it opens that run; the marks stay out of the tab order
 * (the row's own run list is the keyboard path), and each names itself.
 *
 * Under 11.25rem the marks would run together, so a strip that narrow keeps only
 * its newest `RUN_STRIP_COMPACT_SLOTS`; its own container query decides, so a
 * table only has to give the strip room to get every slot.
 */
export function RunStrip({ marks, slots, label, note, usualMs, slow, describe, onOpen }: RunStripProps) {
  const failed = marks.filter((mark) => mark.status === "failed").length;
  const reference = stripReferenceMs(marks, usualMs);
  const full = positions(marks.length, slots);
  const compact = positions(marks.length, Math.min(slots, RUN_STRIP_COMPACT_SLOTS));
  const firstCompact = compact.findIndex((at) => at !== null);
  // Each mark carries both places; the container query picks one.
  const place = (wide: string | null, narrow: string | null): React.CSSProperties =>
    ({ "--at-wide": wide ?? "0%", "--at": narrow ?? "0%" }) as React.CSSProperties;
  const at = "left-(--at) @min-[11.25rem]/strip:left-(--at-wide)";

  return (
    <div
      role="group"
      aria-label={`${label}: last ${marks.length} run${marks.length === 1 ? "" : "s"}, ${failed} failed${note === undefined ? "" : `, ${note}`}`}
      className="@container/strip px-1.5"
    >
      <div className="relative h-6">
        {marks.length > 0 && (
          <span
            aria-hidden="true"
            className={`absolute bottom-0.75 right-0 h-px bg-border ${at}`}
            style={place(full[0] ?? null, compact[firstCompact] ?? null)}
          />
        )}
        {marks.map((mark, index) => {
          const isSlow = slow?.has(index) === true;
          const text = isSlow ? `${describe(mark)} · slower than usual` : describe(mark);
          const bar = markBarFraction(mark.durationMs, reference);
          const shown = compact[index] === null ? "hidden @min-[11.25rem]/strip:flex" : "flex";
          const className = `absolute top-0 ${shown} ${at} h-6 w-3 -translate-x-1/2 items-end justify-center pb-0.75 rounded-(--aw-radius-sm)`;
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
              <MarkGlyph status={mark.status} bar={bar} slow={isSlow} />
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
              <MarkGlyph status={mark.status} bar={bar} slow={isSlow} />
            </span>
          );
        })}
      </div>
    </div>
  );
}
