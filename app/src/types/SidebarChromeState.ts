import type { SidebarPeek } from "./SidebarPeek";

export interface SidebarChromeState {
  /** Whether the sidebar renders as the icon rail. */
  collapsed: boolean;
  /** Whether the sidebar is the temporary overlay over the canvas. */
  overlayOpen: boolean;
  /** Whether the viewport forces the rail regardless of the persisted preference. */
  autoRail: boolean;
  /** The sidebar's rendered width: 248 expanded, 68 as the rail. */
  width: number;
  /** The width it takes from the main column: it floats over the rest of its own. */
  slotWidth: number;
  peek: SidebarPeek;
  /**
   * The explicit collapse/expand control: toggles the overlay while it is open
   * or while the viewport is auto-railed, and the persisted preference on a
   * wide window otherwise.
   */
  onToggle: () => void;
  /**
   * Opens the sidebar over the canvas from a rail section click. Never writes
   * the persisted preference — it is the temporary view, not a choice.
   */
  onRevealSection: () => void;
  /**
   * The rail toggle's accessible name. The desktop preference uses the
   * "Collapse navigation" / "Expand navigation" pair; the compact drawer says
   * "Toggle sidebar".
   */
  toggleLabel?: string | undefined;
  onDismissOverlay: () => void;
}
