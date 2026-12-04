export interface SidebarNavProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  /** Show the sidebar over the canvas from a rail section click. */
  readonly onRevealSection: () => void;
  readonly toggleLabel?: string;
}
