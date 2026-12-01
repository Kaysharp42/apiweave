import { Sidebar } from "./Sidebar";
import { AppNavBarStyles } from "../../constants/AppNavBar";
import type { SidebarDockProps } from "../../types";

/**
 * The sidebar's column: in flow at 248px or 68px, or a temporary overlay while
 * the viewport is auto-railed and the user opens it.
 *
 * The wrapper is the only thing whose position changes, so the `Sidebar` inside
 * it stays mounted and no second navigation landmark exists. The overlay's
 * backdrop matches the compact shell's, which is what e2e clicks to dismiss it.
 */
export function SidebarDock({ chrome }: SidebarDockProps) {
  const {
    collapsed,
    overlayOpen,
    width,
    onToggle,
    toggleLabel,
    onDismissOverlay,
  } = chrome;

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
          style={{ width: AppNavBarStyles.collapsedNavBarWidth!.absolute }}
          className="h-full shrink-0"
          aria-hidden="true"
        />
      )}
      <div
        style={{ width }}
        className={[
          "h-full shrink-0 overflow-hidden border-r border-border bg-surface dark:border-border-dark dark:bg-surface-dark",
          "transition-[width] duration-chrome-slow ease-chrome motion-reduce:transition-none",
          overlayOpen ? "fixed bottom-0 left-0 top-0 z-50" : "relative",
        ].join(" ")}
      >
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={onToggle}
          {...(toggleLabel !== undefined && { toggleLabel })}
        />
      </div>
    </>
  );
}
