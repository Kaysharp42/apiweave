import useNavigationStore from "../stores/NavigationStore";
import useKeyboardShortcuts from "./useKeyboardShortcuts";
import { AUTO_RAIL_QUERY } from "./useSidebarChrome";

/**
 * Ctrl+B, mounted by the shell instead of by the canvas.
 *
 * The canvas stands its own shortcuts down while a page route covers it, but
 * the sidebar belongs to every route: on a Settings page at a narrow width
 * Ctrl+B has to open the same overlay the rail's toggle does. The rule matches
 * `useSidebarChrome`'s — while the viewport forces the rail the shortcut opens
 * and closes the overlay, and on a wide window it writes the user's collapse
 * preference.
 */
export function useSidebarShortcut(): void {
  useKeyboardShortcuts({
    onToggleSidebar: () => {
      const nav = useNavigationStore.getState();
      const autoRail =
        typeof window.matchMedia === "function" &&
        window.matchMedia(AUTO_RAIL_QUERY).matches;
      if (autoRail) nav.toggleSidebarOverlay();
      else nav.toggleNavBarCollapse();
    },
  });
}
