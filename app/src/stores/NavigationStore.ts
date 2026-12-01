import { create } from "zustand";
import { persist } from "zustand/middleware";
import { AppNavBarItems } from "../constants/AppNavBar";
import type { NavigationState, NavSection } from "../types";

/**
 * Only `collapseNavBar` — the user's explicit sidebar choice — survives a
 * restart. The selected section and the overlay are per-session UI state and
 * are deliberately not persisted. The automatic rail below the narrow
 * breakpoint is derived from the viewport and never written here, so widening
 * the window restores whatever the user last chose.
 */
const useNavigationStore = create<NavigationState>()(
  persist(
    (set) => ({
      selectedNavVal: AppNavBarItems.workflows!.value as NavSection,
      collapseNavBar: false,
      mobileSidebarOpen: false,

      setNavState: (navVal: NavSection) => set({ selectedNavVal: navVal }),
      toggleNavBarCollapse: () =>
        set((state) => ({ collapseNavBar: !state.collapseNavBar })),
      setNavBarCollapsed: (collapsed: boolean) =>
        set({ collapseNavBar: collapsed }),
      setMobileSidebarOpen: (open: boolean) => set({ mobileSidebarOpen: open }),
      toggleMobileSidebar: () =>
        set((state) => ({ mobileSidebarOpen: !state.mobileSidebarOpen })),
    }),
    {
      name: "apiweave:v1:navigation",
      partialize: (state) => ({ collapseNavBar: state.collapseNavBar }),
    },
  ),
);

export default useNavigationStore;
