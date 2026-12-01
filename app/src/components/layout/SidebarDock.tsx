import { FocusTrap, FocusTrapFeatures } from "@headlessui/react";
import type { KeyboardEvent } from "react";
import { SidebarWidths, SIDEBAR_LABEL_ID } from "../../constants/SidebarNav";
import type { SidebarDockProps } from "../../types";

/**
 * Focus moves in, Tab and Shift+Tab cycle inside, and focus returns to the
 * trigger on close. Deliberately no `FocusLock`: the backdrop already stops a
 * pointer from reaching the app, and FocusLock pulls focus off TabLock's own
 * end guard whenever focus was already inside when the trap enabled (opening
 * from the rail's chevron), which pinned Tab on the last footer button. It also
 * fought every nested menu or dialog portalled outside this element — the row
 * `ContextMenu` in <body> could not take focus at all.
 */
const OVERLAY_FEATURES =
  FocusTrapFeatures.InitialFocus |
  FocusTrapFeatures.TabLock |
  FocusTrapFeatures.RestoreFocus;

/**
 * The sidebar's slot: in flow at 248px or 68px, or a temporary overlay over the
 * canvas. The wrapper (a Headless UI `FocusTrap`) is stable across open and
 * close, so the `Sidebar` inside it — and any agent session state it owns — is
 * never remounted.
 *
 * While open the wrapper is a modal dialog with an accessible name. Escape is
 * handled on the wrapper instead of the window and ignores events from a
 * portaled descendant: a prompt opened from the sidebar closes alone, leaving
 * the overlay up. The backdrop is the click-outside target.
 */
export function SidebarDock({ chrome, children }: SidebarDockProps) {
  const {
    overlayOpen,
    width,
    onDismissOverlay,
  } = chrome;

  const handleOverlayKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    // Portaled descendants (nested dialogs, anchored menus) bubble through the
    // React tree but not through this element's DOM. Their own Escape closes
    // them; this overlay must stay open.
    if (
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onDismissOverlay();
  };

  return (
    <>
      {overlayOpen && (
        <div
          className="fixed inset-0 z-40 bg-text-primary/30 dark:bg-text-primary-dark/30"
          onClick={onDismissOverlay}
          aria-hidden="true"
        />
      )}
      {/* Holds the rail's slot while the sidebar floats, so the main column
          (and the canvas in it) does not reflow under the overlay. */}
      {overlayOpen && (
        <div
          style={{ width: SidebarWidths.rail!.absolute }}
          className="h-full shrink-0"
          aria-hidden="true"
        />
      )}
      <FocusTrap
        as="div"
        style={{ width }}
        className={[
          "h-full shrink-0 overflow-hidden border-r border-border bg-surface dark:border-border-dark dark:bg-surface-dark",
          "transition-[width] duration-chrome-slow ease-chrome motion-reduce:transition-none",
          overlayOpen ? "fixed bottom-0 left-0 top-0 z-50" : "relative",
        ].join(" ")}
        features={overlayOpen ? OVERLAY_FEATURES : FocusTrapFeatures.None}
        {...(overlayOpen && {
          role: "dialog",
          tabIndex: -1,
          "aria-modal": true,
          // The sidebar's own `<aside>` carries the name; repeating it here is
          // what made a screen reader announce "Sidebar" twice.
          "aria-labelledby": SIDEBAR_LABEL_ID,
          onKeyDown: handleOverlayKeyDown,
        })}
      >
        {children}
      </FocusTrap>
    </>
  );
}
