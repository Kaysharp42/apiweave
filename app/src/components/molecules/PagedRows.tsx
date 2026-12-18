import { useContext, useLayoutEffect, useRef, useState } from "react";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { PageScrollerContext } from "../../contexts/PageScrollerContext";
import type { PagedRowsProps } from "../../types";
import { IconButton } from "../atoms/IconButton";

const MAX_ROWS = 10;

export function PagedRows<T>({ rows, rowHeight, children }: PagedRowsProps<T>) {
  const scroller = useContext(PageScrollerContext);
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(MAX_ROWS);
  const [anchor, setAnchor] = useState(0);

  useLayoutEffect(() => {
    const column = scroller?.firstElementChild;
    const list = body.current;
    if (!scroller || !column || !list) return;
    const measure = () => {
      // Exclude the whole list so opening a detail panel never changes the page size.
      const available = scroller.clientHeight - column.getBoundingClientRect().height + list.getBoundingClientRect().height;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!rem || !scroller.clientHeight) return;
      const space = available / rem;
      const controls = rows.length > MAX_ROWS || rows.length * rowHeight > space ? 2.5 : 0;
      setSize(Math.max(1, Math.min(MAX_ROWS, Math.floor((space - controls) / rowHeight))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(column);
    return () => observer.disconnect();
  }, [scroller, rowHeight, rows.length]);

  const pages = Math.ceil(rows.length / size);
  const page = Math.max(0, Math.min(Math.floor(anchor / size), pages - 1));
  const start = page * size;
  const go = (index: number) => {
    setAnchor(index * size);
    if (scroller) scroller.scrollTop = 0;
  };
  return (
    <div ref={body}>
      {rows.slice(start, start + size).map(children)}
      {pages > 1 && (
        <nav aria-label="Pagination" className="flex h-10 items-center gap-1 border-t border-border px-4 text-xs tabular-nums text-text-secondary">
          <span className="mr-auto">{start + 1}–{Math.min(start + size, rows.length)} of {rows.length}</span>
          <IconButton tooltip="First page" disabled={page === 0} onClick={() => go(0)}><ChevronFirst size={16} /></IconButton>
          <IconButton tooltip="Previous page" disabled={page === 0} onClick={() => go(page - 1)}><ChevronLeft size={16} /></IconButton>
          <span aria-live="polite" aria-atomic="true" className="px-2">Page {page + 1} of {pages}</span>
          <IconButton tooltip="Next page" disabled={page === pages - 1} onClick={() => go(page + 1)}><ChevronRight size={16} /></IconButton>
          <IconButton tooltip="Last page" disabled={page === pages - 1} onClick={() => go(pages - 1)}><ChevronLast size={16} /></IconButton>
        </nav>
      )}
    </div>
  );
}
