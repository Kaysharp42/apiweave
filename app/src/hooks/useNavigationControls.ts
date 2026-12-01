import { useShallow } from "zustand/react/shallow";
import useNavigationStore from "../stores/NavigationStore";

/**
 * The navigation store's surface, split into narrow selectors so a consumer
 * re-renders on exactly the fields it reads — the store holds one value set and
 * one action set, but they change for different reasons: section selection,
 * rail collapse, and the overlay are independent.
 *
 * Before this split, every layout component read its own handful of
 * `useNavigationStore` fields, so these hooks centralize the store's shape
 * (asserted here, once) without making a component subscribe to a field it
 * does not use.
 */

const selectNavigationSelection = (
  state: ReturnType<typeof useNavigationStore.getState>,
) => ({
  navigationSelectedValue: state.selectedNavVal,
  setNavState: state.setNavState,
});

const selectMobileSidebarControls = (
  state: ReturnType<typeof useNavigationStore.getState>,
) => ({
  mobileSidebarOpen: state.mobileSidebarOpen,
  setMobileSidebarOpen: state.setMobileSidebarOpen,
});

const selectNavBarCollapse = (
  state: ReturnType<typeof useNavigationStore.getState>,
) => ({
  isNavBarCollapsed: state.collapseNavBar,
  toggleNavBarCollapse: state.toggleNavBarCollapse,
});

/**
 * Which section is selected, and the action that selects one. Every layout
 * component that renders or drives the nav needs exactly this pair.
 */
export function useNavigationSelection() {
  return useNavigationStore(useShallow(selectNavigationSelection));
}

/**
 * The overlay drawer's open flag and its setter. Both shell branches read
 * these: compact always draws a drawer, and the auto-railed desktop opens one
 * so the workflow list stays reachable at the 800px window floor.
 */
export function useMobileSidebarControls() {
  return useNavigationStore(useShallow(selectMobileSidebarControls));
}

/**
 * Whether the sidebar is the icon rail according to the user's preference, and
 * the toggle. This is the only navigation field that persists across restarts;
 * `useSidebarChrome` combines it with the viewport's automatic rail.
 */
export function useNavBarCollapse() {
  return useNavigationStore(useShallow(selectNavBarCollapse));
}
