import type { MouseEvent } from "react";

export interface EdgeKeysProps {
  id: string;
  /** Where the keys sit: the edge path's midpoint, in screen coordinates. */
  labelX: number;
  labelY: number;
  show: boolean;
  /** The plus can show when the delete key does not. */
  showAdd: boolean;
  /** Absent when no step can be added here. */
  onAdd: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  onDelete: (event: MouseEvent) => void;
}
