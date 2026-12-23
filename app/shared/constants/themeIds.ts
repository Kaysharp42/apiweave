import type { ThemeId } from "../types/ThemeId";
import type { ThemePreference } from "../types/ThemePreference";

/** Every theme the renderer can resolve, in picker order. */
export const THEME_IDS = [
  "light",
  "dark",
  "oled",
  "mono",
  "catppuccin-frappe",
  "catppuccin-macchiato",
  "catppuccin-mocha",
] as const satisfies readonly ThemeId[];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

/** A stored appearance: `system`, or any theme the renderer can resolve. */
export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || isThemeId(value);
}
