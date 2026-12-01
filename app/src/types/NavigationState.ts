import type { NavSection } from "./NavSection";

export interface NavigationState {
  selectedNavVal: NavSection;
  /** The user's explicit sidebar choice: expanded column or 68px icon rail. */
  collapseNavBar: boolean;
  /** The temporary overlay drawer, used by the compact shell and the auto-rail. */
  mobileSidebarOpen: boolean;
  setNavState: (navVal: NavSection) => void;
  toggleNavBarCollapse: () => void;
  setNavBarCollapsed: (collapsed: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  toggleMobileSidebar: () => void;
}
