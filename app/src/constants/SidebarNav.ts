import type { SidebarNavItemConfig } from "../types/SidebarNavItemConfig";
import type { SidebarWidthConfig } from "../types/SidebarWidthConfig";

export const SidebarNavItems: Record<string, SidebarNavItemConfig> = {
  home: {
    displayValue: "Home",
    value: "home",
  },
  workflows: {
    displayValue: "Workflows",
    value: "workflows",
  },
  projects: {
    displayValue: "Projects",
    value: "projects",
  },
  settings: {
    displayValue: "Settings",
    value: "settings",
  },
} as const;

/**
 * The id of the sidebar's own landmark. The overlay dialog takes its name from
 * this element (`aria-labelledby`) rather than repeating the label, so opening
 * the drawer does not put the same name on two nested landmarks.
 */
export const SIDEBAR_LABEL_ID = "sidebar-panel";

/**
 * The sidebar's two widths (DESIGN.md §5 Navigation): a 248px column that holds
 * the global navigation and the workflow list, and the 68px icon rail it
 * collapses to. The rail is wide enough for the macOS traffic lights, which sit
 * over it at the top-left of the window.
 */
export const SidebarWidths: Record<string, SidebarWidthConfig> = {
  rail: {
    absolute: 68,
  },
  expanded: {
    absolute: 248,
  },
} as const;
