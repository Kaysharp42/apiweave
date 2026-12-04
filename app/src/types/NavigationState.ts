import type { NavSection } from "./NavSection";

export interface NavigationState {
  selectedNavVal: NavSection;
  /** The user's explicit sidebar choice: expanded column or 68px icon rail. */
  collapseNavBar: boolean;
  /**
   * The temporary overlay that shows the full sidebar over the canvas, used by
   * the compact shell and by the rail (chosen or auto) when a section is picked.
   * Never persisted and never the user's preference.
   */
  sidebarOverlayOpen: boolean;
  setNavState: (navVal: NavSection) => void;
  toggleNavBarCollapse: () => void;
  setNavBarCollapsed: (collapsed: boolean) => void;
  setSidebarOverlayOpen: (open: boolean) => void;
  toggleSidebarOverlay: () => void;
}
