import type { DragEventHandler } from "react";

/** How one sidebar row is moved within its list, and how it looks while a row is dragged. */
export interface RowReorder {
  /** For the row's plate: it is what is dragged, and what a dragged row is dropped beside. */
  readonly dragProps: {
    readonly draggable: true;
    readonly onDragStart: DragEventHandler<HTMLElement>;
    readonly onDragOver: DragEventHandler<HTMLElement>;
    readonly onDragEnd: DragEventHandler<HTMLElement>;
  };
  readonly isDragged: boolean;
  /** The side of this row the dragged one would land on. */
  readonly dropSide: "before" | "after" | null;
  /** Undefined on the first row. */
  readonly moveUp: (() => void) | undefined;
  /** Undefined on the last row. */
  readonly moveDown: (() => void) | undefined;
}
