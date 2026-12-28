import type { SidebarPeek } from "./SidebarPeek";

export interface SidebarProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onRevealSection: () => void;
  readonly toggleLabel?: string;
  readonly peek?: SidebarPeek;
}
