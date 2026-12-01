import { dragStyle } from "../../utils/windowDragStyles";
import type { PageColumnProps } from "../../types";

/**
 * The layout every page route shares: the window's drag row, then a centred
 * content column.
 *
 * The row is `--aw-top-row` tall (36px, 40px on macOS) exactly like the
 * sidebar's head, so the two bottom edges line up across the window. It is not
 * where a page puts its title: a 22px heading and its subtitle would make it
 * taller than the sidebar's head, so the title lives in the column below (see
 * `PageTitle`).
 *
 * The column is 1160px at most, centred, with 24px of side padding. The canvas
 * route never uses this — it is full-bleed.
 */
export function PageColumn({ head, children, fill = false }: PageColumnProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        style={dragStyle}
        className="aw-top-row aw-drag-row-6 flex shrink-0 items-center gap-2 border-b border-border px-6 dark:border-border-dark"
      >
        {head}
      </div>

      {fill ? (
        <div className="mx-auto flex min-h-0 w-full max-w-[1160px] flex-1 flex-col px-6 pb-16 pt-6">
          {children}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1160px] px-6 pb-16 pt-6">
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
