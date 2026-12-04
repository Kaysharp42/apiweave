import type { ReactNode } from "react";

export interface OpenNodeEditorButtonProps {
  /** The canvas node whose editor should open. */
  nodeId: string;
  /** Usually text; a browser step's screenshot is a label too. */
  label: ReactNode;
  ariaLabel: string;
  className?: string;
  /**
   * `"button"` is the ghost text/icon affordance; `"frame"` drops the button's
   * fixed height so an arbitrary label — a screenshot — can fill it.
   */
  appearance?: "button" | "frame";
}
