export interface SidebarNavProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly toggleLabel?: string;
}
