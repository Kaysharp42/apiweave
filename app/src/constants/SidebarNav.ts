import type { SidebarNavItemConfig } from "../types/SidebarNavItemConfig";
import type { SidebarWidthConfig } from "../types/SidebarWidthConfig";

export const SidebarNavItems: Record<string, SidebarNavItemConfig> = {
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
