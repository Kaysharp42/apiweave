import { useEffect, useRef } from "react";
import { useMediaQuery } from "./useMediaQuery";
import {
  useSidebarOverlayControls,
  useNavBarCollapse,
} from "./useNavigationControls";
import { useSidebarPeek } from "./useSidebarPeek";
import { SidebarWidths } from "../constants/SidebarNav";
import type { SidebarChromeState } from "../types/SidebarChromeState";

/**
 * Below this width the sidebar is the 68px rail whether or not the user chose
 * to expand it. `electron/main.ts` clamps the window to 800px, so the desktop
 * app only ever sees the narrow end of this; a browser window can cross it by
 * resizing. 1024 rather than the compact breakpoint because 248px of sidebar
 * at 800–1023 leaves the canvas too little room for its toolbar.
 */
export const AUTO_RAIL_QUERY = "(max-width: 1023.98px)";

/**
 * The last resort when the element that opened an overlay is gone by the time
 * it closes (Ctrl+B from a control a navigation replaced). The canvas's active
 * tab is the closest thing to "where the user was"; otherwise the main content
 * region itself, which `MainLayout` gives `tabIndex={-1}` for exactly this.
 * Focus is never deliberately dropped to `<body>`.
 */
export function focusMainColumn(): void {
  const activeTab = document.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  const target = activeTab ?? document.getElementById("main-content");
  target?.focus();
}

/**
 * Remember what to return focus to, and return it. The trigger is captured
 * during the render that opens the overlay, while the DOM still has the pre-open
 * focus: Ctrl+B opens from the window shortcut rather than through a control
 * that could capture it, and the FocusTrap's initial focus cannot run before
 * this render commits. Only the opening render captures — `overlayWasOpenRef`
 * still holds "closed" until the effect below commits the open — so a later
 * render while the overlay is up cannot take an element inside it as the
 * trigger, and StrictMode's second pass of the opening render reads the same
 * pre-open focus. A body focus is left as "no trigger".
 */
function useOverlayFocusReturn(overlayOpen: boolean, initiallyOpen: boolean) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const overlayWasOpenRef = useRef(initiallyOpen);

  if (overlayOpen && !overlayWasOpenRef.current) {
    triggerRef.current =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
  }

  // Return focus to whatever opened the overlay. Headless UI's FocusTrap owns
  // the trap and the initial focus; this makes the return deterministic when
  // the focused element survives the collapse (the rail's nav rows do). When it
  // does not — the shortcut was pressed from a control a navigation removed —
  // focus goes to the main column rather than being dropped to `<body>`.
  //
  // The open/close edge is tracked in this effect rather than during render:
  // StrictMode renders an update twice, and a ref advanced by the first pass
  // would hide the close from the second.
  useEffect(() => {
    const wasOpen = overlayWasOpenRef.current;
    overlayWasOpenRef.current = overlayOpen;
    if (!wasOpen || overlayOpen) return;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger !== null && trigger.isConnected) {
      trigger.focus();
      return;
    }
    focusMainColumn();
  }, [overlayOpen]);
}

/** What the toggle does: close an open overlay, open one over an auto rail, else flip the preference. */
function pickToggle(
  overlayOpen: boolean,
  autoRail: boolean,
  closeOverlay: () => void,
  openOverlay: () => void,
  toggleNavBarCollapse: () => void,
): () => void {
  if (overlayOpen) return closeOverlay;
  return autoRail ? openOverlay : toggleNavBarCollapse;
}

/**
 * The sidebar's effective state, shared by the two shell branches.
 *
 * The persisted preference (`collapseNavBar`) is only changed by the explicit
 * collapse/expand control or Ctrl+B on a wide window. Everything else that
 * needs the list — a section click in the rail, or Ctrl+B while auto-railed —
 * opens the temporary overlay, so a user who chose the rail never loses that
 * choice by clicking Projects. Resting the pointer on the rail opens it too,
 * without the modal overlay (`useSidebarPeek`). Crossing the breakpoint only changes what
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

  const autoRail = forceRail || isNarrow;
  const collapsedInFlow = autoRail ? true : isNavBarCollapsed;
  const overlayOpen = collapsedInFlow && sidebarOverlayOpen;
  const peek = useSidebarPeek(collapsedInFlow && !overlayOpen);
  const collapsed = collapsedInFlow && !overlayOpen && !peek.open;

  // An overlay only exists over a rail. If the preference (or the viewport)
  // expands the column while it is open, the flag has no meaning left — and
  // leaving it set would make the drawer pop back the next time it railed.
  useEffect(() => {
    if (!collapsedInFlow && sidebarOverlayOpen) setSidebarOverlayOpen(false);
  }, [collapsedInFlow, sidebarOverlayOpen, setSidebarOverlayOpen]);

  useOverlayFocusReturn(overlayOpen, sidebarOverlayOpen);

  const openOverlay = () => {
    setSidebarOverlayOpen(true);
  };
  const closeOverlay = () => {
    setSidebarOverlayOpen(false);
  };

  return {
    collapsed,
    overlayOpen,
    autoRail,
    width: collapsed
      ? SidebarWidths.rail!.absolute
      : SidebarWidths.expanded!.absolute,
    slotWidth: collapsedInFlow
      ? SidebarWidths.rail!.absolute
      : SidebarWidths.expanded!.absolute,
    peek,
    onToggle: pickToggle(
      overlayOpen,
      autoRail,
      closeOverlay,
      openOverlay,
      toggleNavBarCollapse,
    ),
    onRevealSection: openOverlay,
    toggleLabel: autoRail && !overlayOpen ? "Toggle sidebar" : undefined,
    onDismissOverlay: closeOverlay,
  };
}
