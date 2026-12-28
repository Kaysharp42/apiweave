import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { SidebarNavItems } from "../constants/SidebarNav";
import type { NavigationState, NavSection } from "../types";
import { pageStorage } from "../utils/pageStorage";

/**
 * Only `collapseNavBar` — the user's explicit sidebar choice — survives a
 * restart. The selected section and the temporary overlay are per-session UI
 * state and are deliberately not persisted. The automatic rail below the narrow
 * breakpoint is derived from the viewport and never written here, so widening
 * the window restores whatever the user last chose.
 */
const useNavigationStore = create<NavigationState>()(
  persist(
    (set) => ({
      selectedNavVal: SidebarNavItems.workflows!.value as NavSection,
      collapseNavBar: false,
      sidebarOverlayOpen: false,

      setNavState: (navVal: NavSection) => set({ selectedNavVal: navVal }),
      toggleNavBarCollapse: () =>
        set((state) => ({ collapseNavBar: !state.collapseNavBar })),
      setNavBarCollapsed: (collapsed: boolean) =>
        set({ collapseNavBar: collapsed }),
      setSidebarOverlayOpen: (open: boolean) =>
        set({ sidebarOverlayOpen: open }),
      toggleSidebarOverlay: () =>
        set((state) => ({ sidebarOverlayOpen: !state.sidebarOverlayOpen })),
    }),
    {
      name: "apiweave:v1:navigation",
      storage: createJSONStorage(() => pageStorage),
      partialize: (state) => ({ collapseNavBar: state.collapseNavBar }),
    },
  ),
);

export default useNavigationStore;
