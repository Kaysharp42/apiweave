import type { AppNavBarItemConfig } from "../types/AppNavBarItemConfig";
import type { AppNavBarWidthConfig } from "../types/AppNavBarWidthConfig";

export const AppNavBarItems: Record<string, AppNavBarItemConfig> = {
  workflows: {
    displayValue: "Workflows",
    value: "workflows",
    active: true,
    disable: false,
  },
  projects: {
    displayValue: "Projects",
    value: "projects",
    active: false,
    disable: false,
  },
  settings: {
    displayValue: "Settings",
    value: "settings",
    active: false,
    disable: false,
  },
} as const;

/**
 * The sidebar's two widths (DESIGN.md §5 Navigation): a 248px column that holds
 * the global navigation and the workflow list, and the 68px icon rail it
 * collapses to. The rail is wide enough for the macOS traffic lights, which sit
 * over it at the top-left of the window.
 */
export const AppNavBarStyles: Record<string, AppNavBarWidthConfig> = {
  collapsedNavBarWidth: {
    absolute: 68,
    pixelInString: "68px",
  },
  expandedNavBarWidth: {
    absolute: 248,
    pixelInString: "248px",
  },
} as const;
