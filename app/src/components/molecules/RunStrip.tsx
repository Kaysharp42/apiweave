import { X } from "lucide-react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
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
 * A row's recent runs as marks on one line, newest at the right edge.
 *
 * Every strip in a table has the same number of slots and is right-aligned,
 * so the newest runs form one column down the page and a row that turned red
 * stands out. Passes are quiet; a failure is a cross in the error ink. A mark
 * with a run behind it opens that run; the marks stay out of the tab order
 * (the row's own run list is the keyboard path), and each names itself.
 */
export function RunStrip({ marks, slots, label, describe, onOpen }: RunStripProps) {
  const failed = marks.filter((mark) => mark.status === "failed").length;
  const offset = Math.max(0, slots - marks.length);
  const position = (index: number): string =>
    `${slots <= 1 ? 100 : ((offset + index) / (slots - 1)) * 100}%`;

  return (
    <div
      role="group"
      aria-label={`${label}: last ${marks.length} run${marks.length === 1 ? "" : "s"}, ${failed} failed`}
      className="px-1.5"
    >
      <div className="relative h-6">
        {marks.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-0 top-1/2 h-px bg-border"
            style={{ left: position(0) }}
          />
        )}
        {marks.map((mark, index) => {
          const text = describe(mark);
          const className =
            "absolute top-0 flex h-6 w-3 -translate-x-1/2 items-center justify-center rounded-(--aw-radius-sm)";
          return mark.runId !== null && onOpen !== undefined ? (
            <button
              key={`${mark.runId}-${index}`}
              type="button"
              tabIndex={-1}
              title={text}
              aria-label={text}
              onClick={() => onOpen(mark)}
              className={`${className} cursor-pointer hover:bg-surface-hover`}
              style={{ left: position(index) }}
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
              style={{ left: position(index) }}
            >
              <MarkGlyph status={mark.status} />
            </span>
          );
        })}
      </div>
    </div>
  );
}
