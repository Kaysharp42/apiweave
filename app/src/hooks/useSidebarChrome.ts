import { useEffect } from "react";
import { useMediaQuery } from "./useMediaQuery";
import {
  useMobileSidebarControls,
  useNavBarCollapse,
} from "./useNavigationControls";
import { AppNavBarStyles } from "../constants/AppNavBar";
import type { SidebarChromeState } from "../types/SidebarChromeState";

/**
 * Below this width the sidebar is the 68px rail whether or not the user chose
 * to expand it. `electron/main.ts` clamps the window to 800px, so the desktop
 * app only ever sees the narrow end of this; the browser build can cross it by
 * resizing. 1024 rather than the compact breakpoint because 248px of sidebar
 * at 800–1023 leaves the canvas too little room for its toolbar.
 */
export const AUTO_RAIL_QUERY = "(max-width: 1023.98px)";

/**
 * The sidebar's effective state, shared by the two shell branches.
 *
 * The persisted preference (`collapseNavBar`) is never written by the automatic
 * rail: crossing the breakpoint only changes what renders, so widening the
 * window restores exactly what the user last chose. While auto-railed, the
 * toggle opens the sidebar as a temporary overlay instead — the workflow list
 * must stay reachable at the 800px window floor.
 *
 * `forceRail` is for `CompactShell`: that branch only exists below its own
 * breakpoint, so it is always the rail regardless of what `matchMedia` says.
 */
export function useSidebarChrome(forceRail: boolean): SidebarChromeState {
  const isNarrow = useMediaQuery(AUTO_RAIL_QUERY);
  const { isNavBarCollapsed, toggleNavBarCollapse } = useNavBarCollapse();
  const { mobileSidebarOpen, setMobileSidebarOpen } = useMobileSidebarControls();

  const autoRail = forceRail || isNarrow;
  const overlayOpen = autoRail && mobileSidebarOpen;
  const collapsed = autoRail ? !overlayOpen : isNavBarCollapsed;

  // Widening the window while the overlay is open would otherwise leave the
  // flag set, so the drawer would pop back the next time the window narrowed.
  useEffect(() => {
    if (!autoRail && mobileSidebarOpen) setMobileSidebarOpen(false);
  }, [autoRail, mobileSidebarOpen, setMobileSidebarOpen]);

  // The overlay covers the canvas, so Escape dismisses it. This is drawer
  // dismissal, not a shortcut: the registry still owns every key chord.
  useEffect(() => {
    if (!overlayOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileSidebarOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [overlayOpen, setMobileSidebarOpen]);

  return {
    collapsed,
    overlayOpen,
    autoRail,
    width: collapsed
      ? AppNavBarStyles.collapsedNavBarWidth!.absolute
      : AppNavBarStyles.expandedNavBarWidth!.absolute,
    onToggle: autoRail
      ? () => setMobileSidebarOpen(!mobileSidebarOpen)
      : toggleNavBarCollapse,
    toggleLabel: autoRail && !overlayOpen ? "Toggle sidebar" : undefined,
    onDismissOverlay: () => setMobileSidebarOpen(false),
  };
}
