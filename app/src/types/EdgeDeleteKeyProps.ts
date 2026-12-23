import type { MouseEvent } from "react";

export interface EdgeDeleteKeyProps {
  id: string;
  /** Where the key sits: the edge path's midpoint, in screen coordinates. */
  labelX: number;
  labelY: number;
  showDelete: boolean;
  onDelete: (event: MouseEvent) => void;
}
