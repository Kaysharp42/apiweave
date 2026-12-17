import { useState } from "react";
import { PageScrollerContext } from "../../contexts/PageScrollerContext";
import { dragStyle } from "../../utils/windowDragStyles";
import type { PageColumnProps } from "../../types";

const COLUMN_WIDTH: Record<NonNullable<PageColumnProps["size"]>, string> = {
  wide: "max-w-[1160px]",
  narrow: "max-w-[880px]",
};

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
 * The column is 1160px at most, or 880px with `size="narrow"` for settings and
 * version history, centred, with 24px of side padding. The canvas route never
 * uses this — it is full-bleed.
 *
 * `fill` hands the scrolling to the page's own regions, so the column keeps no
 * bottom padding of its own and adds no scroll container. A scroller that needs
 * to clear the floating status bar opts in with `aw-page-scroll`; the column
 * cannot pad every `.overflow-y-auto` for them, because a page also nests
 * scrollers that do not reach the window floor (the tutorial library's list).
 *
 * A scrolling column hands its scroller to its content through
 * `PageScrollerContext`, so a long list (Home's run table) can draw only the
 * rows in view while the page scrolls as one.
 */
export function PageColumn({
  head,
  children,
  fill = false,
  size = "wide",
}: PageColumnProps) {
  const width = COLUMN_WIDTH[size];
  // State, not a ref: what reads it has to render again once the scroller exists.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        style={dragStyle}
        className="aw-top-row aw-drag-row-6 flex shrink-0 items-center gap-2 border-b border-border px-6"
      >
        {head}
      </div>

      {fill ? (
        <div
          className={`mx-auto flex min-h-0 w-full ${width} flex-1 flex-col px-6 pt-6`}
        >
          {children}
        </div>
      ) : (
        <div ref={setScroller} className="min-h-0 flex-1 overflow-y-auto">
          <div className={`mx-auto w-full ${width} px-6 pb-16 pt-6`}>
            <PageScrollerContext.Provider value={scroller}>
              {children}
            </PageScrollerContext.Provider>
          </div>
        </div>
      )}
    </div>
  );
}
