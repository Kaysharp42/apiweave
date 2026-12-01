export interface SidebarChromeState {
  /** Whether the sidebar renders as the icon rail. */
  collapsed: boolean;
  /** Whether the sidebar is a temporary overlay (auto-railed viewport, open drawer). */
  overlayOpen: boolean;
  /** Whether the viewport forces the rail regardless of the persisted preference. */
  autoRail: boolean;
  /** The sidebar's rendered width: 248 expanded, 68 as the rail. */
  width: number;
  /** Collapse/expand in flow, or open/close the overlay while auto-railed. */
  onToggle: () => void;
  /**
   * The rail toggle's accessible name. The desktop preference uses the
   * Collapse/Expand Navigation pair; the compact drawer says "Toggle sidebar".
   */
  toggleLabel?: string | undefined;
  onDismissOverlay: () => void;
}
