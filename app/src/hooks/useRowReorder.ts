import { useState, type DragEvent } from "react";
import type { RowReorder } from "../types/RowReorder";

interface Drag {
  readonly id: string;
  readonly over: string | null;
  readonly side: "before" | "after";
}

/**
 * Reordering one list of rows, by dragging a row or by its menu's Move up and
 * Move down. A row can only be dropped in the list it came from. Without
 * `onReorder` (a filtered list, whose neighbours are not its real ones) the
 * rows stay put.
 */
export function useRowReorder(
  ids: readonly string[],
  onReorder: ((ids: string[]) => void) | undefined,
) {
  const [drag, setDrag] = useState<Drag | null>(null);

  const place = (id: string, target: string, side: Drag["side"]) => {
    if (id === target || !ids.includes(id)) return;
    const next = ids.filter((other) => other !== id);
    next.splice(next.indexOf(target) + (side === "after" ? 1 : 0), 0, id);
    if (next.some((other, index) => other !== ids[index])) onReorder?.(next);
  };

  /** For the list itself, so a drop in the gap between two rows counts. */
  const listProps = {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (drag?.over == null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (drag?.over == null) return;
      event.preventDefault();
      setDrag(null);
      place(drag.id, drag.over, drag.side);
    },
  };

  const rowReorder = (id: string): RowReorder | undefined => {
    if (onReorder === undefined || ids.length < 2) return undefined;
    const index = ids.indexOf(id);
    const [above, below] = [ids[index - 1], ids[index + 1]];
    return {
      dragProps: {
        draggable: true,
        onDragStart: (event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-apiweave-row", id);
          setDrag({ id, over: null, side: "before" });
        },
        onDragOver: (event) => {
          if (drag === null) return;
          const { top, height } = event.currentTarget.getBoundingClientRect();
          const side = event.clientY > top + height / 2 ? "after" : "before";
          if (drag.over !== id || drag.side !== side) {
            setDrag({ id: drag.id, over: id, side });
          }
        },
        onDragEnd: () => setDrag(null),
      },
      isDragged: drag?.id === id,
      dropSide: drag !== null && drag.over === id && drag.id !== id ? drag.side : null,
      moveUp: above === undefined ? undefined : () => place(id, above, "before"),
      moveDown: below === undefined ? undefined : () => place(id, below, "after"),
    };
  };

  return { listProps, rowReorder };
}
