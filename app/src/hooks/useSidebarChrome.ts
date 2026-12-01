import { useEffect, useRef } from "react";
import { useMediaQuery } from "./useMediaQuery";
import {
  useSidebarOverlayControls,
  useNavBarCollapse,
} from "./useNavigationControls";
import { SidebarWidths } from "../constants/SidebarNav";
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
 * The persisted preference (`collapseNavBar`) is only changed by the explicit
 * collapse/expand control or Ctrl+B on a wide window. Everything else that
 * needs the list — a section click in the rail, or Ctrl+B while auto-railed —
 * opens the temporary overlay, so a user who chose the rail never loses that
 * choice by clicking Projects. Crossing the breakpoint only changes what
 * renders, so widening the window restores the preference exactly.
 *
 * `forceRail` is for `CompactShell`: that branch only exists below its own
 * breakpoint, so it is always the rail regardless of what `matchMedia` says.
 */
export function useSidebarChrome(forceRail: boolean): SidebarChromeState {
  const isNarrow = useMediaQuery(AUTO_RAIL_QUERY);
  const { isNavBarCollapsed, toggleNavBarCollapse } = useNavBarCollapse();
  const { sidebarOverlayOpen, setSidebarOverlayOpen } =
    useSidebarOverlayControls();
  const triggerRef = useRef<HTMLElement | null>(null);

  const autoRail = forceRail || isNarrow;
  const collapsedInFlow = autoRail ? true : isNavBarCollapsed;
  const overlayOpen = collapsedInFlow && sidebarOverlayOpen;
  const collapsed = collapsedInFlow && !overlayOpen;

  // An overlay only exists over a rail. If the preference (or the viewport)
  // expands the column while it is open, the flag has no meaning left — and
  // leaving it set would make the drawer pop back the next time it railed.
  useEffect(() => {
    if (!collapsedInFlow && sidebarOverlayOpen) setSidebarOverlayOpen(false);
  }, [collapsedInFlow, sidebarOverlayOpen, setSidebarOverlayOpen]);

  const openOverlay = () => {
    // Captured before the FocusTrap moves focus in, so closing can always put
    // it back where it came from.
    triggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSidebarOverlayOpen(true);
  };

  // Return focus to whatever opened the overlay. Headless UI's FocusTrap owns
  // the trap and the initial focus; this makes the return deterministic when
  // the focused element survives the collapse (the rail's nav rows do).
  useEffect(() => {
    if (overlayOpen) return;
    const trigger = triggerRef.current;
    if (trigger === null) return;
    triggerRef.current = null;
    if (trigger.isConnected) trigger.focus();
  }, [overlayOpen]);

  return {
    collapsed,
    overlayOpen,
    autoRail,
    width: collapsed
      ? SidebarWidths.rail!.absolute
      : SidebarWidths.expanded!.absolute,
    onToggle: overlayOpen
      ? () => setSidebarOverlayOpen(false)
      : autoRail
        ? openOverlay
        : toggleNavBarCollapse,
    onRevealSection: openOverlay,
    toggleLabel: autoRail && !overlayOpen ? "Toggle sidebar" : undefined,
    onDismissOverlay: () => setSidebarOverlayOpen(false),
  };
}
