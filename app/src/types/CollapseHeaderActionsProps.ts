import type { ReactNode } from "react";

export interface CollapseHeaderActionsProps {
  actions?: ReactNode;
  collapsible: boolean;
  expanded: boolean;
  onToggle: () => void;
  /** What collapses: "section" or "panel", for the toggle's accessible name. */
  noun: string;
}
