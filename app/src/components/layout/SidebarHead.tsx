import { dragStyle } from "../../utils/windowDragStyles";
import type { SidebarHeadProps } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * The sidebar's top row: the window's drag surface, and the brand when the
 * sidebar is expanded.
 *
 * In the rail it is a drag surface only on macOS — the traffic lights sit over
 * exactly that 68px — and shows the mark centred elsewhere. Both states keep
 * `-webkit-app-region: drag`, so the window can be moved and double-clicked to
 * maximise from the sidebar in either width; no control sits inside it.
 */
export function SidebarHead({ collapsed }: SidebarHeadProps) {
  return (
    <div
      style={dragStyle}
      className={[
        "aw-top-row flex shrink-0 select-none items-center border-b border-border",
        collapsed
          ? "aw-sidebar-head-rail justify-center px-2"
          : "aw-sidebar-head-expanded gap-2.5 px-3",
      ].join(" ")}
    >
      {/* 24px: the optical small mark, never the master (it turns to mush). */}
      <img
        src="/apiweave-small.svg"
        alt=""
        aria-hidden="true"
        className={[
          "pointer-events-none h-6 w-6 rounded-(--aw-radius-sm) object-cover",
          collapsed ? "aw-rail-brand" : "",
        ].join(" ")}
      />
      {!collapsed && (
        <span className="pointer-events-none font-sans text-heading font-extrabold tracking-tight text-text-primary">
          {appName()}
        </span>
      )}
    </div>
  );
}
